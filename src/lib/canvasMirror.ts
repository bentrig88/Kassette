/**
 * Lets a second copy of a page section show a live WebGL canvas without a
 * second WebGL context: the source canvas publishes "frame rendered" (right
 * after its render, while the drawing buffer is still valid) and mirrors
 * drawImage() it onto a plain 2D canvas. Used by the auth screen's VHS glitch
 * band, which displays a displaced duplicate of the whole stage.
 */
type Listener = (source: HTMLCanvasElement) => void

const listeners = new Set<Listener>()

export function publishMirrorFrame(source: HTMLCanvasElement) {
  listeners.forEach((l) => l(source))
}

export function subscribeMirror(l: Listener) {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

export function hasMirrorSubscribers() {
  return listeners.size > 0
}
