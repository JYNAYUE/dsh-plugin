# 会话分类（Session categories）

当前版本：2.6.0。适配 DSH ^0.4.0-rc.1（本机 0.4.0-rc.1，desktop profile）。

插件把 DSH 左侧的工作区列表换成按主题分组的会话侧栏，并提供独立的「会话分类」管理页。数据只保存在本机，不修改 DSH 核心文件。

## 2.6.0 更新

- **适配 DSH 0.4.0-rc.1**：`engines.dsh` 从 `^0.3.0-rc.5` 更新为 `^0.4.0-rc.1`，新版不再把插件 bundle 判为不兼容而跳过。
- **工作区目录改用默认环境**：DSH 0.4 移除了 Host 工作区实体的 `path` 字段。AI 归类改用 `workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)` 获取工作区主目录，再从中取文件夹名；工作区标题、会话归属、分类和用量账本行为不变。
- **保留 2.5.x 的全部功能**：侧栏分类、置顶与最近使用、拖拽归类、层级分类、AI 用量账本、来源规则和独立进程会话自动发现都不变。已有分类数据无需迁移。

## 2.5.1 更新

- **快捷栏只保留普通会话**：子代理、由来源规则归入「Agent 调用」「Codex 调用」的会话，以及 DSH 明确记录为没有 agent preset 的程序化调用（例如 Codex 通过 `dsh headless` 启动的会话），不再出现在「置顶」和「最近使用」中。它们仍保留在下方所属分类或「未分类」里，可正常打开和手动归类；即使改挂到其他分类，也不会因此回到快捷区。隐藏只影响快捷区，不删除会话、分类、置顶记录或折叠偏好。
- **快捷栏仍补足最近 5 条**：先排除上述会话，再取最新 5 条未置顶的普通会话，避免隐藏项占位。
- **未打开过的调用也能识别**：独立进程刚进入列表的会话可能只有稀疏的缓存投影。侧栏会通过官方 `sessions.refreshProjections(id)` 按需补齐一次；读到明确的 `agentPreset: null` 后再从快捷区排除，不靠标题、目录名或创建时间猜测。
- **保留 2.5.0 的其他改动**：分类不再自动折叠；独立进程的新会话继续自动发现。

## 2.5.0 更新

- **不再自动折叠「Agent 调用」**：分类只在你手动点击折叠后收起；升级也不会清除你之前手动选择的折叠状态。
- **自动发现独立进程的新会话**：`dsh headless` 等独立进程写入的会话不会通过桌面端的实时事件推送。侧栏挂载期间会定时调用 DSH 官方的会话清单刷新；新会话无需重启应用即可进入最近列表和未分类分组。
- **保留仅客户端已知的会话**：除工作区和全局会话 id 外，也纳入会话摘要表中已有的条目，避免目录中暂未挂到工作区的子会话被漏掉。

## 2.4.0 更新

- **界面重做**：侧栏改为紧凑的分节布局，弱化来源徽标为小圆点，时间右对齐，操作按钮悬停可见；管理页改为概览卡片加双栏面板，使用 DSH 主题 token，自动适配深浅色和窄窗口。
- **手动归类更顺手**：任意会话行都可从「⋯」打开带搜索框的分类选择器，一键归入已有分类或移到未分类；无需腾出分类行菜单。支持把会话拖到分类标题上直接归类，未分类分组也是可放置目标。未分类分组默认展开。
- **已有分类改挂**：分类「⋯」菜单新增「改挂」。可以挂到任意其他分类下，也可以改回一级分类；不会列出它自己及后代，状态层与 Host 都会拒绝自环、间接循环和不存在的父分类。保留任意深度层级与删除时子分类上移逻辑。
- **移除工作区关联入口**：侧栏和管理页不再提供「按工作区」视图、工作区默认分类、添加工作区或工作区 AI 模式。新归类一律写入会话自己的显式分类；Sidebar 不再继承旧 workspaceAssignments。旧字段仍保留在状态文件和 state 模块中用于兼容旧数据，不删除历史记录。
- **AI token 用量账本**：记录每次 AI 归类运行的 provider、model、耗时、调用次数、输入/输出/总 token、缓存命中/写入、推理 token、归类/新建/跳过数量与成功或失败状态。

## 怎么用

### 侧栏

- 顶部标题旁三个按钮：星光开关自动整理新会话；放大镜展开搜索；滑杆打开管理页。
- 搜索框同时匹配会话标题和分类名，搜索时隐藏置顶与最近使用区。
- 「最近使用」展示最多 5 条未置顶的普通会话；普通置顶会话始终排在最前。置顶/最近使用只是快捷入口，不会改变会话真正的分类。
- 独立进程（例如 Codex 通过 `dsh headless` 发起调用）写入的新会话会在几秒内自动出现，不需要手动刷新应用。会话清单刷新与分类数据加载互不阻塞，刷新失败也不会让侧栏一直停在加载状态。
- 会话行右侧图钉可置顶；「⋯」打开分类选择器，可按名称筛选分类、归入或移到未分类。
- 拖动会话标题到任意分类标题（包括未分类）可直接归类。触屏或键盘用户可使用「⋯」选择器。
- 点击行标题打开会话。子代理、由来源规则归入「Agent 调用」「Codex 调用」的会话，以及 DSH 明确记录为没有 agent preset 的程序化调用，只保留在下方对应分类或未分类里，不出现在置顶/最近使用快捷区；仍可点击查看。识别程序化调用时只认补齐后的 `projectionValues.agentPreset === null`，不会把仍缺少投影数据的旧摘要误判为 agent 调用。
- 底部的「AI 整理未分类 · N」只处理未分类会话，仍受手动/AI/规则来源保护，不覆盖手动归类。
- 悬停会话行时，小圆点提示来源：蓝色为 AI，橙色为手动，灰色为规则，空心为未分类。

