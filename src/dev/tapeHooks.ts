import { tapeHissCutoff, tapeHissLevel, tapeHissLoopSeconds } from '../services/tapeHiss'
import { setWobbleOverride } from '../hooks/useTapeWobble'
import { getPlaybackElement } from '../services/appleMusic'

/**
 * DEV ONLY — `window.__kassetteTape`, console handles for checking the tape
 * sound and the VU meter. main.tsx imports this behind `import.meta.env.DEV`.
 */
const hooks = {
  hissLevel: tapeHissLevel,
  hissLoopSeconds: tapeHissLoopSeconds,
  hissCutoff: tapeHissCutoff,
  /** A/B the speed wobble while listening: wobble(false) / wobble(true); wobble(null) = default. */
  wobble: setWobbleOverride,
  rate: () => getPlaybackElement()?.playbackRate ?? null,
}

declare global {
  interface Window { __kassetteTape?: typeof hooks }
}

window.__kassetteTape = hooks
