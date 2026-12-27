# 新会话提示词：DSH「Agent 过程摘要」插件（AI 概述版）

> 把下面整段内容作为新会话的第一条消息发给 DSH。上一个会话已失败并清理，但下面的
> 「已验证结论」来自真实调试，必须直接采用，不要重新探索。

---

## 任务

为当前 DeepSeek Harness（DSH 0.2.2-rc.3，Web GUI）开发一个本地 bundle 插件：
`D:\Agent\dsh-plugin\agent-process-summary`，包名 `@local/dsh-agent-process-summary`。

### 唯一验收标准

在**每条 Agent 可见回复（`assistant/message` 且带可见文字）的正上方**（紧邻该回复、表示"在这条回复之前做了什么"），显示**一句由模型生成的自然语言过程概述**，概括"上一条回复之后、这一条回复之前"agent 做了什么（读取/修改文件、执行命令、搜索、思考、失败、重试）。

- **只显示这一句 AI 概述**。不要步骤列表、不要展开/折叠、不要计数文案、不要状态角标、不要耗时。
- 过程明细（思考+工具/命令/文件内容）**只用于构造提示词发给模型**，不渲染到页面。
- 没有中间过程（agent 直接回答）的回复：不显示任何块。
- 概述生成中：显示「正在总结这段过程…」；失败/无概述：不显示（隐藏整块）。
- 每条回复各自独立。

### 环境与约束

- 先加载 skill `dsh-doc`，只读这几个文件：`references/plugin-development.md`、`references/ui-plugin.md`、`references/practices.md`、`references/host-plugin.md`、`references/verification.md`。不要枚举目录、不要解包 app.asar、不要读别的插件源码。
- 参考工作区里已安装的 `project-groups/`、`desktop-notify/` 的目录结构、命名和纯 JS bundle 风格。
- **不修改核心代码；不 import 任何 `@deepseek-ai/*` 包**（本地 bundle 解析不到；只用 node 内置模块和本地 `./summary.js`）。
- 不使用 Agent Teams/工作流；不要安装新依赖。
- **`plugin_manager` 每次调用都会弹 danger-full-access 授权，用户很反感**：只在安装 bundle / 卸载 / 让用户重启之间使用，绝不要反复 `list_plugins`、`set_plugin`、装临时 bundle。
- 没有浏览器控制：不要截图、不要模拟页面、不要 OCR。用 `cordis_inspect_query` 验证 slot，用临时 `document.title` 探针 + PowerShell UI Automation 读窗口标题验证渲染（方法见下）。
- 所有面向用户的中文文案走 Client locale；样式只用 `--dsw-alias-*` 主题 token，适配深浅色。

## 已验证结论（直接照做）

### Host 半边（index.js + summary.js）

1. **投影**（Host 唯一数据源，读已提交会话日志）：
```js
const handle = await ctx.get('sessionProjections').register({
  key: 'agentProcessSummary',
  stateSchema: { parse: (v) => v },       // 只要 duck-type parse，不要 schemastery/zod 依赖
  stateVersion: 1,
  init: (header) => ({ v: 1, sid: String(header.id || ''), cur: emptySegment(), msgs: {} }),
  apply: foldEvent,                        // 纯同步、JSON、未变化事件返回原 state 引用
  wire: {
    viewSchema: { parse: (v) => v },
    view: viewOf,
    summary: false,
  },
})
```
   `wire.view` **只下发** `{ v:1, msgs: { [messageId]: { id, seq, turn, ai, aiState } } }`，**不带 steps**（步骤只进提示词）。用 `WeakMap` 按 state 引用缓存 view，并在 AI 结果变化时 bump 一个 per-session revision 让缓存失效。