### 管理页

- 顶部概览：已归类数量和进度条；仅处理未分类会话的 AI 按钮；「重新整理已有 AI 结果」复选框（仍绝不改手动分类）；新会话自动整理开关。
- 「AI 归类用量」卡片：累计 token、模型调用次数、输入/输出、缓存命中/写入、推理（有值时显示）、最近运行记录以及「未返回用量」提示。
- 分类面板：新建分类时可选择父分类；「⋯」菜单可重命名、改挂、删除。删除需确认，直接归入该分类的会话变为未分类，子分类上移一层。
- 会话面板：可按标题筛选；每行下拉框直接归入已有分类或移到未分类。拖动标题到分类也可归类。列表展示来源、运行状态与更新时间。

## AI token 记录口径

- 只统计本插件发出的归类模型请求：来自 streamCompletion 对 DSH llm.stream 返回的 usage chunk 的采集，使用 provider 返回的 inputTokens、outputTokens、totalTokens、cacheReadTokens、cacheWriteTokens、reasoningTokens。
- 兼容 provider 只返回 totalTokens 的情况；若缺少 totalTokens，则仅在 input/output 已知时以两者之和补全。
- 每次归类运行即使只有一批失败或 JSON 无法解析，只要 provider 已返回 usage，也会记入账本；失败运行标记 status: failed 并记录 errorCode。只有尚未发起模型调用的保护性错误不产生用量记录。
- 没有收到 usage 的调用不会伪造 token 数，计入 calls 同时标记 missingUsageCalls，界面会显示「N 次未返回用量」。
- 合计 token 以供应商报告为准，cache/reasoning 是拆解展示值，不额外重复计入 totalTokens。
- meta.aiUsage.totals 为全时段累计；meta.aiUsage.runs 最新在前、最多保留 40 条。历史被截断不影响累计值。删除最后一个分类也不会清除账本。
- 旧版本已经发生的归类花费没有留存 usage，无法准确回填；账本从安装 2.4.0 后的调用开始统计。

## 层级与保护规则

- 分类支持任意深度；侧栏分组折叠会记住偏好（localStorage 键 dsh.sessionCategories.collapsed.v3）。
- 父分类计数包含所有后代会话。
- AI 只更新未分类或（勾选时）已有 AI 来源的会话；manual 与 rule 来源受到保护。规则回填与事件触发仍按来源为 Codex / 子代理会话分组，并跳过手动分类。
- 自动开关影响之后完成的回合，不会中断正在运行的 AI 请求；全局同时只允许一个 AI 归类任务。
- AI 按会话模式发送：已有分类名称、会话所属工作区名称、会话标题、首尾人工提问节选（首条约 220 字、末条约 140 字，可能包含粘贴原文）。不发送助手回复、工具调用或结果、附件或文件内容。

## API

同源 POST /session-categories/api，请求体为 JSON 对象。主要 action：

- createCategory { name, parentId? }（返回新建 category）
- renameCategory { id, name }
- deleteCategory { id }
- moveCategory { id, parentId }（parentId 为 null 或空串表示改回一级）
- assignSession { sessionId, categoryId }（categoryId 为 null 清除）
- setAuto { enabled }
- pinSession / unpinSession { sessionId }
- classify { mode: "session", reassignAi?, targetIds? }

assignWorkspace 仅为旧客户端保留为隐藏的兼容写入动作；当前界面不再调用。Host 的归类/UI 以会话显式分类为准，客户端也不再读取旧工作区默认。

## 数据与安装

- 数据文件：DSH_HOME/session-categories/state.json；Windows 通常为 C:\Users\<用户>\.dsh\session-categories\state.json。
- 保存内容：categories（id/name/createdAt/parentId）、sessionAssignments（categoryId/source/updatedAt/置信度/原因）、settings.autoClassify、pins、旧 workspaceAssignments、meta.lastAiRun、meta.aiUsage。未新增会话正文或凭据存储。
- 写入使用同目录临时文件 + 原子重命名；同一 Host 变更串行执行。文件损坏返回 storage_error，不会用空状态覆盖原文件。
- 当前桌面 profile 通过 link 依赖指向本工作区的 session-categories 目录。package.json / locale / README 修改为文件级生效；Client 支持热更新；lib/state.js 与 index.js 属于 Host，需要重启 DSH 或通过插件管理器停用再启用该条目才会加载新 Host 代码。旧 Host 不识别 moveCategory 与 aiUsage；更新源码后建议重启一次 DSH。
- 本插件注册 sidebar.workspaces 插槽以替代官方工作区列表。要回到官方列表，在插件管理停用本插件并刷新页面；数据仍保留。

## 测试

在仓库根目录运行：

    node test/session-categories-state.test.mjs
    node test/session-categories-ai.test.mjs
    node test/session-categories-rules.test.mjs
    node test/session-categories-client.test.mjs
    node test/session-categories-host.test.mjs

- 部分沙箱环境中 node --test 会因禁止子进程 spawn 报 EPERM；直接逐个 node 文件运行等价。测试覆盖：分类改挂与循环拒绝、token 账本累计/截断/失败扣费/缺 usage、Host 多批次 usage 汇总、手动归类 API、旧工作区默认不再被客户端继承、规则分组与无 preset 的 headless agent 调用只从快捷区排除且仍保留在分类、隐藏项不占最近 5 条名额、双语字典一致性与主题 token 约束。
