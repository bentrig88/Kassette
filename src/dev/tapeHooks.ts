import { tapeHissLevel } from '../services/tapeHiss'

/**
 * DEV ONLY — `window.__kassetteTape`, console handles for checking the tape
 * sound and the VU meter. main.tsx imports this behind `import.meta.env.DEV`.
 */
const hooks = {
  hissLevel: tapeHissLevel,
}

declare global {
  interface Window { __kassetteTape?: typeof hooks }
}

window.__kassetteTape = hooks
