/**
 * dsh-composer-progress — 输入框下方的后台任务进度条（Client 半边）。
 *
 * 数据来自 Host 的 /dsh-composer-progress/state，每 ~1 秒轮询一次；
 * 页面在后台时降到 3 秒。没有任务时显示一行「无任务」，不占多余高度。
 * 注册 id 必须等于 loader entry 名（@local/dsh-composer-progress）。
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-composer-progress',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement

    const API = '/dsh-composer-progress'
    const MODE_KEY = 'dsh-tp-mode'

    /** 读显示模式：'1' = 优先级排序（默认），'2' = 收起为气泡。 */
    function readMode() {
      try {
        return localStorage.getItem(MODE_KEY) === '2' ? '2' : '1'
      } catch (error) {
        return '1'
      }
    }

    const CSS = `
.dsh-tp {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 0;
  width: 208px;
  max-width: none;
  font-size: 12px;
  line-height: 1.2;
  color: var(--dsw-alias-label-secondary);
}
.dsh-tp-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.dsh-tp-title {
  flex: 0 0 96px;
  min-width: 0;
  max-width: 96px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  text-align: right;
  color: var(--dsw-alias-label-primary);
}
.dsh-tp-bar {
  position: relative;
  flex: 0 0 70px;
  min-width: 0;
  max-width: none;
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
  flex: 0 0 30px;
  min-width: 0;
  text-align: right;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-tp-pct.is-done { color: var(--dsw-alias-state-success-primary); }
.dsh-tp-pct.is-error { color: var(--dsw-alias-state-error-primary); }
.dsh-tp { animation: dsh-tp-in 0.16s ease; }
@keyframes dsh-tp-in {
  from { opacity: 0; }
  to { opacity: 1; }
}
.dsh-tp-row.is-idle { opacity: 0.45; }
.dsh-tp.is-idle { padding: 0; gap: 0; }
.dsh-tp-wrap { position: relative; display: flex; }
.dsh-tp.is-compact {
  flex-direction: row;
  align-items: center;
  width: auto;
  gap: 4px;
}
.dsh-tp.is-compact .dsh-tp-row { flex: 0 0 auto; }
.dsh-tp-more {
  border: 0;
  padding: 0 2px;
  background: transparent;
  color: var(--dsw-alias-brand-primary);
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
}
.dsh-tp-more:hover { text-decoration: underline; }
.dsh-tp-pop {
  position: absolute;
  bottom: calc(100% + 6px);
  left: 0;
  z-index: 30;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 190px;
  padding: 8px;
  border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-secondary);
  background: var(--dsw-alias-bg-layer-1);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
}
.dsh-tp-set { display: flex; flex-direction: column; gap: 8px; }
.dsh-tp-set-opt {
  display: flex;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-secondary);
  cursor: pointer;
}
.dsh-tp-set-opt.is-on { border-color: var(--dsw-alias-brand-primary); }
.dsh-tp-set-opt input { margin: 2px 0 0; flex: 0 0 auto; }
.dsh-tp-set-title { font-size: 13px; color: var(--dsw-alias-label-primary); }
.dsh-tp-set-desc {
  margin-top: 2px;
  font-size: 12px;
  line-height: 1.45;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-tp-set-foot { font-size: 12px; color: var(--dsw-alias-label-tertiary); }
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
      const running = act.status === 'running'
      return {
        id: 'activity',
        title: act.title,
        note: act.detail || '',
        total: 0,
        done: 0,
        status: running ? 'running' : 'done',
      }
    }

    /** 运行中且带进度的排最前，其次是不确定进度的运行中任务，已完成的沉底。 */
    function rank(task) {
      const running = (task.status || 'running') === 'running'
      const hasTotal = (Number(task.total) || 0) > 0
      if (running && hasTotal) return 0
      if (running) return 1
      return 2
    }

    function TaskProgress() {
      const [data, setData] = React.useState(null)
      const [mode, setMode] = React.useState(readMode)
      const [open, setOpen] = React.useState(false)

      React.useEffect(() => {
        let alive = true
        let timer = 0
        const tick = async () => {
          try {
            const res = await fetch(API + '/state', { cache: 'no-store' })
            if (res.ok) {
              const json = await res.json()
              if (alive) {
                setData(json)
                setMode(readMode())
              }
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
      const rows = (act ? [act] : []).concat(tasks).sort((a, b) => {
        const diff = rank(a) - rank(b)
        if (diff !== 0) return diff
        return (Number(a.startedAt) || 0) - (Number(b.startedAt) || 0)
      })

      if (rows.length === 0) {
        return h(
          'div',
          { className: 'dsh-tp is-idle' },
          h(
            'div',
            { className: 'dsh-tp-row is-idle' },
            h('span', { className: 'dsh-tp-title' }, '无任务'),
            h('span', { className: 'dsh-tp-bar is-idle' }),
          ),
        )
      }

      if (mode === '2' && rows.length > 1) {
        const rest = rows.slice(1)
        return h(
          'div',
          { className: 'dsh-tp-wrap' },
          h(
            'div',
            { className: 'dsh-tp is-compact' },
            h(Row, { key: rows[0].id, task: rows[0] }),
            h(
              'button',
              {
                className: 'dsh-tp-more',
                type: 'button',
                title: open ? '收起' : '展开其余 ' + rest.length + ' 条任务',
                onClick: () => setOpen((value) => !value),
              },
              (open ? '▾ ' : '▴ ') + rest.length,
            ),
          ),
          open
            ? h('div', { className: 'dsh-tp-pop' }, rest.map((task) => h(Row, { key: task.id, task })))
            : null,
        )
      }

      return h('div', { className: 'dsh-tp' }, rows.slice(0, 1).map((task) => h(Row, { key: task.id, task })))
    }

    const MODES = [
      {
        value: '1',
        label: '只显示一条',
        desc: '一次只显示一条：优先有真实进度的任务；同时有多个时，取最早开始的那条。',
      },
      {
        value: '2',
        label: '收起为气泡',
        desc: '还是一行只显示一条，但其余任务收进「▴ N」，点一下展开气泡看全部。',
      },
    ]

    function ModePanel() {
      const [mode, setMode] = React.useState(readMode)
      const choose = (value) => {
        try {
          localStorage.setItem(MODE_KEY, value)
        } catch (error) {
          /* 存储被禁：本次选择仍然生效，只是不记住 */
        }
        setMode(value)
      }
      return h(
        'div',
        { className: 'dsh-tp-set' },
        MODES.map((item) =>
          h(
            'label',
            { key: item.value, className: 'dsh-tp-set-opt' + (mode === item.value ? ' is-on' : '') },
            h('input', {
              type: 'radio',
              name: 'dsh-tp-mode',
              checked: mode === item.value,
              onChange: () => choose(item.value),
            }),
            h(
              'div',
              null,
              h('div', { className: 'dsh-tp-set-title' }, item.label),
              h('div', { className: 'dsh-tp-set-desc' }, item.desc),
            ),
          ),
        ),
        h('div', { className: 'dsh-tp-set-foot' }, '选择保存在这台设备的浏览器里，换设备需要重新选。'),
      )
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
        slots.inject('settings.section', () =>
          slots.register(
            { name: 'settings.section', id: 'task-progress', order: 30, label: '任务进度条' },
            () => h(ModePanel),
          ),
        )
      },
    }
  },
})
