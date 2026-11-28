import { useId } from 'react'

export interface TryCardAction {
  label: string
  onClick?: () => void
  /** Renders a link that opens in a new tab instead of a button. */
  href?: string
  primary?: boolean
}

interface Props {
  title: string
  body: string
  actions: TryCardAction[]
  onClose?: () => void
}

/**
 * Try-it mode's message card over a dimmed screen: the end-of-tape sign-up
 * prompt, the phone card and the empty-library screen.
 */
export function TryCard({ title, body, actions, onClose }: Props) {
  const titleId = useId()
  return (
    <div className="try-card-backdrop" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="try-card">
        {onClose && (
          <button type="button" className="try-card-close" aria-label="Close" onClick={onClose}>×</button>
        )}
        <h2 id={titleId} className="try-card-title">{title}</h2>
        <p className="try-card-body">{body}</p>
        <div className="try-card-actions">
          {actions.map((a) => {
            const cls = `try-card-btn${a.primary ? ' try-card-btn--primary' : ''}`
            return a.href ? (
              <a key={a.label} className={cls} href={a.href} target="_blank" rel="noopener">{a.label}</a>
            ) : (
              <button key={a.label} type="button" className={cls} onClick={a.onClick}>{a.label}</button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
