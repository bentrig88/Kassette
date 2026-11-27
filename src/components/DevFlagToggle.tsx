import { setDevFlag, useDevFlag } from '../hooks/useDevFlag'

/** Small bottom-right dev button flipping a persisted boolean flag. */
export function DevFlagToggle({ flag, on, off, title }: { flag: string; on: string; off: string; title: string }) {
  const value = useDevFlag(flag)
  return (
    <div className="dbg-root">
      <button
        className={`dbg-toggle dbg-toggle--text${value ? ' dbg-toggle--on' : ''}`}
        onClick={() => setDevFlag(flag, !value)}
        title={`${title}: ${value ? on : off}`}
        aria-label={title}
        aria-pressed={value}
      >
        {value ? on : off}
      </button>
    </div>
  )
}
