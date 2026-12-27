# 桌面通知（desktop-notify）

当后台运行的 agent **需要权限确认**或**向你提问**时，在 Windows 右下角弹出一个原生 toast 通知，这样不用一直盯着 Harness 窗口。通知只是提醒：不能、也不需要在这里点允许/拒绝或回答问题，回到 Harness 里处理即可。

## 触发点

插件只监听两个 Harness Host 事件（均为 waterfall，纯观察，不改变原有流程）：

| 事件 | 来源 | 通知标题 |
|---|---|---|
| `approval/request` | `@deepseek-ai/dsh-user-approval`，敏感工具操作请求一次性授权时 | 需要权限确认 |
| `user-questions/request` | `@deepseek-ai/dsh-user-questions`，agent 调用 `ask_user_question` 时 | agent 在提问 |

当单个问题带 `intent.kind === 'approval'`（Harness 用问题形式呈现授权）时，也归为「需要权限确认」。

通知正文取展示文本（`displayReason` / 问题文本），压成一行后最多保留 **100 个字符**并加省略号。可以通过配置调整。

## 启用

插件以 Cordis bundle 形式安装在当前 profile（`desktop`），由 Harness 的插件管理器安装和启用：

1. 安装后会自动出现在 **设置 → 插件**（Plugin Manager）的插件列表中，标题为「桌面通知」。
2. 列表里的开关就是启用/停用；停用后不再监听事件，也不弹通知。
3. 若需重装（例如换了机器或 profile 被重置），在插件管理器里安装本目录：

   - 目标（安装目录）：`D:\Agent\dsh-plugin\desktop-notify`
   - 该目录自带 `cordis.patch.yml`，安装后会插入 `desktop-notify` 这一行。

## 配置

在 profile 的 `cordis.patch.yml` 中覆盖这一行的 `config`（用户 patch 层优先于 bundle 层）：

```yaml
- id: desktop-notify
  name: '@local/dsh-desktop-notify'
  config:
    approval: true        # 权限请求弹窗，默认 true
    questions: true       # agent 提问弹窗，默认 true
    maxBodyLength: 100    # 正文字符数上限，默认 100
    appId: 'electron.app.DeepSeek Harness'  # toast 归属的 AppUserModelID
    silent: false         # true 时静音弹出
```

改完由 Harness 重新加载该插件，无需重启整个应用即可生效。

## 怎么测试

两个 Handoff 流程都很容易主动触发。

### 1. 测试「agent 在提问」

在任意会话里发送：

> 请用 ask_user_question 工具问我一个测试问题，给两个选项。

agent 调用该工具的瞬间，右下角应出现标题为「agent 在提问」的 toast，正文是问题本身；同时 Harness 里出现回答面板。回答面板和 toast 互不影响。

### 2. 测试「需要权限确认」

在任意会话里发送：

> 请在工作区之外的目录（例如 `D:\dsh-notify-test`）写一个测试文件；如果被沙箱拦截，就按审批流程申请一次。

agent 触发需要审批的操作时，右下角应出现标题为「需要权限确认」的 toast，正文是 Harness 给出的审批说明；同时 Harness 里出现允许/拒绝面板。批准或拒绝都在 Harness 里完成，toast 只是提醒。

> 也可以用命令行参数让一次 `pwsh` 调用直接申请提权（`sandbox_permissions: danger-full-access`），同样会走审批。

## 实现说明

- **依赖**：不新增任何 npm 依赖。toast 由 Windows 自带的 Windows PowerShell 5.1（`System32\WindowsPowerShell\v1.0\powershell.exe`）调用 WinRT `Windows.UI.Notifications` 弹出；脚本 `toast.ps1` 只含 ASCII，中文标题/正文由 Node 以 UTF-16 参数传入。
- **归属**：使用 DeepSeek Harness 已注册的 AppUserModelID（`electron.app.DeepSeek Harness`，由安装包创建的开始菜单快捷方式注册），因此通知归属显示为 DeepSeek Harness，不需要新建快捷方式或注册表项。注册失败时回退到 Windows PowerShell 的 AppUserModelID。
- **不阻塞**：监听器先调用 `next()` 放行真正的决策/回答流程，再 fire-and-forget 地启动 PowerShell；不 await、不改返回值。
- **先于答复者**：Harness 的 Web 答复者会「认领」请求、不再调用 `next()`，所以插件用 `prepend: true` 注册在这些答复者之前；本插件只观察并立即委托 `next()`，不认领、不改变结果。
- **不重复**：同一请求事件对象只通知一次（WeakSet 去重），每个新请求各弹一次。
- **失败隔离**：启动失败、脚本非零退出只写 `[desktop-notify]` 前缀日志（Harness 日志），绝不让异常进入 waterfall；PowerShell 子进程 20 秒超时回收。
- **平台**：仅 Windows。其他平台上插件加载后记一条日志并保持静默。

## 文件

| 文件 | 作用 |
|---|---|
| `index.js` | Host 插件：监听两个事件、截断正文、去重、spawn PowerShell |
| `toast.ps1` | 纯 ASCII 的 Windows toast 发送脚本（WinRT，无第三方模块） |
| `cordis.patch.yml` | bundle patch：插入 `desktop-notify` 插件行 |
| `locale/en.json`、`locale/zh.json` | 插件管理器里的标题/描述 |
| `icon.svg` | 插件图标 |

## 自测（开发用，不弹真实通知）

工作区根目录的 `test/plugin-test.mjs` 用打桩的 `spawn` 加载真实插件代码，验证监听顺序、`next()` 委托、去重、标题/正文、截断与失败隔离：

```powershell
node test/plugin-test.mjs
```

可直接使用 Harness 自带的 Node：`D:\Program Files\DeepSeek Harness\resources\runtime\primary-runtime\dependencies\node\bin\node.exe`。