2. **按"回复"切分**：维护 pending 段（steps/counts/omitted）；遇到 `assistant/message`（`surfaceOp==='append'`）时：
   - 先把消息里的 `reasoning` 块加成 think 步；
   - 若 content 里有非空 `text` / `image` / `file`（即可见回复），把 pending 冻结为该 `message.id` 的记录并清空 pending；
   - 否则只是过程，继续累积。

   过程事件：`tool/call`（按工具名分类 read/write/edit/exec/search/web/subagent/ask/tool，取文件 basename、命令首行、查询词等）、`tool/result`（按 `message.source.callId` 回填 ok/err + 错误文本）、`llm/retry`（重试标记）、`assistant/message` 的 reasoning、`turn/start`、`turn/end`（结算状态、把未完成的 `run` 步标成 err）。所有事件防御式解析，坏数据 `return state` 不抛错。

3. **模型概述**：`ctx.on('session/event', ...)` 里监听可见回复：
   - 事件满足 `type==='assistant/message' && surfaceOp==='append' && hasVisibleReply(message.content)`；
   - 从 `handle.stateOf(session)` 的 `state.msgs[messageId].steps` 取该回复的步骤；
   - **默认使用产生这条回复的同一个模型/API**：从事件里取 `message.source`（`{kind:'model', provider, model}`，即 agent 这次实际用的 provider/model），直接传给 `ctx.llm.stream`。这就是"软件里正在使用的 API"，共用现有凭据，不需要另外配 key。缺失时回退 `ctx.get('agentDefaultModel').currentSelection()`。
   - 配置里 `modelSummary.provider`/`model` 都非空时强制覆盖，可换用 profile 中已注册的其它 provider/model（例如 google/gemini、deepseek-flash）；不要自带 API key，也不要绕过 `ctx.llm` 直连 HTTP。
   - 先同步写入 `aiResults.set(key,{state:'pending',text:''})` 并 bump revision（这样下一次投影发布会带上 pending，Client 会轮询）；
   - **串行队列**（`chain = chain.then(job)`）+ **失败重试一次**，避免并发限流失败；
   - `const stream = ctx.get('llm').stream({ provider, model, messages:[{role:'user',content:[{type:'text',text:prompt}]}], maxTokens:160, signal })`，收集 `{type:'text-delta',text}`，遇 `{type:'finish',reason:{kind}}` 为 error/aborted 则抛错；空文本视为失败；成功后写入 `{state:'ready'}`。
   - 提示词内容包括：这段过程的思考/工具/命令/文件内容（每步一行，细节裁剪）、回复正文节选（300 字）、要求「用一句中文概括，≤40 字，不要引号/Markdown，只描述过程」。

4. **历史回填**：第一条新回复触发时，为最近 `backfill`（默认 2，0-10）条没有结果的历史回复补生成，避免旧回复永远空白。更早的忽略。

5. **配置**（手动归一化，不导出 Config）：`maxSteps`(60)、`maxDetailChars`(2000)、`modelSummary:{ mode:'model'|'rules', provider:'', model:'', maxChars:80, timeoutMs:15000, backfill:2, instructions:'' }`。默认 `mode:'model'`；`rules` 时不发请求（没有概述可显示，块隐藏）。

6. **安装/启用后必须重启 DSH 才加载新 Host 代码。** 改 Host 文件不会热更新；改 Client 文件会热更新。开发时把 Host 改动攒到一次重启，避免反复要求用户重启。

### Client 半边（client.js，`window.__ModuleLoader__` 工厂）

```js
window.__ModuleLoader__.load({
  id: '@local/dsh-agent-process-summary',
  factory(require) {
    const React = require('react')
    // ...
    return {
      inject: ['slots', 'locale', 'uiConversation'],
      apply(ctx) { /* 注册 locale、style、Definition、node renderer */ },
    }
  },
})
```

