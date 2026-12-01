/**
 * DSH 任务进度（Host 插件）
 *
 * 维护一张内存里的任务表；外部脚本、其他插件通过 HTTP 把进度推上来，
 * 前端（client.js）在输入框下方轮询显示「标题 + 进度条 + 百分比」。
 *
 *   GET  /dsh-composer-progress/state               → { ok, ts, tasks: [...] }
 *   POST /dsh-composer-progress/report              → 建/更新一条任务
 *        body: { id?, title?, done?, total?, unit?, note?, status? }
 *        GET 也可以，用 query：/report?title=下载&done=3&total=10&id=dl
 *   POST /dsh-composer-progress/finish  { id, status?: 'done'|'error', note? }
 *   POST /dsh-composer-progress/clear               → 清空
 *
 * 用法举例（PowerShell）：
 *   Invoke-RestMethod -Method Post -Uri http://127.0.0.1:<port>/dsh-composer-progress/report `
 *     -ContentType 'application/json' -Body '{"id":"dl","title":"下载 42 个文件","done":7,"total":42}'
 * 任务 10 分钟没更新会自动消失；完成的保留 8 秒给界面收尾。
 */

import { fileURLToPath } from 'node:url'

export const inject = ['webServer', 'systemPrompt']

const DEFAULTS = {
  /** 路由前缀。 */
  prefix: '/dsh-composer-progress',
  /** 运行中的任务多久没更新就当成已死（分钟）。 */
  staleMinutes: 10,
  /** 完成/失败的任务在界面上保留多久（秒）。 */
  doneKeepSeconds: 8,
  /** 最多同时保留多少条任务。 */
  maxTasks: 8,
  /** 提交体大小上限（字节）。 */
  maxBodyBytes: 64 * 1024,
  /** agent 活动（调用工具/组装上下文）在界面上保留多久（秒）。 */
  activityTtlSeconds: 90,
  /** 是否把 agent 活动也放进 /state。 */
  showActivity: true,
}

/** 把标题变成稳定 id，保证同一标题的多次上报落到同一条任务上。 */
function stableId(title) {
  let hash = 0
  for (let i = 0; i < title.length; i += 1) {
    hash = (hash * 31 + title.charCodeAt(i)) | 0
  }
  return 'task-' + Math.abs(hash).toString(36)
}

function toNumber(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/** 把工具参数压成一行短摘要，给「调用 xxx」后面当细节。 */
function summarizeArguments(args) {
  try {
    if (args == null) return ''
    if (typeof args === 'string') return args.length > 80 ? args.slice(0, 80) + '…' : args
    const text = JSON.stringify(args)
    if (!text || text === '{}') return ''
    return text.length > 80 ? text.slice(0, 80) + '…' : text
  } catch {
    return ''
  }
}

/** 读 JSON 请求体；空体返回空对象。 */
async function readJsonBody(req, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new Error('body too large')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (!text) return {}
  const parsed = JSON.parse(text)
  return parsed && typeof parsed === 'object' ? parsed : {}
}

function sendJson(res, code, body) {
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(body))
}

/**
 * 挡住浏览器里打开的任意网页：它们的请求一定带 Origin / Sec-Fetch-Site，
 * 本地脚本（curl、PowerShell、node）通常两者都不带。
 * 返回空串表示放行，否则是要回给调用方的拒绝原因。
 */
function crossSiteReason(req) {
  const site = String((req.headers && req.headers['sec-fetch-site']) || '').toLowerCase()
  if (site === 'cross-site') return 'cross-site request rejected'
  const origin = String((req.headers && req.headers.origin) || '')
  if (!origin || origin === 'null') return ''
  try {
    const host = new URL(origin).hostname.toLowerCase().replace(/^\[|\]$/g, '')
    if (host === '127.0.0.1' || host === 'localhost' || host === '::1') return ''
  } catch {
    return 'malformed origin'
  }
  return 'cross-origin request rejected'
}

