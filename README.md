# dsh-composer-progress

给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 加一条**真正的进度条**：在输入框下方显示下载、转录、批处理等后台长任务的「标题 + 进度 + 百分比」，顺带显示 agent 此刻在干什么。

## 它解决什么

长任务跑起来时，聊天界面只有一句「正在执行…」，你分不清它是在正常下载、卡住了、还是早就死在某个角落。

这个插件把进度交还给脚本自己：**任何脚本或插件只要往本地 HTTP 接口推一下数字**，输入框下面立刻出现一条会动的进度条。

## 1.1 版长什么样

- **一行只显示一条**。同时有多个任务时，优先显示**有真实进度**的那条；多个都有进度就取**最早开始**的那条。没有带进度的任务时，显示当前动作（注入上下文 / 正在思考 / 正在运行命令…）。
- **内置活动提示**：按阶段显示——新一轮开始「注入上下文」、等模型「正在思考」、跑命令「正在运行命令」、读写改分成「正在读取 / 正在写入 / 正在编辑」、访问网页「正在访问网页」，结束后短暂显示「已完成分析」。文案在 `index.js` 的 `PHASE_BY_EVENT` 与 `TOOL_TITLES` 两张表里，加阶段只加一行。
- **没有任务时显示一行「无任务」**加一条空槽，告诉你它在，而不是突然冒出来。
- **设置里可切换显示模式**（见下文「显示模式」）。

## 它不会做什么

**调用工具时不会自动出现百分比。**

读文件、执行命令、联网抓页面这些动作，不会自己长出进度——它们顶多显示一行「调用 xxx」的活动文字。

真正的进度条只有一个来源：**某个脚本或插件主动往 `/report` 推数字**。

| 场景 | 会不会显示 |
| --- | --- |
| 你自己的下载 / 转录 / 批处理脚本，推了 `/report` | ✅ 进度条 + 百分比 |
| agent 当前在调用哪个工具 | ✅ 一行活动文字（没有百分比） |
| 工具内部执行到哪了（比如直接跑 `Invoke-WebRequest` 下了几 MB） | ❌ 插件自己看不到；用附带的包装脚本包一层就能看到 |
| AI 正在思考 / 生成回复 | ✅ 分阶段提示（注入上下文 / 正在思考 / 正在运行命令…） |

一句话：**它只显示「有人说给我听」的进度，不显示「它自己猜」的进度。**

## 安装

1. 到本仓库的 **Releases** 页面下载最新的 `dsh-composer-progress-1.1.2.zip`
2. 解压到一个固定目录，例如 `D:\dsh-plugins\dsh-composer-progress`
3. 打开 DSH 的「插件管理」→ 从本地路径安装 → 填该目录的绝对路径
4. 重载插件（或重启 DSH）

## 显示模式

装好后打开 DSH 的**设置**，找到「任务进度条」一项：

| 模式 | 效果 |
| --- | --- |
| **只显示一条**（默认） | 一行只显示一条，其余任务不显示 |
| **收起为气泡** | 还是一行一条，但其余任务收进「▴ N」，点一下弹出气泡看全部 |

选择保存在**这台设备的浏览器**里（`localStorage`），换设备需要重新选。

## 上报进度

Host 端提供四个接口，默认前缀 `/dsh-composer-progress`：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/state` | 读取当前任务列表与 agent 活动 |
| POST | `/report` | 新建或更新一条任务（GET 也支持，方便 shell） |
| POST | `/finish` | 标记完成 / 失败 |
| POST | `/clear` | 清空全部任务 |

`/report` 的 JSON body（`title` 之外都可选）：

```json
{
  "id": "dl",
  "title": "下载 42 个文件",
  "done": 7,
  "total": 42,
  "unit": "个",
  "status": "running",
  "note": "12.3 MB/s"
}
```

没有 `id` 时按 `title` 生成稳定 id，所以同一个标题反复上报会更新同一条。

Shell 友好写法（GET + query）：

```
GET /dsh-composer-progress/report?title=下载&done=3&total=10&id=dl
```

PowerShell 示例（注意用 UTF-8 字节发，否则中文会变问号）：

```powershell
$port = 8080  # 换成你 DSH 的 Web 端口（设置里能看到）
$body = '{"id":"dl","title":"下载 42 个文件","done":7,"total":42}'
$bytes = [System.Text.Encoding]::UTF8.GetBytes($body)
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$port/dsh-composer-progress/report" `
  -ContentType 'application/json; charset=utf-8' -Body $bytes

