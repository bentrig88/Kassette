import { fetchDemoTapes } from '../services/demoTapes'
import { getPreviewPlayer } from '../services/previewPlayer'
import { playQueueFrom, primePlayback, registerPreviewItems, setPlayerMode } from '../services/appleMusic'
import { usePlayerStore } from '../store/playerStore'
import { useMusicStore } from '../store/musicStore'

/** Plays the inserted tape's last track from 28 s, to reach the tape's end quickly. */
async function jumpToEnd(): Promise<string> {
  const s = usePlayerStore.getState()
  const q = s.queuedTracks.length > 0 ? s.queuedTracks : (s.currentCassette?.tracks ?? [])
  if (q.length === 0) return 'no tape inserted'
  primePlayback()
  await playQueueFrom(q, q.length - 1)
  await getPreviewPlayer().seekToTime(28)
  return `playing ${q[q.length - 1].name} from 0:28`
}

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
  jumpToEnd,
  stores: { music: useMusicStore, player: usePlayerStore },
}

declare global {
  interface Window { __kassetteTry?: typeof hooks }
}

window.__kassetteTry = hooks
