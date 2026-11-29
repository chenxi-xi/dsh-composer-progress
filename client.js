/**
 * dsh-composer-progress — 输入框下方的后台任务进度条（Client 半边）。
 *
 * 数据来自 Host 的 /dsh-composer-progress/state，每 ~1 秒轮询一次；
 * 页面在后台时降到 3 秒。没有任务时整块不渲染（返回 null），不占地方。
 * 注册 id 必须等于 loader entry 名（dsh-composer-progress）。
 */
window.__ModuleLoader__.load({
  id: 'dsh-composer-progress',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement

    const API = '/dsh-composer-progress'

    const CSS = `
.dsh-tp {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 2px 2px 6px;
  font-size: 12px;
  line-height: 1.4;
  color: var(--dsw-alias-label-secondary);
}
.dsh-tp-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.dsh-tp-title {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 45%;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: var(--dsw-alias-label-primary);
}
.dsh-tp-bar {
  position: relative;
  flex: 1 1 auto;
  min-width: 40px;
  height: 4px;
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-3);
  overflow: hidden;
}
.dsh-tp-fill {
  position: absolute;
  top: 0;
  left: 0;
  bottom: 0;
  width: 0;
  border-radius: 999px;
  background: var(--dsw-alias-brand-primary);
  transition: width 0.25s ease;
}
.dsh-tp-fill.is-done { background: var(--dsw-alias-state-success-primary); }
.dsh-tp-fill.is-error { background: var(--dsw-alias-state-error-primary); }
.dsh-tp-bar.is-indeterminate .dsh-tp-fill {
  width: 35%;
  animation: dsh-tp-slide 1.1s ease-in-out infinite;
}
@keyframes dsh-tp-slide {
  0% { transform: translateX(-110%); }
  100% { transform: translateX(320%); }
}
.dsh-tp-pct {
  flex: 0 0 auto;
  min-width: 34px;
  text-align: right;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-tp-pct.is-done { color: var(--dsw-alias-state-success-primary); }
.dsh-tp-pct.is-error { color: var(--dsw-alias-state-error-primary); }
`

    function percentOf(task) {
      const total = Number(task.total) || 0
      const done = Number(task.done) || 0
      if (total <= 0) return null
      return Math.max(0, Math.min(100, Math.round((done / total) * 100)))
    }

    function Row(props) {
      const task = props.task
      const pct = percentOf(task)
      const status = task.status || 'running'
      const isDone = status === 'done'
      const isError = status === 'error'
      const label = isDone ? '完成' : isError ? '失败' : pct === null ? '' : pct + '%'
      const fillClass = 'dsh-tp-fill' + (isDone ? ' is-done' : isError ? ' is-error' : '')
      const pctClass = 'dsh-tp-pct' + (isDone ? ' is-done' : isError ? ' is-error' : '')
      const width = pct === null ? (isDone ? '100%' : undefined) : pct + '%'
      return h(
        'div',
        { className: 'dsh-tp-row' },
        h('span', { className: 'dsh-tp-title', title: task.note || task.title }, task.title),
        h(
          'span',
          { className: 'dsh-tp-bar' + (pct === null && !isDone && !isError ? ' is-indeterminate' : '') },
          h('span', { className: fillClass, style: width === undefined ? undefined : { width } }),
        ),
        h('span', { className: pctClass }, label),
      )
    }

    /** 把 Host 侧的 agent 活动折成一条和任务同样的行，复用 Row 的渲染。 */
    function activityRow(act) {
      if (!act || act.kind === 'idle') return null
      const secs = Math.max(0, Math.round((Number(act.elapsedMs) || 0) / 1000))
      const running = act.status === 'running'
      const title = act.title + (running || act.kind === 'context' ? ' · ' + secs + 's' : '')
      return {
        id: 'activity',
        title,
        note: act.detail || '',
        total: 0,
        done: 0,
        status: running ? 'running' : 'done',
      }
    }

    function TaskProgress() {
      const [data, setData] = React.useState(null)

      React.useEffect(() => {
        let alive = true
        let timer = 0
        const tick = async () => {
          try {
            const res = await fetch(API + '/state', { cache: 'no-store' })
            if (res.ok) {
              const json = await res.json()
              if (alive) setData(json)
            }
          } catch (error) {
            /* 插件路由还没挂上或页面离线：下一轮再试 */
          }
          if (alive) timer = setTimeout(tick, document.hidden ? 3000 : 1000)
        }
        tick()
        return () => {
          alive = false
          clearTimeout(timer)
        }
      }, [])

      const tasks = data && Array.isArray(data.tasks) ? data.tasks : []
      const act = data && data.activity ? activityRow(data.activity) : null
      const rows = (act ? [act] : []).concat(tasks)
      if (rows.length === 0) return null
      return h('div', { className: 'dsh-tp' }, rows.slice(0, 3).map((task) => h(Row, { key: task.id, task })))
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const style = document.createElement('style')
        style.setAttribute('data-plugin-css', 'dsh-composer-progress')
        style.textContent = CSS
        document.head.appendChild(style)
        ctx.effect(() => () => style.remove(), 'task-progress: style')

        const slots = (typeof ctx.get === 'function' ? ctx.get('slots') : undefined) || ctx.slots
        if (!slots) return
        slots.inject('conversation.composer.dock', () =>
          slots.register(
            { name: 'conversation.composer.dock', id: 'task-progress', order: 5 },
            () => h(TaskProgress),
          ),
        )
      },
    }
  },
})
