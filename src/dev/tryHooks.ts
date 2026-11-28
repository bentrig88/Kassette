import { fetchDemoTapes } from '../services/demoTapes'
import { getPreviewPlayer } from '../services/previewPlayer'
import { playQueueFrom, registerPreviewItems, setPlayerMode } from '../services/appleMusic'

/**
 * DEV ONLY — `window.__kassetteTry`, console handles for checking try-it mode
 * in a signed-out browser. main.tsx imports this behind `import.meta.env.DEV`.
 */
const hooks = {
  fetchDemoTapes,
  player: getPreviewPlayer,
  setPlayerMode,
  registerPreviewItems,
  playQueueFrom,
}

declare global {
  interface Window { __kassetteTry?: typeof hooks }
}

window.__kassetteTry = hooks