# 干完了
$done = '{"id":"dl","status":"done"}'
$doneBytes = [System.Text.Encoding]::UTF8.GetBytes($done)
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$port/dsh-composer-progress/finish" `
  -ContentType 'application/json; charset=utf-8' -Body $doneBytes
```

Python 示例：

```python
import json, urllib.request

def report(port, **kw):
    req = urllib.request.Request(
        f"http://127.0.0.1:{port}/dsh-composer-progress/report",
        data=json.dumps(kw, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json; charset=utf-8"},
        method="POST",
    )
    urllib.request.urlopen(req, timeout=3).read()
```

## 自动上报：附带的包装脚本

`scripts/run-with-progress.ps1` 是个通用包装器。**它不是插件内部的东西，而是插件之外的一层「跑命令的外壳」**：插件（Host 侧）拿不到工具内部的实时输出，必须有人把那些数字转成 HTTP 上报——这个脚本就是干这个的。你在它后面跟任何命令，它会逐行读那条命令的输出，自动从里面找出 `12/45`、`37%` 这类数字并上报。

换句话说：**「自动」指的是「包一层之后自动」，不是「什么都不做也会自己冒出来」。** 不经过包装器直接跑的命令，插件依然看不见。

```powershell
# 端口是 DSH 的 Web 端口；标题写进 UTF-8 文件避免中文变问号
$title = 'D:\tmp\title.txt'
[System.IO.File]::WriteAllText($title, '下载 42 个文件', (New-Object System.Text.UTF8Encoding($false)))

& "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile `
  -ExecutionPolicy Bypass -File .\scripts\run-with-progress.ps1 `
  -TitleFile $title -Port 8080 `
  -Command 'python my_download.py'
```

被包装的命令只要往标准输出打印下面这类行，进度条就会动：

```
0/10240000
516087/10240000
37%
```

包装器认这两种格式：

- `已下载/总共`（数字、小数都行，`/` 或 `of` 都认）
- `37%`（0–100 的百分比）

其它行原样透传，不影响命令本身的行为。

### AI 会自己知道

插件加载时会通过 `systemPrompt.context` 把上面这段用法（含脚本的绝对路径）每轮注入给 AI，**装完即用，不需要额外配置，也不需要写任何规则文件**。

示例里的 `-NoProfile -ExecutionPolicy Bypass -File` 是为了绕过 Windows 默认的 `Restricted` 执行策略——不用改系统设置。
## 行为

- 任务 **10 分钟**没更新就当作已死自动消失
- 完成 / 失败的任务保留 **8 秒**给界面收尾
- agent 活动完成后只留 **4 秒**，不长期占着状态栏
- 页面切到后台时轮询从 ~1 秒降到 3 秒
- 最多同时跟踪 **8 条**任务（界面按上面的规则只显示一条）

## 配置项

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `prefix` | `/dsh-composer-progress` | HTTP 路由前缀 |
| `staleMinutes` | `10` | 多久不更新就清理 |
| `doneKeepSeconds` | `8` | 完成后保留秒数 |
| `maxTasks` | `8` | 最多跟踪条数 |
| `maxBodyBytes` | `65536` | 单次上报体积上限 |
| `activityTtlSeconds` | `90` | agent 活动保留时长（完成态固定 4 秒） |
| `showActivity` | `true` | 是否显示 agent 活动 |

## 许可证

MIT

## 安全

所有路由都会检查 `Origin` 和 `Sec-Fetch-Site` 请求头：浏览器里打开的任意网页发来的请求一律 403，只有本机脚本（curl / PowerShell / node，通常不带这两个头）和 DSH 前端（同源）能调用。

也就是说，别人网页里写一段 `fetch('http://127.0.0.1:<port>/dsh-composer-progress/report?title=假的')` 不会在你状态栏里塞任务。
