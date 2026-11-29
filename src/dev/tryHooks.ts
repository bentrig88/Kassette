import { fetchDemoTapes } from '../services/demoTapes'
import { getPreviewPlayer } from '../services/previewPlayer'
import { playQueueFrom, primePlayback, registerPreviewItems, setPlayerMode } from '../services/appleMusic'
import { sideEndOf, usePlayerStore } from '../store/playerStore'
import { useMusicStore } from '../store/musicStore'

/** Plays the current side's last song from 28 s, to reach the side's end quickly. */
async function jumpToEnd(): Promise<string> {
  const s = usePlayerStore.getState()
  const q = s.queuedTracks.length > 0 ? s.queuedTracks : (s.currentCassette?.tracks ?? [])
  if (q.length === 0) return 'no tape inserted'
  const end = sideEndOf(s)
  if (end < 0) return 'the side starts past the queue'
  primePlayback()
  await playQueueFrom(q, end, end)
  await getPreviewPlayer().seekToTime(28)
  return `playing ${q[end].name} (side ${s.side}'s last song) from 0:28`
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
