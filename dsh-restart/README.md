# 重启 Harness（@local/dsh-restart）

在 DeepSeek Harness 桌面窗口的标题栏右上角、原生「最小化 / 最大化 / 关闭」按钮的左侧放一个重启按钮。点一下、确认一次，**Desktop 应用和它的 Host 会一起自动重启**，新改的 Host 插件代码立即生效，不需要手动关窗口再打开。

## 按钮在哪里

- 位置：窗口标题栏（40px 那条横带）最右侧，紧挨着最小化按钮的左边。
- 外观：一个圆形箭头图标，只在鼠标悬停时出现淡背景，和窗口按钮同一高度。
- 点击后弹出确认框：说明重启的用途（安装/更新 Host 插件后让它生效）、会中断什么（正在运行的回答、工具调用、终端），以及「取消 / 立即重启」。确认后按钮进入「正在重启…」状态，窗口在几秒内自动重新出现。
- 位置由 `shell.overlay`（框架级浮层）承载，横向偏移用 Window Controls Overlay 的 `env(titlebar-area-*)` 计算，所以窗口宽度变化、最大化、全屏时都不会压到原生按钮。

## 它怎么重启

1. 浏览器端 `POST /dsh-restart/restart`（同源，带 `x-dsh-restart: 1` 头，防止误触）。
2. Host 端解析正在运行的 Desktop 可执行文件（Host 本身是 Electron 的 Node 模式子进程，`process.execPath` 就是 `DeepSeek Harness.exe`），用隐藏子进程方式启动 `restart.ps1`，再回包。不要加 `detached: true`：在这台机器的 Electron 里它会让 Windows PowerShell 不执行脚本就直接退出。
3. `restart.ps1` 只是**启动器**：它通过 WMI（`Win32_Process.Create`）创建真正的执行者 `restart-stage2.ps1`，然后自己退出。WMI 创建的进程挂在 `WmiPrvSE.exe` 下，**不在应用的 Electron job 里**，所以下面杀应用时它不会被一起杀掉。
4. `restart-stage2.ps1` 等 `delayMs`（默认 1.4 秒，让响应先发出），结束本安装目录下的所有进程（Electron 主进程、渲染进程、Host 子进程），确认全部退出后 `Start-Process` 该可执行文件，并检查它是否真的起来了。启动前会把启动器传过来的环境变量（PATH、DSH_* 等）写回，保证新实例和原来一致。
5. 启动新实例前，stage 2 会先 `FreeConsole()` 放弃自己的控制台窗口，再启动应用——否则应用会继承这个控制台，终端窗口会跟着应用一起活下来、还关不掉。WMI 创建 stage 2 时也要求窗口隐藏。效果等同于在资源管理器里双击 exe：没有终端、正常窗口。
6. 全过程写入插件目录的 `restart.log`（时间、PID、进程、结果），出问题时先看这个文件。

为什么要分两级：Electron 会把自己的子进程放进一个 job，杀主进程时这个 job 关闭，job 里所有进程（包括 Host 和它启动的 PowerShell）都会被一起结束。第一版只用一级脚本，所以表现就是「只关闭、不重启」。WMI 的进程创建发生在系统 WMI 服务进程里，天然跳出这个 job。

如果 WMI 用不了，启动器会**直接放弃、不结束任何进程**（宁可这次不重启，也不要把应用关掉却回不来），日志里会写明原因。

## 配置

`cordis.patch.yml` 的 `config` 支持一个字段：

| 字段 | 默认 | 说明 |
|---|---|---|
| `delayMs` | `1400` | stage 2 等待多久再动进程（0–60000），给浏览器留出发送响应的时间。 |

其余细节写死在插件里：只支持 Windows；只接受 POST 且带上述请求头；15 秒内的重复请求会被忽略（防止双击，也保证失败后可以再点，不会变成死按钮）。

## 限制与注意

- **仅 Windows 桌面版**。非 `dsh-app:` / 非 Windows 标题栏环境不注册按钮。
- 重启会**中断正在运行的回答、工具调用和终端**；会话记录、历史、工作区都不受影响（事件在产生时就已写入会话日志）。
- 强制结束进程不经过应用的退出确认，也不会执行 Electron 的 `app.relaunch()`；这是插件从 Host 侧能拿到的唯一可靠路径。
- 如果重启后窗口没有自己回来，手动启动 DeepSeek Harness 即可；`restart.log` 会记录卡在哪一步。
- 卸载：在「插件」里移除本 bundle，然后删掉插件目录里的 `restart.log`。

## 文件

```
dsh-restart/
  package.json        bundle 清单（dsh.bundle.patch + dsh.client）
  cordis.patch.yml    插入 dsh-restart 行
  index.js            Host：解析可执行文件、注册路由、以隐藏子进程启动启动器
  restart.ps1         启动器：用 WMI 创建脱离应用 job 的 stage 2
  restart-stage2.ps1  真正的停止 + 重新启动脚本（隐藏窗口、写日志）
  client.js           Client：标题栏按钮、确认框、重启中状态
  locale/{en,zh}.json 插件名称、描述
  icon.svg            36×36 图标（圆形箭头）
  README.md           本文档
```