export function apply(ctx, config) {
  const cfg = { ...DEFAULTS, ...(config || {}) }
  const tasks = new Map()
  const staleMs = cfg.staleMinutes * 60_000
  const doneKeepMs = cfg.doneKeepSeconds * 1000
  /** 最近一步 agent 活动（tool/call、request/header 等），给界面画一条「正在…」的进度。 */
  let activity = null
  const activityTtlMs = Math.max(5_000, cfg.activityTtlSeconds * 1000)

  // 告诉 AI 什么时候该用包装脚本上报进度。每轮注入一小段，命中缓存后几乎不花钱；
  // 路径由插件自身位置推导，装到哪儿都对。
  let wrapperPath = ''
  try {
    wrapperPath = fileURLToPath(new URL('./scripts/run-with-progress.ps1', import.meta.url))
  } catch {
    wrapperPath = ''
  }
  if (wrapperPath && ctx.systemPrompt && typeof ctx.systemPrompt.context === 'function') {
    try {
      ctx.effect(
        () =>
          ctx.systemPrompt.context({
            name: 'task-progress:howto',
            order: 900,
            text: () =>
              [
                '【任务进度条】本机装了 dsh-composer-progress，状态栏能显示长任务进度。',
                '跑预计超过十几秒的命令（下载、解压、编译、批量复制或转换）时，用下面这个包装器跑，命令输出里出现 `12/45` 或 `37%` 就会自动变成进度条：',
                'powershell -NoProfile -ExecutionPolicy Bypass -File "' + wrapperPath + '" -TitleFile <UTF-8 标题文件> -Command "<原命令>"',
                '中文标题先写进 UTF-8 临时文件再传 -TitleFile（直接传 -Title 会变成 ??）。几秒内结束的短命令不用套。',
              ].join('\n'),
          }),
        'dsh-composer-progress: 用法提示注入',
      )
    } catch {
      // 注入失败不影响进度条本身
    }
  }

  /** 丢掉过期任务，并压到 maxTasks 以内。 */
  function prune(now) {
    for (const [id, task] of tasks) {
      const age = now - task.updatedAt
      if (task.status === 'running' ? age > staleMs : age > doneKeepMs) {
        tasks.delete(id)
      }
    }
    if (tasks.size <= cfg.maxTasks) return
    const ordered = [...tasks.values()].sort((a, b) => a.updatedAt - b.updatedAt)
    for (const task of ordered.slice(0, tasks.size - cfg.maxTasks)) {
      tasks.delete(task.id)
    }
  }

  function list(now) {
    prune(now)
    return [...tasks.values()]
      .sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id))
      .map((task) => ({ ...task }))
  }

  /** 建或更新一条任务。 */
  function upsert(input, now) {
    const raw = input && typeof input === 'object' ? input : {}
    const title = typeof raw.title === 'string' ? raw.title.trim() : ''
    const id = String(raw.id || raw.key || '').trim() || (title ? stableId(title) : 'task-' + now.toString(36))
    let task = tasks.get(id)
    if (!task) {
      task = {
        id,
        title: title || '任务',
        done: 0,
        total: 0,
        unit: '',
        note: '',
        status: 'running',
        startedAt: now,
        updatedAt: now,
      }
      tasks.set(id, task)
    }
    if (title) task.title = title.slice(0, 120)
    const done = toNumber(raw.done ?? raw.current ?? raw.value)
    if (done !== null) task.done = Math.max(0, done)
    const total = toNumber(raw.total ?? raw.max ?? raw.size)
    if (total !== null) task.total = total > 0 ? total : 0
    if (raw.unit != null) task.unit = String(raw.unit).slice(0, 16)
    if (raw.note != null) task.note = String(raw.note).slice(0, 240)

    const explicit = typeof raw.status === 'string' ? raw.status.trim().toLowerCase() : ''
    if (explicit === 'done' || explicit === 'error' || explicit === 'running') {
      task.status = explicit
    } else if (task.total > 0 && task.done >= task.total) {
      task.status = 'done'
    } else {
      task.status = 'running'
    }
    task.updatedAt = now
    return task
  }

  // ---- agent 活动：从会话事件里跟出「正在调用哪个工具 / 正在组装上下文」 ----

  function sessionIdOf(session) {
    if (!session) return ''
    if (typeof session.id === 'string') return session.id
    if (session.header && typeof session.header.id === 'string') return session.header.id
    return ''
  }

  // 阶段表：会话事件 → 状态栏文案。以后新增阶段只在这里加一行，不用改判断逻辑。
  const PHASE_BY_EVENT = {
    'turn/start': { kind: 'context', title: '注入上下文' },
    'step/start': { kind: 'thinking', title: '正在思考' },
    'request/header': { kind: 'thinking', title: '正在思考' },
  }

  // 工具名 → 阶段文案。没命中就用「调用 xxx」，所以新增工具不需要改这里。
  const TOOL_TITLES = [
    [/^(pwsh|bash|shell|powershell|cmd|terminal|execute|run_code)$/i, '正在运行命令'],
    [/^(read|read_file|read_image)$/i, '正在读取'],
    [/^(write|write_file)$/i, '正在写入'],
    [/^(edit|edit_file|multi_edit)$/i, '正在编辑'],
    [/^(grep|glob|search)/i, '正在搜索'],
    [/^(web_fetch|web_search)/i, '正在访问网页'],
    [/^subagent/i, '正在协调'],
    [/^video_/i, '正在处理视频'],
    [/^office_/i, '正在处理文档'],
    [/^meme/i, '正在找表情'],
  ]

  function titleOfTool(name) {
    for (const [pattern, title] of TOOL_TITLES) {
      if (pattern.test(name)) return title
    }
    return '调用 ' + name
  }

  // 正在运行的调用集合（callId → { name, startedAt }）。
  // 用集合而不是单个 activity：并发工具时只要还有一个在跑，就不该切回「正在思考」。
  const runningTools = new Map()

  ctx.on('session/event', (session, event) => {
    try {
      const sid = sessionIdOf(session)
      const type = String((event && event.type) || '')
      const data = (event && event.data) || {}
      const now = Date.now()
      if (type === 'tool/call') {
        const name = String(data.name || '工具')
        const callId = String(data.callId || '')
        runningTools.set(callId || 'call-' + runningTools.size, { name, startedAt: now })
        activity = {
          id: 'activity',
          kind: 'tool',
          sessionId: sid,
          tool: name,
          title: titleOfTool(name),
          detail: summarizeArguments(data.arguments),
          status: 'running',
          done: 0,
          total: 0,
          startedAt: now,
          updatedAt: now,
          callId,
        }
      } else if (type === 'tool/result') {
        const message = data.message || {}
        const cid = String(message.callId || message.toolCallId || '')
        if (cid) runningTools.delete(cid)
        else runningTools.delete(activity && activity.callId ? activity.callId : '')
        if (runningTools.size === 0) {
          // 全部结束：短暂显示完成态（/state 里 done 只留 4 秒）。
          if (activity && activity.kind === 'tool') {
            activity = { ...activity, kind: 'tool-done', status: 'done', updatedAt: now }
          }
        } else {
          // 还有并发调用在跑：显示最后一个仍在运行的工具。
          const last = Array.from(runningTools.values()).pop()
          activity = {
            id: 'activity',
            kind: 'tool',
            sessionId: sid,
            tool: last.name,
            title: titleOfTool(last.name),
            detail: '',
            status: 'running',
            done: 0,
            total: 0,
            startedAt: last.startedAt,
            updatedAt: now,
            callId: '',
          }
        }
      } else if (PHASE_BY_EVENT[type]) {
        const phase = PHASE_BY_EVENT[type]
        // 有工具在跑时不要被后面的阶段盖掉：同一步里 step/start 可能晚于 tool/call 到达。
        if (runningTools.size === 0) {
          activity = {
            id: 'activity',
            kind: phase.kind,
            sessionId: sid,
            title: phase.title,
            detail: '',
            status: 'running',
            done: 0,
            total: 0,
            startedAt: now,
            updatedAt: now,
          }
        }
      } else if (type === 'assistant/message') {
        if (runningTools.size === 0 && activity && activity.status === 'running') {
          activity = {
            ...activity,
            kind: 'thinking-done',
            title: '已完成分析',
            status: 'done',
            updatedAt: now,
          }
        }
      } else if (type === 'turn/end') {
        activity = null
      } else if (type === 'user/message') {
        if (!activity || activity.status === 'done') activity = null
      }
    } catch {
      // 活动跟踪失败不影响工具执行
    }
  })

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: cfg.prefix + '/state',
        handler: (req, res) => {
          const rejected = crossSiteReason(req)
          if (rejected) {
            sendJson(res, 403, { ok: false, error: rejected })
            return
          }
          const now = Date.now()
          const activityTtl = activity && activity.status === 'done' ? 4000 : activityTtlMs
          const liveActivity =
            cfg.showActivity && activity && now - activity.updatedAt <= activityTtl
              ? { ...activity, elapsedMs: Math.max(0, now - activity.startedAt) }
              : null
          sendJson(res, 200, { ok: true, ts: now, tasks: list(now), activity: liveActivity })
        },
      }),
    'task-progress: state route',
  )

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: cfg.prefix + '/report',
        handler: async (req, res) => {
          const rejected = crossSiteReason(req)
          if (rejected) {
            sendJson(res, 403, { ok: false, error: rejected })
            return
          }
          let input = {}
          try {
            const url = new URL(req.url || '/', 'http://local')
            input = Object.fromEntries(url.searchParams)
            if (req.method === 'POST') {
              input = { ...input, ...(await readJsonBody(req, cfg.maxBodyBytes)) }
            }
          } catch (error) {
            sendJson(res, 400, { ok: false, error: String((error && error.message) || error) })
            return
          }
          const now = Date.now()
          const task = upsert(input, now)
          sendJson(res, 200, { ok: true, task: { ...task } })
        },
      }),
    'task-progress: report route',
  )

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: cfg.prefix + '/finish',
        handler: async (req, res) => {
          const rejected = crossSiteReason(req)
          if (rejected) {
            sendJson(res, 403, { ok: false, error: rejected })
            return
          }
          let input = {}
          try {
            const url = new URL(req.url || '/', 'http://local')
            input = Object.fromEntries(url.searchParams)
            if (req.method === 'POST') {
              input = { ...input, ...(await readJsonBody(req, cfg.maxBodyBytes)) }
            }
          } catch (error) {
            sendJson(res, 400, { ok: false, error: String((error && error.message) || error) })
            return
          }
          const now = Date.now()
          const id = String(input.id || input.key || '').trim()
          const task = id ? tasks.get(id) : undefined
          if (!task) {
            sendJson(res, 404, { ok: false, error: 'no such task' })
            return
          }
          task.status = input.status === 'error' ? 'error' : 'done'
          if (input.note != null) task.note = String(input.note).slice(0, 240)
          task.updatedAt = now
          sendJson(res, 200, { ok: true, task: { ...task } })
        },
      }),
    'task-progress: finish route',
  )

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: cfg.prefix + '/clear',
        handler: (req, res) => {
          const rejected = crossSiteReason(req)
          if (rejected) {
            sendJson(res, 403, { ok: false, error: rejected })
            return
          }
          tasks.clear()
          sendJson(res, 200, { ok: true })
        },
      }),
    'task-progress: clear route',
  )
}