1. **自定义 Chat 行**（关键，不能用 turnTail，那是每轮不是每条回复）：
```js
ctx.effect(() => ctx.uiConversation.events.register({
  kind: 'agent-process-summary',
  target: 'chat',
  match: (event) =>
    event.type === 'assistant/message' && event.surfaceOp === 'append' &&
    visibleReplyContent(event.data.message.content)
      ? { id: String(event.data.message.id || event.seq), role: 'start' }
      : null,
  start: (_c, match) => ({
    messageId: String(match.event.data.message.id),
    seq: match.event.seq,
    turn: match.event.data.turn,
    anchorSeq: match.event.seq - 0.05,   // 见下方“上方放置”说明，先验证
  }),
  update: (context) => context.state,
  buildViewNode: (context) => ({
    key: context.key, kind: 'agent-process-summary', id: context.id, target: 'chat',
    anchorSeq: context.state.anchorSeq,
    location: context.start.location,
    visibility: 'visible',
    groupTree: 'turn',
    data: context.state,
  }),
}), 'agent-process-summary: definition')
```

   **上方放置（重要，先用 TEST 验证再优化）**：Conversation 节点按 anchorSeq 升序渲染；assistant-step 节点的锚点可能是 `firstVisibleSeq`（流式开始时的事件 seq，通常早于 `assistant/message` 的 seq），所以"回复 seq - 0.5"不一定落在回复上方。
   - 首选：在函数式 `match(event)` 闭包里按 session 维护 `lastProcessSeq`（`tool/call`、`tool/result`、`llm/retry` 时更新），可见回复的 `start` 返回 `anchorSeq = lastProcessSeq + 0.05`（紧跟该段过程之后、回复节点之前）。
   - 若实测落到回复下方，退化：`anchorSeq = firstProcessSeq - 0.05`（该段第一个过程事件之前），摘要会出现在这段过程行之前、仍在回复上方。
   - 先用固定 `TEST` 文案验证上下位置，再上模型。

2. **渲染器注册**：
```js
ctx.slots.inject('conversation.chat.node', () => ctx.slots.register(
  { name: 'conversation.chat.node', key: 'agent-process-summary', locale: NS },
  (props) => h(SummaryBoundary, null, h(SummaryBlock, { ...props, apsRemote: remote, apsT: translate })),
))
```
   Renderer 的 standard props 已含 `node`、`useProjection`、`sessionId`、`t`。
```js
const entry = props.useProjection('agentProcessSummary', (view) =>
  messageId ? view?.msgs?.[messageId] : undefined)
if (!entry) return null
if (entry.ai) return <div>✦ {entry.ai}</div>
if (entry.aiState === 'pending') return <div>✦ 正在总结这段过程…</div>
return null
```
   用错误边界包住整块（渲染异常返回 null，不影响聊天）。

3. **pending 轮询**（推送只会在下一个会话事件到达，不能即时）：apply 时取一次 `ctx.get('remote.session')`；pending 时调用 `remote.projections({ sessionId }, signal)` 读 `result.value.values.agentProcessSummary.msgs[messageId]`，最多 8 次 ×1.5s，拿到 `ai` 或 `aiState!=='pending'` 即停；组件卸载/依赖变化时 abort。

4. 样式：单行弱背景卡片（`--dsw-alias-bg-layer-1`、`--dsw-alias-border-l1`、`--dsw-alias-label-primary`、`--dsw-alias-brand-primary` 做 ✦）；pending 用轻微 opacity 动画，respect `prefers-reduced-motion`。

## 开发顺序（避免绕路）

1. 先写 `summary.js` 纯规则引擎 + `node` 自测（不依赖 DSH）：多回复切分（工作→回复→工作→回复，各归各）、无过程回复不产生记录、失败/重试标记、长过程上限、坏数据不抛错、view 不含 steps。
2. 写 Host/Client 最小版并安装（`plugin_manager install_bundle`）；**先让 Client 为每条回复渲染固定文案 `TEST`**，不接模型。请用户重启 DSH 后确认每条回复上方都有 TEST（没有或位置不对就修 Definition/anchor/slot，不要动模型部分）。
3. 接模型概述：补提示词、队列、pending、轮询；重启一次后确认 TEST 变成 AI 句子。
4. 只保留 AI 概述的最终 UI；删掉所有临时诊断代码；补 locale/icon/docs/README。

