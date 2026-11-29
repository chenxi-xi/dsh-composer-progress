# dsh-composer-progress

给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 加一条**真正的进度条**：在输入框下方显示下载、转录、批处理等后台长任务的「标题 + 进度 + 百分比」。

## 它解决什么

长任务跑起来时，聊天界面只有一句「正在执行…」，你分不清它是在正常下载、卡住了、还是早就死在某个角落。

这个插件把进度交还给脚本自己：**任何脚本或插件只要往本地 HTTP 接口推一下数字**，输入框下面立刻出现一条会动的进度条，还能顺手显示当前 agent 在调用什么工具。

## 它不会做什么

**调用工具时不会自动出现进度条。**

读文件、执行命令、联网抓页面这些动作，不会自己长出百分比——它们顶多在界面上显示一行「正在调用 xxx」的活动文字。

真正的进度条只有一个来源：**某个脚本或插件主动往 `/report` 推数字**。

| 场景 | 会不会显示 |
| --- | --- |
| 你自己的下载 / 转录 / 批处理脚本，推了 `/report` | ✅ 进度条 + 百分比 |
| agent 当前在调用哪个工具 | ✅ 一行活动文字（没有百分比） |
| 工具内部执行到哪了（比如 `Invoke-WebRequest` 下了几 MB） | ❌ 插件看不到，除非脚本自己上报 |
| AI 正在思考 / 生成回复 | ❌ 不管这个 |

一句话：**它只显示“有人说给我听”的进度，不显示“它自己猜”的进度。**

## 安装

1. 到本仓库的 **Releases** 页面下载最新的 `dsh-composer-progress-1.0.0.zip`
2. 解压到一个固定目录，例如 `D:\dsh-plugins\dsh-composer-progress`
3. 打开 DSH 的「插件管理」→ 从本地路径安装 → 填该目录的绝对路径
4. 重载插件或重启 DSH


```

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

PowerShell 示例：

```powershell
$port = 8080  # 换成你 DSH 的 Web 端口（设置里能看到）
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$port/dsh-composer-progress/report" `
  -ContentType 'application/json' `
  -Body '{"id":"dl","title":"下载 42 个文件","done":7,"total":42}'

# 干完了
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$port/dsh-composer-progress/finish" `
  -ContentType 'application/json' -Body '{"id":"dl","status":"done"}'
```

Python 示例：

```python
import json, urllib.request

def report(port, **kw):
    req = urllib.request.Request(
        f"http://127.0.0.1:{port}/dsh-composer-progress/report",
        data=json.dumps(kw).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    urllib.request.urlopen(req, timeout=3).read()
```

## 行为

- 任务 **10 分钟**没更新就当作已死自动消失
- 完成 / 失败的任务保留 **8 秒**给界面收尾
- 最多同时显示 **8 条**
- 没有任务时整块不渲染，不占地方
- 页面切到后台时轮询从 ~1 秒降到 3 秒
- 可选显示 agent 活动（正在调用哪个工具、在组装上下文）

## 配置项

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `prefix` | `/dsh-composer-progress` | HTTP 路由前缀 |
| `staleMinutes` | `10` | 多久不更新就清理 |
| `doneKeepSeconds` | `8` | 完成后保留秒数 |
| `maxTasks` | `8` | 最多显示条数 |
| `maxBodyBytes` | `65536` | 单次上报体积上限 |
| `activityTtlSeconds` | `90` | agent 活动保留时长 |
| `showActivity` | `true` | 是否显示 agent 活动 |

## 许可证

MIT
