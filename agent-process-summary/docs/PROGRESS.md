# Agent 过程概述插件 — 进度

> 供重启 DSH 后继续使用。工作区：`D:\Agent\dsh-plugin`，插件目录：`agent-process-summary`。

## 已完成

- `agent-process-summary/` 全部文件已写好：Host（`index.js` + `summary.js` 投影/模型概述/回填）、Client（`client.js` 自定义 Chat 行 + `TEST_MODE` + `DIAG` 标题探针）、`package.json`、`cordis.patch.yml`、`locale/{en,zh}.json`、`icon.svg`、`docs/*`、`README.md`。
- 自测（不依赖 DSH）全部通过：
  - `node test/agent-process-summary.test.mjs`（规则引擎）
  - `node test/agent-process-summary-host.test.mjs`（Host apply，stub 投影 + llm）
  - `node test/agent-process-summary-client.test.mjs`（Client 注册 + anchor 逻辑）
- `plugin_manager install_bundle` 已执行：`application: applied`，bundle 已启用；Host 行 `status: absent`，等待重启加载。

## 当前验证阶段（TEST）

Client 里 `TEST_MODE = true`、`DIAG = true`：每条可见回复上方应显示 `✦ TEST`；`conversation.composer.dock` 还挂了一个探针，把
`APS proj=<投影条数> ai=<已生成数> pend=<生成中> err=<失败> blocks=<渲染次数> entries=<取到entry次数>`
写入 `document.title`。

## 下一步

1. 用户重启 DeepSeek Harness。
2. 用 `cordis_inspect_query`（client Slots，root `conversation.chat.node`）确认 occupant `agent-process-summary` 且 `active:true`。
3. 用 PowerShell UI Automation 读窗口标题，确认 `proj` / `blocks` / `entries` 非零。
4. 用户目测 `TEST` 是否在每条回复**上方**、是否紧邻。不对就调 `client.js` 的 anchor 策略（`match` 里的 `lastProcess + 0.05` / `firstAttempt - 0.05`）。
5. 位置确认后：`TEST_MODE = false`，Client 热更新即可；确认出现 AI 概述句。
6. 确认后删除 `DIAG` 探针（`DIAG = false`，并删除 `DiagProbe`/标题写入代码），保留 locale/icon/docs/README。
7. 最终由用户目测验收。

## 关键事实

- 环境：DSH 0.2.2-rc.3，Web GUI 端口每次启动会变（本次 8333），profile `desktop`。
- Host 改动必须重启；Client 改动热更新（已实测：改 client.js 后窗口标题立即变化）。
- Host 插件必须 `export const inject = ['sessionProjections']`：未声明时 `apply` 可能在服务就绪前运行并提前返回，投影不注册。
- 不要再调用 `plugin_manager list_plugins`/`set_plugin` 之类（会弹授权，用户反感）；只在卸载时用。

## 本轮排查记录（2026-11-14 20:45）

- 首次重启后 client occupant 不存在：client 插件 `apply` 在 `ctx.get('remote.session')` 处抛 `cannot get property "remote.session" without inject`，导致 apply 中断。
  修复：`inject` 增加 `remote`、`remote.session`；`uiConversation` 恢复硬注入。已通过 HMR 验证 `apply` 完成，`conversation.chat.node` 注册成功（`blocks=3`）。
- 但 Host 投影键 `agentProcessSummary` 未出现在 `remote.session.projections` 返回的 keys 中（client 探针 `raw=keys=...`），说明 Host 单元未注册。
  推断：Host `apply` 在 `sessionProjections` 服务就绪前运行并被早退，或 `ctx.get` 未声明服务。
  修复：Host 增加 `export const inject = ['sessionProjections']`，改用 `ctx.sessionProjections`，并把每个激活阶段写入 `agent-process-summary/host-debug.json`。
- 等待下一次重启后读取 `host-debug.json` 与窗口标题（应出现 `proj>0`）。

## 最终状态（2026-11-14 22:00+）

- Host 投影、模型概述、错误重试（800 token / 3 次尝试）、历史回填全部可用。
- 提示词现在包含用户要求与思考（先想/判断了什么 → 做了什么 → 结果），默认 100 字。
- Token 用量：Host 累计每会话 usage；客户端「设置 → 过程概述」页显示跨会话累计，输入框下方显示本会话/总计；provider 无 usage 时按字符估算。
- 提示词编辑：插件自带本机路由 `/agent-process-summary/prompt`（GET/POST，8KB 限制），保存在插件目录 `prompt-instructions.txt`；设置页可直接编辑，下一次概述生效。
- 待重启加载的内容：Host 同步 pending、思考提示词、usage 估算、提示词路由；Client 设置页/用量存储热更新。
- 原计划用 `@deepseek-ai/schemastery` 做原生 Config 表单，但本地 bundle 解析不到该包且 install_bundle 要求先卸载，已放弃并改用本机路由方案。
- 临时诊断已删除；三个自测通过。