## 验证技巧（无浏览器控制时）

- 注册检查：`cordis_inspect_query`（client，provider `Slots`，`listSubTree`，root `conversation.chat.node`）看 occupants 是否有 key `agent-process-summary` 且 `active:true`。
- 渲染检查：临时在 Client 的 `conversation.composer.dock` 注册一个组件，把 `proj=<投影msgs数> blocks=<组件渲染次数> entries=<取到entry次数>` 写进 `document.title`；用 PowerShell UI Automation 读窗口标题：
```powershell
Add-Type -AssemblyName UIAutomationClient; Add-Type -AssemblyName UIAutomationTypes
$root=[System.Windows.Automation.AutomationElement]::RootElement
$root.FindAll([System.Windows.Automation.TreeScope]::Children,[System.Windows.Automation.Condition]::TrueCondition) |
  Where-Object { $_.Current.Name -match 'DeepSeek Harness' } | ForEach-Object { $_.Current.Name }
```
  （UIA 读不到页面 DOM，只能读窗口标题，所以用 title 探针。）验证完立即删除，并在 cleanup 中恢复 `document.title`。
- Host 侧调试：临时在 Host `apply` 里注册一个诊断 tool（手写 tool definition：`{name,description,parameters:{type:'object',properties:{}},output:{schema:{type:'object',additionalProperties:true},render:(_,v)=>[{type:'text',text:JSON.stringify(v,null,2)}]},async execute(){...}}`，用 `ctx.get('tools').register(...)` + `ctx.effect`），返回投影 state 摘要、`aiResults` 状态、最近事件计数。**只在调试期保留，交付前删除**；它需要 Host 重启才出现。
- 最终验收必须由用户目测（发送一条会调用工具的消息，看回复**上方**是否出现一句 AI 概述，位置紧邻该回复）。

## 交付物

```
agent-process-summary/
  package.json          # type:module, exports .,./client,./locale/*.json,./icon；dsh.bundle.patch；dsh.client{platform:web,immediately,inject:['@deepseek-ai/dsh-client-ui-conversation','@deepseek-ai/dsh-client-ui-chat']}
  cordis.patch.yml      # insert id:agent-process-summary name:'@local/dsh-agent-process-summary' config
  index.js              # Host：投影 + 模型概述 + 回填（无诊断代码）
  summary.js            # Host：纯规则引擎、精简 view、提示词
  client.js             # Client：Definition + 只渲染 AI 概述的 Chat 行 + 轮询
  locale/{en,zh}.json   # meta.title/description（中文写清楚“只显示 AI 概述、每条回复一次小请求、如何关闭”）
  icon.svg              # 36x36 透明背景、无文字、简单图形（气泡+一行摘要）
  docs/DETAIL.md、DETAIL.zh.md、preview.svg  # 各一个只含一张图的详情页
  README.md             # 设计/接入点、安装启用、配置（含成本）、自测清单、限制
```
自测清单至少覆盖：有工具调用的回复出概述、直接回复不出块、失败/重试出现在概述内容里、一轮多次回复各自概述、生成中→完成、历史回填、深色模式。

## 已知限制（要告诉用户，不要试图解决）

- 概述只对插件启用后新产生的回复生成；`backfill` 只补最近 N 条历史。
- 概述通过会话投影下发，可能延迟到下一个会话事件；Client 只在 pending 时轮询最多约 12 秒。
- `mode:'rules'` 时**不会**调用模型，没有概述可显示（块隐藏）；需要完全关闭用插件管理禁用 bundle。
- Host 改动必须重启 DSH 才生效，这是 Harness 机制，不是权限问题。
- "上方"依赖 anchorSeq 策略（见 Client 一节）：最坏情况摘要会落在这段过程行之前、但仍在回复上方；不要为了像素级紧邻而替换 Chat 的 assistant-step 渲染器。
