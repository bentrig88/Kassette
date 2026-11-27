import { useEffect, useRef } from 'react'
import { subscribeMirror } from '../lib/canvasMirror'

/**
 * 2D copy of the 3D hero for the auth screen's VHS glitch band (a displaced
 * duplicate of the whole stage). Copies each rendered frame instead of
 * running a second WebGL context.
 */
export function HeroMirror() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => subscribeMirror((source) => {
    const c = ref.current
    if (!c) return
    if (c.width !== source.width || c.height !== source.height) {
      c.width = source.width
      c.height = source.height
    }
    const ctx = c.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, c.width, c.height)
    ctx.drawImage(source, 0, 0)
  }), [])
  return <canvas ref={ref} className="auth-hero-3d auth-hero-3d--mirror" aria-hidden="true" />
}
