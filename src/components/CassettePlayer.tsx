import { Component, Suspense, lazy, useEffect, useLayoutEffect, useRef, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { motion, useMotionValue, useTransform, animate } from 'framer-motion'
import { deckQueue, sideEndOf, usePlayerStore } from '../store/playerStore'
import { FLIP, otherSide, sideEndIndex, sidePositionMs } from '../lib/tapeSide'
import type { Side } from '../lib/tapeSide'
import { useMusicStore } from '../store/musicStore'
import { getMusicKitInstance, getPlaybackElement, isPreviewMode, playQueueFrom, primePlayback, queueWindowIds, shuffleTracks, windowInSync } from '../services/appleMusic'
import { playbackStates } from '../lib/playbackStates'
import { getPreviewPlayer } from '../services/previewPlayer'
import { useVUMeter } from '../hooks/useVUMeter'
import { useAudioFilter } from '../hooks/useAudioFilter'
import { useRewindSFX } from '../hooks/useRewindSFX'
import { useButtonSFX } from '../hooks/useButtonSFX'
import { useDoorSFX } from '../hooks/useDoorSFX'
import { useMotorSFX } from '../hooks/useMotorSFX'
import { useTapeHiss } from '../hooks/useTapeHiss'
import { useTapeWobble } from '../hooks/useTapeWobble'
import { usePreviewAnalysis } from '../hooks/usePreviewAnalysis'
import { useDeckKeys } from '../hooks/useDeckKeys'
import type { AudioQuality } from '../types/music'
import { getTapeNormalizer, isFreeTempo } from '../services/featureNormalize'
import { VU_DEFAULT } from '../lib/vuModel'
import type { VuMusic } from '../lib/vuModel'
import * as A from '../assets/player/playerAssets'
import logoUrl from '../assets/misc/logo.svg'
import { CassetteTapeBody } from './CassetteTapeBody'
import { setTapes3d, useTapes3d } from '../lib/tapes3d'

// The inserted tape in 3D (lazy; only used when the 3D carousel is on — it
// flies the tape in and hands off to this canvas). 2D body on failure.
/** DEV ONLY: `?vu-model` drives try-it mode's meter from the model too (to check it signed out). */
const DEV_VU_MODEL = import.meta.env.DEV && new URLSearchParams(window.location.search).has('vu-model')

/** Try-it mode: the preview player's analyser drives the VU meter (stable identity). */
const previewAnalyser = () => getPreviewPlayer().getAnalyser()

const BayTape3D = lazy(() => import('./BayTape3D'))
// The insert flight, under the door (also lazy; mounted only until it has landed).
const FlightTape3D = lazy(() => import('./FlightTape3D'))

class BayBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(err: unknown) {
    console.warn('[CassettePlayer] 3D bay tape unavailable, using 2D:', err)
    setTapes3d({ flightShown: true, landed: true, bayVisible: true }) // don't wait on a canvas that isn't coming
  }
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}
import { TrackDisplay } from './TrackDisplay'
import { TapeCounter } from './TapeCounter'

// dB meter tick positions: y offset relative to db frame top (frame is at player y=45)
const DB_TICKS = [
  { label: '3',   y: 3   },
  { label: '2',   y: 26  },
  { label: '1',   y: 49  },
  { label: '0',   y: 72  },
  { label: '-1',  y: 95  },
  { label: '-2',  y: 118 },
  { label: '-3',  y: 141 },
  { label: '-5',  y: 174 },
  { label: '-7',  y: 207 },
  { label: '-10', y: 240 },
  { label: '-20', y: 286 },
]

export function CassettePlayer() {
  const currentCassette      = usePlayerStore((s) => s.currentCassette)
  const queuedTracks         = usePlayerStore((s) => s.queuedTracks)
  const isInserted           = usePlayerStore((s) => s.isInserted)
  const playbackState        = usePlayerStore((s) => s.playbackState)
  const queueDirty           = usePlayerStore((s) => s.queueDirty)
  const volume               = usePlayerStore((s) => s.volume)
  const quality              = usePlayerStore((s) => s.quality)
  const currentTrackIndex    = usePlayerStore((s) => s.currentTrackIndex)
  const currentTime          = usePlayerStore((s) => s.currentTime)
  const duration             = usePlayerStore((s) => s.duration)
  const ejectCassette        = usePlayerStore((s) => s.ejectCassette)
  const setPlaybackState     = usePlayerStore((s) => s.setPlaybackState)
  const setVolume            = usePlayerStore((s) => s.setVolume)
  const setQuality           = usePlayerStore((s) => s.setQuality)
  const setCurrentTrackIndex = usePlayerStore((s) => s.setCurrentTrackIndex)
  const setCurrentTime       = usePlayerStore((s) => s.setCurrentTime)
  const setDuration          = usePlayerStore((s) => s.setDuration)
  const side                 = usePlayerStore((s) => s.side)
  const sideEnded            = usePlayerStore((s) => s.sideEnded)
  const flipping             = usePlayerStore((s) => s.flipping)
  const restartQueue         = usePlayerStore((s) => s.restartQueue)
  const sideEnd              = usePlayerStore(sideEndOf)

  const isPlaying = playbackState === 'playing'

  useMotorSFX(isPlaying || playbackState === 'loading')
  useTapeHiss(isPlaying || playbackState === 'loading', quality, volume)
  useAudioFilter(quality, isPlaying)
  const rewindSFX = useRewindSFX()
  const { playReg, playEject } = useButtonSFX()
  const { playDoorOpen, playTapeInsert } = useDoorSFX()

  const queuedTracksRef = useRef(queuedTracks)
  queuedTracksRef.current = queuedTracks
  const currentCassetteRef = useRef(currentCassette)
  currentCassetteRef.current = currentCassette
  const currentTrackIndexRef = useRef(currentTrackIndex)
  currentTrackIndexRef.current = currentTrackIndex
  // A start (setQueue + play) is in flight. Until the player reports loading
  // the store still says stopped, so a second PLAY / Space in that gap would
  // issue a second setQueue on top of the first — one of MusicKit's
  // state-machine traps (see CLAUDE.md).
  const startingRef = useRef(false)

  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null)

  // Sync MusicKit events
  useEffect(() => {
    if (!isInserted) return
    let music: MusicKit.MusicKitInstance
    try { music = getMusicKitInstance() } catch { return }

    const onStateChange = () => {
      const state = music.playbackState
      const states = playbackStates()
      // A side that has ended stays stopped, whatever the player does late (a
      // song past the side's end still starting after endSide's stop, a stray
      // play): show stopped, never latch PLAY, and stop it again. PREV and the
      // flip clear sideEnded before they start anything.
      if (usePlayerStore.getState().sideEnded) {
        setPlaybackState('stopped')
        setPendingPlay(false)
        if (state !== states.stopped && state !== states.completed) {
          setTimeout(() => {
            if (usePlayerStore.getState().sideEnded) { try { music.stop() } catch {/* */} }
          }, 0)
        }
        return
      }
      if (state === states.playing) { setPlaybackState('playing'); setPendingPlay(false) }
      else if (state === states.paused) { setPlaybackState('paused') }
      else if (state === states.stopped) {
        setPlaybackState('stopped')
        // Try-it mode: the preview player stops itself when the browser refuses
        // to start audio — don't leave Play latched over silence.
        if (isPreviewMode()) setPendingPlay(false)
      }
      else if (state === states.loading || state === states.waiting) { setPlaybackState('loading'); setPendingPlay(true) }
      else if (state === states.completed) {
        setPlaybackState('stopped')
        // The window ended. Windows stop at the side's last song, so with no
        // next song on this side the side is over (clunk, flip prompt).
        const s = usePlayerStore.getState()
        const nextIdx = currentTrackIndexRef.current + 1
        const end = sideEndOf(s)
        if (nextIdx <= end) playQueueFrom(deckQueue(s), nextIdx, end).catch(() => {})
        else endSideRef.current({ stopMusic: false })
      }
    }

    const onNowPlayingChange = () => {
      // Ended: a late song change is stale — it must not move NOW / NEXT or
      // mark an unheard song as heard (the state handler stops the player).
      if (usePlayerStore.getState().sideEnded) return
      const nowId = music.nowPlayingItem?.id
      const q = queuedTracksRef.current.length > 0 ? queuedTracksRef.current : (currentCassetteRef.current?.tracks ?? [])

      // Boundary re-sync: the queue was re-sorted mid-playback, so MusicKit
      // just auto-advanced along its STALE window. Unless the rest of that
      // window (from the track that just started) plays in exactly the order
      // our queue intends, re-issue it from the fresh queue — the least
      // disruptive point to correct, vs. interrupting mid-track. Comparing the
      // whole window, not just the track that started: when the re-sort left
      // the next track unchanged, the window's later tracks were still stale.
      // playQueueFrom clears the flag, so manual next/prev/play (which already
      // re-issue the window) never trip this path.
      const store = usePlayerStore.getState()
      if (store.queueDirty) {
        store.setQueueDirty(false)
        const intendedIdx = currentTrackIndexRef.current + 1
        const end = sideEndOf(store)
        // The stale window ran past the side's (re-sorted) end: the side is
        // over — re-issuing an empty window would leave the stale song playing.
        if (nowId && intendedIdx > end) { endSideRef.current({ stopMusic: true }); return }
        const intended = q[intendedIdx]
        if (intended && nowId) {
          const items = music.queue.items
          const at = items.findIndex((it) => it.id === nowId)
          const actual = at >= 0 ? items.slice(at).map((it) => it.id) : []
          if (!windowInSync(actual, queueWindowIds(q, intendedIdx, end))) {
            setCurrentTrackIndex(intendedIdx)
            setCurrentTime(0)
            playQueueFrom(q, intendedIdx, end).catch(() => {})
            return // the re-issued window's first track is marked played when it starts
          }
        }
      }

      if (nowId) store.markPlayed(nowId)
      const idx = nowId ? q.findIndex((t) => t.id === nowId) : -1
      // Not found (e.g. the playing track was filtered out of a rebuilt queue
      // mid-play): keep the previous index rather than jumping the LCD to 0.
      if (idx >= 0) setCurrentTrackIndex(idx)
      setDuration(music.currentPlaybackDuration)
      setCurrentTime(0)
    }

    music.addEventListener('playbackStateDidChange', onStateChange)
    music.addEventListener('nowPlayingItemDidChange', onNowPlayingChange)
    return () => {
      music.removeEventListener('playbackStateDidChange', onStateChange)
      music.removeEventListener('nowPlayingItemDidChange', onNowPlayingChange)
    }
  }, [isInserted, setPlaybackState, setCurrentTrackIndex, setDuration, setCurrentTime])

  // Poll playback time
  useEffect(() => {
    if (!isPlaying) { if (tickRef.current) clearInterval(tickRef.current); return }
    tickRef.current = setInterval(() => {
      try {
        const music = getMusicKitInstance()
        setCurrentTime(music.currentPlaybackTime)
        setDuration(music.currentPlaybackDuration)
      } catch {/* ignore */}
    }, 500)
    return () => { if (tickRef.current) clearInterval(tickRef.current) }
  }, [isPlaying, setCurrentTime, setDuration])

  // Sync volume
  useEffect(() => {
    try { getMusicKitInstance().volume = volume } catch {/* not yet configured */}
  }, [volume])

  async function handlePlay() {
    primePlayback() // synchronous, inside the click: try-it mode unlocks its audio here
    if (isFlipping()) return
    // PLAY at the end of a side flips the tape (door, turn, door, next side).
    if (usePlayerStore.getState().sideEnded) { flipTape(); return }
    try {
      const music = getMusicKitInstance()
      if (playbackState === 'playing') { music.stop(); return }
      if (playbackState === 'paused') { await music.play(); return }
      // Fresh start from stopped: sync MusicKit to our (possibly subgenre-filtered)
      // queue and play from the current track. playQueueFrom does setQueue+play
      // (no stop() — which would confuse MusicKit and silently fail).
      if (startingRef.current) return
      startingRef.current = true
      setPendingPlay(true)
      const q = queuedTracksRef.current.length > 0
        ? queuedTracksRef.current
        : (currentCassetteRef.current?.tracks ?? [])
      try {
        const started = await playQueueFrom(q, currentTrackIndexRef.current, sideEndOf(usePlayerStore.getState()))
        // Nothing to play (empty/stale window) — don't leave the button latched.
        if (!started) setPendingPlay(false)
      } finally { startingRef.current = false }
    } catch (e) { setPendingPlay(false); console.error(e) }
  }

  function handlePause() {
    primePlayback()
    if (isFlipping()) return
    try {
      const music = getMusicKitInstance()
      if (playbackState === 'paused') music.play()
      else music.pause()
    } catch {/* */}
  }
  function handleStop() {
    if (isFlipping()) return
    setPendingPlay(false); try { getMusicKitInstance().stop(); setCurrentTime(0) } catch {/* */}
  }

  function handleNextTrack() {
    primePlayback()
    const s = usePlayerStore.getState()
    if (s.sideEnded || s.flipping) return
    const q = queuedTracksRef.current.length > 0 ? queuedTracksRef.current : (currentCassetteRef.current?.tracks ?? [])
    const nextIdx = currentTrackIndexRef.current + 1
    const end = sideEndOf(s)
    // NEXT on the side's last song winds to the end of the side.
    if (nextIdx > end) { endSide({ stopMusic: true }); return }
    playQueueFrom(q, nextIdx, end).catch(() => {})
  }

  function handlePrevTrack() {
    primePlayback()
    const s = usePlayerStore.getState()
    const q = queuedTracksRef.current.length > 0 ? queuedTracksRef.current : (currentCassetteRef.current?.tracks ?? [])
    const cur = currentTrackIndexRef.current
    if (s.flipping) return
    if (s.sideEnded) {
      // At the side's end PREV replays its last song (the queue is untouched,
      // also while a restart is pending — that's dropped and re-decided).
      s.setSide({ sideEnded: false, restartBase: null, restartQueue: null })
      s.setTapeEnded(false)
      playQueueFrom(q, cur, sideEndOf(usePlayerStore.getState())).catch(() => {})
      return
    }
    const prevIdx = cur - 1
    // Never back onto the previous side: its first song just restarts.
    if (prevIdx >= s.sideStart) playQueueFrom(q, prevIdx, sideEndOf(s)).catch(() => {})
    else { try { getMusicKitInstance().seekToTime(0) } catch {/* */} }
  }

  // The deck's keys while a tape is in (before that the carousel owns ← →
  // and Enter): each presses its button — the same handler, its press and its
  // click. Rules (focused controls, browser shortcuts, covered deck) are in
  // lib/deckKeys.ts. All of them are ignored, silently, while the tape flips.
  const pressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (pressTimerRef.current) clearTimeout(pressTimerRef.current) }, [])
  function flashPress(btn: string) {
    setPressedBtn(btn)
    if (pressTimerRef.current) clearTimeout(pressTimerRef.current)
    pressTimerRef.current = setTimeout(() => setPressedBtn((b) => (b === btn ? null : b)), 150)
  }
  useDeckKeys({
    left: () => { if (isFlipping()) return; playReg(); handlePrevTrack() },
    right: () => { if (isFlipping()) return; playReg(); handleNextTrack() },
    // Space: PLAY from stopped or a side's end (start, or flip); PAUSE while
    // playing or paused (pause / resume). Nothing while a song loads.
    space: () => {
      const s = usePlayerStore.getState()
      if (s.flipping) return
      if (s.sideEnded || s.playbackState === 'stopped') { flashPress('play'); playReg(); void handlePlay() }
      else if (s.playbackState === 'playing' || s.playbackState === 'paused') { flashPress('pause'); playReg(); handlePause() }
    },
    eject: () => { if (isFlipping()) return; flashPress('eject'); playEject(); void handleEject() },
    stop: () => {
      if (isFlipping() || usePlayerStore.getState().playbackState === 'stopped') return
      flashPress('stop'); playReg(); handleStop()
    },
    ffStart: () => {
      if (isFlipping() || usePlayerStore.getState().playbackState !== 'playing') return
      setPressedBtn('ff'); playReg(); startFF()
    },
    ffEnd: () => { setPressedBtn((b) => (b === 'ff' ? null : b)); stopFF() },
    rewindStart: () => {
      if (isFlipping() || usePlayerStore.getState().playbackState !== 'playing') return
      setPressedBtn('rewind'); playReg(); startFB()
    },
    rewindEnd: () => { setPressedBtn((b) => (b === 'rewind' ? null : b)); stopFB() },
  }, isInserted)

  // Media Session API — maps Mac keyboard play/pause (and next/prev) to transport controls
  useEffect(() => {
    if (!('mediaSession' in navigator) || !isInserted) return
    // A media-key play at a side's end flips the tape, like PLAY.
    // Media keys are ignored (and silent) while the tape flips.
    const key = (fn: () => void) => () => { if (isFlipping()) return; playReg(); fn() }
    navigator.mediaSession.setActionHandler('play', key(() => { if (usePlayerStore.getState().sideEnded) handlePlay(); else handlePause() }))
    navigator.mediaSession.setActionHandler('pause', key(handlePause))
    navigator.mediaSession.setActionHandler('stop', key(handleStop))
    navigator.mediaSession.setActionHandler('nexttrack', key(handleNextTrack))
    navigator.mediaSession.setActionHandler('previoustrack', key(handlePrevTrack))
    return () => {
      navigator.mediaSession.setActionHandler('play', null)
      navigator.mediaSession.setActionHandler('pause', null)
      navigator.mediaSession.setActionHandler('stop', null)
      navigator.mediaSession.setActionHandler('nexttrack', null)
      navigator.mediaSession.setActionHandler('previoustrack', null)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isInserted, playbackState])

  const fbPressRef = useRef<{ startedAt: number; positionAt: number } | null>(null)
  const fbRafRef = useRef<number | null>(null)
  function getAudioEl() { return getPlaybackElement() }
  // Only a held FF resets the rate on release: the pointer merely leaving the
  // button must not snap a MID/LO wobble to 1 for a frame (an audible blip).
  const ffHeldRef = useRef(false)
  function startFF() { if (isFlipping()) return; ffHeldRef.current = true; setReelModifier(1); const el = getAudioEl(); if (el) el.playbackRate = 8 }
  function stopFF() {
    if (!ffHeldRef.current) return
    ffHeldRef.current = false
    setReelModifier(0); const el = getAudioEl(); if (el) el.playbackRate = 1
  }
  function startFB() {
    if (isFlipping()) return
    setReelModifier(-1)
    const el = getAudioEl(); if (el) el.muted = true
    fbPressRef.current = { startedAt: Date.now(), positionAt: getMusicKitInstance().currentPlaybackTime }
    rewindSFX.play()
    // Drive the progress bar backward in real time
    function tick() {
      if (!fbPressRef.current) return
      const heldSeconds = (Date.now() - fbPressRef.current.startedAt) / 1000
      const simulated = Math.max(0, fbPressRef.current.positionAt - heldSeconds * 8)
      setCurrentTime(simulated)
      fbRafRef.current = requestAnimationFrame(tick)
    }
    fbRafRef.current = requestAnimationFrame(tick)
  }
  function stopFB() {
    if (fbRafRef.current !== null) { cancelAnimationFrame(fbRafRef.current); fbRafRef.current = null }
    if (!fbPressRef.current) return
    const heldSeconds = (Date.now() - fbPressRef.current.startedAt) / 1000
    const target = Math.max(0, fbPressRef.current.positionAt - heldSeconds * 8)
    fbPressRef.current = null
    setReelModifier(0)
    rewindSFX.stop(() => {
      try { getMusicKitInstance().seekToTime(target) } catch {/* */}
      const el = getAudioEl(); if (el) el.muted = false
    })
  }
  // Hard-cancel any in-flight rewind WITHOUT the usual seek: kill the rAF,
  // silence the SFX loop, and unmute — otherwise the unmute (which lives in
  // stopFB's guarded SFX callback) never runs and audio stays muted. The reels
  // go back to normal too (the later mouseup finds no rewind to release).
  function cancelRewind() {
    if (fbRafRef.current !== null) { cancelAnimationFrame(fbRafRef.current); fbRafRef.current = null }
    if (fbPressRef.current) setReelModifier(0)
    fbPressRef.current = null
    rewindSFX.cancel()
    const el = getAudioEl(); if (el) el.muted = false
  }

  async function handleEject() {
    if (isFlipping()) return
    setPendingPlay(false)
    cancelRewind()
    stopFF()
    try { getMusicKitInstance().stop() } catch {/* */}
    ejectCassette()
  }

  /**
   * The side played to its end (its last song finished, NEXT on it, or a stale
   * window ran past it): release F.F / REWIND, stop, freeze the position at
   * the side's end and clunk. PLAY then flips the tape.
   */
  function endSide({ stopMusic }: { stopMusic: boolean }) {
    const s = usePlayerStore.getState()
    if (s.sideEnded || s.flipping) return
    stopFF()
    cancelRewind()
    // Stopped on the next tick: called from nowPlayingItemDidChange, a stop()
    // made inside the event is undone by the player's own start that follows it.
    if (stopMusic) {
      setTimeout(() => {
        if (!usePlayerStore.getState().sideEnded) return // already on the next side
        try { getMusicKitInstance().stop() } catch {/* */}
        setPendingPlay(false)
      }, 0)
    }
    setPendingPlay(false)
    const q = deckQueue(s)
    const end = sideEndOf(s)
    // The mixtape ran out (no song after this side), or the demo tape's side
    // B is over: the flip starts the tape again as a fresh shuffle. Shuffled
    // now, so NEXT can already show its first song (PlaylistController orders
    // it by the current subgenres + targets into restartQueue).
    const runOut = end + 1 >= q.length
    const demoOver = isPreviewMode() && s.side === 'B'
    s.setSide({
      sideEnded: true,
      endedPosMs: sidePositionMs(q, s.sideStart, end, Infinity),
      ...(runOut || demoOver ? { restartBase: shuffleTracks(s.currentCassette?.tracks ?? q), restartQueue: null } : {}),
    })
    if (runOut || demoOver) usePlayerStore.getState().orderRestart?.()
    // Try-it mode: the demo is over — App shows the sign-up card (signed out).
    if (demoOver) s.setTapeEnded(true)
    // AUTO-REV flips straight away (no clunk) — except into a signed-out
    // visitor's sign-up card, which waits for them.
    if (s.autoReverse && !(demoOver && !useMusicStore.getState().isAuthenticated)) flipTape()
    else playEject()
  }

  function isFlipping() { return usePlayerStore.getState().flipping }

  // The side the LCD reports as ended while the tape turns over (the store's
  // `side` switches halfway through the flip).
  const [flipFrom, setFlipFrom] = useState<Side | null>(null)
  const flipTimersRef = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(() => () => { flipTimersRef.current.forEach(clearTimeout); flipTimersRef.current = [] }, [])

  /**
   * Turn the tape over at a side's end: the door opens (door sound), the tape
   * turns (the side switches, counter and packs to the start), the door closes
   * (insert sound), the next side starts — FLIP's timings, ~1.2 s. In a hidden
   * tab (no animation frames) it happens at once, silently.
   */
  function flipTape() {
    const s = usePlayerStore.getState()
    if (!s.sideEnded || s.flipping) return
    const next = otherSide(s.side)
    const turn = { side: next, endedPosMs: 0, counterMarkMs: 0 }
    if (document.hidden) {
      s.setSide(turn)
      void beginNextSide()
      return
    }
    setFlipFrom(s.side)
    s.setSide({ flipping: true })
    playDoorOpen()
    animate(doorAngle, -45, { duration: FLIP.doorS, ease: [0, 0, 0.58, 1] })
    const at = (ms: number, fn: () => void) => { flipTimersRef.current.push(setTimeout(fn, ms)) }
    at(FLIP.turnAtMs, () => usePlayerStore.getState().setSide(turn))
    at(FLIP.closeAtMs, () => {
      playTapeInsert()
      animate(doorAngle, 0, { duration: FLIP.doorS, ease: [0, 0, 0.3, 1] })
    })
    at(FLIP.startAtMs, () => { flipTimersRef.current = []; void beginNextSide() })
  }

  /** Start the side the tape was just turned to, from its first song. */
  async function beginNextSide() {
    if (usePlayerStore.getState().restartBase && !usePlayerStore.getState().restartQueue) usePlayerStore.getState().orderRestart?.()
    const s = usePlayerStore.getState()
    let start = s.currentTrackIndex + 1
    if (s.restartBase) {
      s.restartMixtape(s.restartBase, s.restartQueue ?? s.restartBase)
      start = 0
    } else if (start >= deckQueue(s).length) {
      // Safety net (endSide normally decided this): start the tape again.
      const base = shuffleTracks(s.currentCassette?.tracks ?? deckQueue(s))
      s.restartMixtape(base, base)
      start = 0
    }
    const fresh = usePlayerStore.getState()
    const q = deckQueue(fresh)
    fresh.setSide({ sideStart: start, sideEnded: false, flipping: false, restartBase: null, restartQueue: null })
    fresh.setTapeEnded(false)
    setFlipFrom(null)
    setCurrentTrackIndex(start)
    setCurrentTime(0)
    setPendingPlay(true)
    startingRef.current = true
    try {
      const started = await playQueueFrom(q, start, sideEndIndex(q, start, fresh.sideMs))
      if (!started) setPendingPlay(false)
    } catch (e) { setPendingPlay(false); console.error(e) }
    finally { startingRef.current = false }
  }
  // The MusicKit event handlers are registered once per insert: they reach
  // the current endSide through this ref.
  const endSideRef = useRef(endSide)
  useEffect(() => { endSideRef.current = endSide })

  const insertSourceRect = usePlayerStore((s) => s.insertSourceRect)
  const tapes3d = useTapes3d((s) => s.enabled)
  const bayShown = useTapes3d((s) => s.bayVisible)
  // 3D bay shows the inserted tape, or (hidden, pre-warming) the selected one.
  const selectedCassette = useMusicStore((s) => s.cassettes[s.selectedCassetteIndex])
  const bayCassette = currentCassette ?? selectedCassette
  const bayRef = useRef<HTMLDivElement>(null)
  const bayX = useMotionValue(0)
  const bayY = useMotionValue(0)
  const bayScale = useMotionValue(1)
  const bayRotateX = useMotionValue(0)

  // FLIP: when the bay cassette mounts, set x/y/scale to the carousel position then
  // animate to 0/0/1. Using Framer Motion motion values avoids the GPU compositing
  // conflict that occurs when a CSS transition is active on a parent that also
  // has children with CSS animations (the ct-reel spin animation).
  useLayoutEffect(() => {
    if (!bayRef.current || !insertSourceRect || !isInserted) return
    const el = bayRef.current
    // Reset motion values so getBoundingClientRect reflects natural position
    bayX.set(0)
    bayY.set(0)
    bayScale.set(1)
    const targetRect = el.getBoundingClientRect()
    const sourceCX = insertSourceRect.left + insertSourceRect.width / 2
    const sourceCY = insertSourceRect.top + insertSourceRect.height / 2
    const targetCX = targetRect.left + targetRect.width / 2
    const targetCY = targetRect.top + targetRect.height / 2
    bayX.set(sourceCX - targetCX)
    bayY.set(sourceCY - targetCY - 5)
    bayScale.set(1.12)
    bayRotateX.set(15)
    animate(bayX, 0, { duration: 0.3, ease: [0, 0, 0.58, 1] })
    animate(bayY, 0, { duration: 0.3, ease: [0, 0, 0.58, 1] })
    animate(bayScale, 1, { duration: 0.3, ease: [0, 0, 0.58, 1] })
    animate(bayRotateX, 0, { duration: 0.3, ease: [0, 0, 0.58, 1] })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentCassette?.id, isInserted])

  const displayQueue = queuedTracks.length > 0 ? queuedTracks : (currentCassette?.tracks ?? [])
  usePreviewAnalysis(displayQueue)
  const currentTrack = displayQueue[currentTrackIndex]

  // VU meter: try-it mode reads the real audio; signed in, the playing track's
  // tempo + Energy (within this tape) drive the model in lib/vuModel.ts.
  const currentFeatures = usePlayerStore((s) => (currentTrack ? s.featuresMap.get(currentTrack.id) : undefined))
  const vuMusic = useMemo<VuMusic>(() => {
    if (!currentFeatures || currentFeatures.unanalyzable || !currentCassette) return VU_DEFAULT
    const norm = getTapeNormalizer(usePlayerStore.getState().featuresMap, currentCassette.tracks)
    return { bpm: isFreeTempo(currentFeatures) ? null : currentFeatures.bpm, energy: norm.normalize(currentFeatures).energy }
  }, [currentFeatures, currentCassette])
  const bars = useVUMeter(isPlaying, isPreviewMode() && !DEV_VU_MODEL ? previewAnalyser : undefined, vuMusic)
  // At a side's end NEXT shows the next side's first song (after the mixtape
  // ran out: the fresh shuffle's first).
  let nextTrack = (sideEnded ? restartQueue?.[0] : undefined) ?? displayQueue[currentTrackIndex + 1]
  // While MusicKit drives playback its internal 20-track window may hold a
  // pre-re-sort order — show ITS actual next item so the NEXT line never lies.
  // Exception: queueDirty means a mid-play re-sort is pending and the next
  // track boundary will re-issue the window from OUR queue, so the sorted
  // queue's next (the fallback above) is what will actually play. With no
  // internal next (window end) the fallback is likewise what plays next.
  if (!sideEnded && playbackState !== 'stopped' && !queueDirty) {
    try {
      const mq = getMusicKitInstance().queue
      const item = mq.items[mq.position + 1]
      if (item) {
        nextTrack = displayQueue.find((t) => t.id === item.id) ?? {
          id: item.id,
          name: item.attributes.name,
          artistName: item.attributes.artistName,
          albumName: item.attributes.albumName,
          durationInMillis: item.attributes.durationInMillis,
          genreNames: item.attributes.genreNames ?? [],
        }
      }
    } catch {/* MusicKit not configured yet */}
  }

  const progress = duration > 0 ? currentTime / duration : 0

  // VU meter: average bar value → dB gauge position
  // dB frame: y=45, h=303. Gauge is 4px tall. At silence: bottom of frame. At peak: top.
  const avgVU = useMemo(() => bars.reduce((a, b) => a + b, 0) / (bars.length || 1), [bars])
  // The bars are real levels in both modes (spectrum or music model): show
  // them as is. The old sqrt(avg·4) boost pinned the gauge at the top.
  const scaledVU = Math.min(1, avgVU) * volume
  const gaugeY = isPlaying ? (1 - scaledVU) * 230 : 286

  // Volume knob: track y=53, h=303, knob h=44. Top=max vol, bottom=min vol.
  const volKnobY = 53 + (1 - volume) * 280

  // Tape type knob snap positions
  const snapPositions: Record<AudioQuality, number> = { lo: 692, mid: 730, hi: 772 }
  const qualityLabels: AudioQuality[] = ['lo', 'mid', 'hi']

  const [pressedBtn, setPressedBtn] = useState<string | null>(null)
  const [pendingPlay, setPendingPlay] = useState(false)
  const [knobDragX, setKnobDragX] = useState<number | null>(null)
  // -1 = rewind held, 0 = normal, 1 = FF held
  const [reelModifier, setReelModifier] = useState<-1 | 0 | 1>(0)
  // Wow & flutter on MID/LO; FF / rewind own the rate while held.
  useTapeWobble(isPlaying, quality, reelModifier !== 0)

  const baseActive = isPlaying || pendingPlay || playbackState === 'loading'
  const reelSpeed = baseActive ? (reelModifier === 1 ? 3 : reelModifier === -1 ? -3 : 1) : 0

  // Shared rotation for both np-reels — same direction, same speed, perfectly in sync.
  // Imperative loop: stops instantly at the current angle (no snap-back).
  const reelRotate = useMotionValue(0)

  // Protection door: open when no tape, closes once tape is seated
  const doorAngle = useMotionValue(-45) // starts open
  const doorShadowOpacity = useTransform(doorAngle, [-45, 0], [1, 0])
  const doorShadowScaleY = useTransform(doorAngle, [-45, 0], [1, 1.6])
  const doorShadowSkewX = useTransform(doorAngle, [-45, 0], [20, -5])
  const doorScaleY = useTransform(doorAngle, [-45, 0], [0.65, 1])
  const doorOverlayOpacity = useTransform(doorAngle, [-45, 0], [0.45, 0])
  const hingesBrightness = useTransform(doorAngle, [-45, 0], ['brightness(0.5)', 'brightness(1)'])
  const doorEdgeX = useTransform(doorAngle, [-45, 0], [0, 68])
  const doorEdgeY = useTransform(doorAngle, [-45, 0], [0, -111])
  const doorEdgeWidth = useTransform(doorAngle, [-45, 0], ['133%', '100%'])
  const doorEdgeOpacity = useTransform(doorAngle, [-45, 0], [1, 0])
  useEffect(() => {
    if (!isInserted || !currentCassette) {
      // Eject or no tape: open the door
      playDoorOpen()
      animate(doorAngle, -45, { duration: 0.35, ease: [0, 0, 0.58, 1] })
      return
    }
    // Close as soon as FLIP ends (0.3s) and play insert+close SFX
    const t = setTimeout(() => {
      playTapeInsert()
      animate(doorAngle, 0, { duration: 0.35, ease: [0, 0, 0.3, 1] })
    }, 300)
    return () => clearTimeout(t)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentCassette?.id, isInserted])

  useEffect(() => {
    if (reelSpeed === 0) return
    const direction = reelSpeed > 0 ? 1 : -1
    const duration = 4 / Math.abs(reelSpeed)
    let controls: ReturnType<typeof animate> | null = null
    function tick() {
      controls = animate(reelRotate, reelRotate.get() + 360 * direction, {
        duration,
        ease: 'linear',
        onComplete: tick,
      })
    }
    tick()
    return () => { controls?.stop() }
  }, [reelSpeed, reelRotate])
  const knobDragRef = useRef<{ startX: number; startKnobX: number } | null>(null)

  function onKnobMouseDown(e: React.MouseEvent) {
    e.preventDefault()
    knobDragRef.current = { startX: e.clientX, startKnobX: snapPositions[quality] }
    const onMove = (ev: MouseEvent) => {
      if (!knobDragRef.current) return
      const delta = ev.clientX - knobDragRef.current.startX
      setKnobDragX(Math.min(772, Math.max(692, knobDragRef.current.startKnobX + delta)))
    }
    const onUp = (ev: MouseEvent) => {
      if (!knobDragRef.current) return
      const rawX = knobDragRef.current.startKnobX + (ev.clientX - knobDragRef.current.startX)
      const snapped = ([692, 730, 772] as const).reduce((a, b) =>
        Math.abs(b - rawX) < Math.abs(a - rawX) ? b : a
      )
      const qualityMap: Record<number, AudioQuality> = { 692: 'lo', 730: 'mid', 772: 'hi' }
      setQuality(qualityMap[snapped])
      setKnobDragX(null)
      knobDragRef.current = null
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const tapeKnobX = knobDragX ?? snapPositions[quality]

  return (
    <div className="np-player">

      {/* ── Outer body shadow ────────────────────────────── */}
      <img src={A.imgVector9} alt="" className="np-body-shadow" />

      {/* ── Background body panels (rotate-180 as in Figma) ─ */}
      <img src={A.imgBackPanel} alt="" className="np-back-panel np-back-panel--1" />
      <img src={A.imgBackPanel1} alt="" className="np-back-panel np-back-panel--2" />

      {/* Horizontal divider lines */}
      <img src={A.imgLines} alt="" className="np-divider np-divider--top" />
      <img src={A.imgLines} alt="" className="np-divider np-divider--bottom" />

      {/* Three cream panels */}
      <div className="np-panel np-panel--left" />
      <div className="np-panel np-panel--center" />
      <div className="np-panel np-panel--right" />

      {/* Center divider line */}
      <img src={A.imgLines1} alt="" className="np-divider-center" />

      {/* Button area drop shadow */}
      <div className="np-btn-shadow" />

      {/* Button guard elevations (left/right of button area) */}
      <img src={A.imgButtonsGuardElevLeft} alt="" className="np-btn-guard-elev np-btn-guard-elev--right" />
      <img src={A.imgButtonsGuardElevLeft1} alt="" className="np-btn-guard-elev np-btn-guard-elev--left" />

      {/* ── LOGO (bottom-left) ──────────────────────────── */}
      <img src={logoUrl} alt="Kassette" className="np-logo" />

      {/* ── TAPE COUNTER (bottom-right, mirrors the logo) ── */}
      <TapeCounter onPress={playReg} />

      {/* ── LEFT PANEL: dB Meter + Volume ───────────────── */}
      {/* dB meter */}
      <span className="np-label np-db-label">dB</span>
      <div className="np-db-frame">
        <img src={A.imgLine1} alt="" className="np-db-axis" />
        {/* Tick marks and labels at fixed y offsets within the frame */}
        {DB_TICKS.map(({ label, y }) => (
          <span key={label} className="np-db-num" style={{ top: `${y}px` }}>{label}</span>
        ))}
        {DB_TICKS.map(({ label, y }) => (
          <img key={`t-${label}`} src={A.imgLine2} alt="" className="np-db-tick" style={{ top: `${y}px` }} />
        ))}
        {/* Animated gauge needle */}
        <div className="np-db-gauge" style={{ top: `${gaugeY}px` }} />
        {/* Glass overlay */}
        <div className="np-db-glass" />
      </div>

      {/* Volume slider */}
      <span className="np-label np-vol-label">VOL</span>
      <div className="np-vol-track">
        <img src={A.imgVolTrackBg} alt="" className="np-vol-track-bg" />
        <div className="np-vol-track-groove" />
        <img src={A.imgVolumeTicks} alt="" className="np-vol-ticks-img" />
      </div>
      {/* Full-track invisible range input */}
      <input
        type="range" min={0} max={1} step={0.01} value={volume}
        className="np-vol-input"
        onChange={(e) => setVolume(Number(e.target.value))}
      />
      {/* Knob image follows value */}
      <div className="np-vol-knob-wrap" style={{ top: `${volKnobY}px` }}>
        <img src={A.imgVolumeSliderNob} alt="" className="np-vol-knob-img" />
      </div>

      {/* ── CENTER: Tape Bay ─────────────────────────────── */}
      <div className="np-tape-bay">
        <div className="np-tape-bay-inner" style={{
          background: 'linear-gradient(150.65deg, rgb(49,40,40) 20%, rgb(9,5,5) 75%)',
          boxShadow: 'inset 0px 8px 1px 0px black',
        }} />

        <img src={A.imgBackTape} alt="" className="np-back-tape" />

        {/* In-bay cassette. 3D: FlightTape3D flies the tape in from the carousel
            (under the door, like the 2D FLIP) and hands off to BayTape3D. 2D:
            FLIP from the carousel position via Framer Motion values. */}
        {tapes3d && bayCassette && (
          // Mounted (hidden) before insert so its canvas is warm — see BayTape3D.
          <div className="np-cassette-in-bay np-cassette-in-bay--3d" style={{ visibility: isInserted ? 'visible' : 'hidden' }}>
            <BayBoundary fallback={
              <div className="cassette-body cassette-body--new">
                <CassetteTapeBody cassette={bayCassette} reelSpeed={reelSpeed} side={side} />
              </div>
            }>
              <Suspense fallback={null}>
                <BayTape3D cassette={bayCassette} reelSpeed={reelSpeed} active={isInserted} />
              </Suspense>
            </BayBoundary>
            {/* Warm while the carousel is up; gone once the bay has taken over. */}
            {!(isInserted && bayShown) && (
              <BayBoundary fallback={null}>
                <Suspense fallback={null}>
                  <FlightTape3D cassette={bayCassette} />
                </Suspense>
              </BayBoundary>
            )}
          </div>
        )}
        {!tapes3d && isInserted && currentCassette && (
          <motion.div ref={bayRef} className="np-cassette-in-bay" style={{ x: bayX, y: bayY, scale: bayScale, rotateX: bayRotateX, transformPerspective: 800 }}>
            <div className="cassette-body cassette-body--new">
              <CassetteTapeBody cassette={currentCassette} reelSpeed={reelSpeed} side={side} />
            </div>
          </motion.div>
        )}

        {/* Left reel */}
        <motion.div className="np-reel np-reel--left" style={{ rotate: reelRotate }}>
          <div className="np-reel-frame">
            <img src={A.imgReelLeft} alt="" className="np-reel-img" />
          </div>
        </motion.div>
        {/* Right reel */}
        <motion.div className="np-reel np-reel--right" style={{ rotate: reelRotate }}>
          <div className="np-reel-frame">
            <img src={A.imgReelRight} alt="" className="np-reel-img" />
          </div>
        </motion.div>

        {/* Door shadow — cast on the panel below the bay when door is open */}
        <motion.div
          className="np-bay-door-shadow"
          style={{ opacity: doorShadowOpacity, scaleY: doorShadowScaleY, skewX: doorShadowSkewX }}
        />

        {/* Protection door — 3D flap hinged at bottom edge */}
        <div className="np-bay-door-wrap">
          {/* Door thickness edge — thin strip visible at top when door is open */}
          <motion.div
            className="np-bay-door-edge"
            style={{ x: doorEdgeX, y: doorEdgeY, width: doorEdgeWidth, opacity: doorEdgeOpacity }}
          />
          <motion.div className="np-bay-door" style={{ rotateX: doorAngle, scaleY: doorScaleY }}>
            <img src={A.imgDoor} alt="" className="np-bay-door-img" />
            <motion.div className="np-bay-door-overlay" style={{ opacity: doorOverlayOpacity }} />
          </motion.div>
        </div>

        {/* Hinges — darken in sync with door open angle */}
        <motion.img src={A.imgDoorHinges} alt="" className="np-bay-hinges" style={{ filter: hingesBrightness }} />

      </div>

      {/* ── Screen ───────────────────────────────────────── */}
      <TrackDisplay
        currentTrack={currentTrack}
        nextTrack={nextTrack}
        currentTime={currentTime}
        duration={duration}
        progress={progress}
        nextLabel={sideEnded || currentTrackIndex >= sideEnd ? `NEXT · SIDE ${otherSide(flipFrom ?? side)}` : 'NEXT'}
        endedSide={sideEnded ? (flipFrom ?? side) : null}
        endPrompt={!flipping}
      />

      {/* ── Button Guard Text Labels ─────────────────────── */}
      <div className="np-btn-labels">
        <span style={{ left: '222px' }}>REWIND</span>
        <span style={{ left: '295px' }}>STOP</span>
        <span style={{ left: '356px' }}>PAUSE</span>
        <span style={{ left: '425px' }}>PLAY</span>
        <span style={{ left: '494px' }}>F.F</span>
        <span style={{ left: '559px' }}>EJECT</span>
      </div>

      {/* Button guard overlay */}
      <img src={A.imgButtonGuard} alt="" className="np-btn-guard" />

      {/* ── Buttons ──────────────────────────────────────── */}
      {/* Order: REWIND | STOP | PAUSE | PLAY | F.F | EJECT            */}
      {/* Figma names are swapped: imgNextButton=REWIND, imgPrevButton=FF */}
      <div className="np-buttons">
        {/* REWIND (hold) */}
        <button
          className="np-btn"
          disabled={!isInserted || !isPlaying}
          title="REWIND · hold R" aria-keyshortcuts="R"
          onMouseDown={() => { playReg(); setPressedBtn('rewind'); startFB() }}
          onMouseUp={() => { setPressedBtn(null); stopFB() }}
          onMouseLeave={() => { setPressedBtn(null); stopFB() }}
          onTouchStart={() => { setPressedBtn('rewind'); startFB() }}
          onTouchEnd={() => { setPressedBtn(null); stopFB() }}
          onTouchCancel={() => { setPressedBtn(null); stopFB() }}
        >
          <div className={`np-btn-slot np-btn-slot--sm${pressedBtn === 'rewind' ? ' np-btn-slot--pressed' : ''}`}>
            <div className="np-btn-offset"><img src={A.imgButtonOffset} alt="" /></div>
            <div className="np-btn-inner">
              <img src={A.imgNextButton} alt="Rewind" className="np-btn-img" />
              <div className="np-btn-gradient"><img src={A.imgButtonGradiant} alt="" /></div>
            </div>
          </div>
        </button>
        {/* STOP */}
        <button className="np-btn" onClick={handleStop} title="STOP · S" aria-keyshortcuts="S" disabled={!isInserted || playbackState === 'stopped'}
          onMouseDown={() => { playReg(); setPressedBtn('stop') }} onMouseUp={() => setPressedBtn(null)} onMouseLeave={() => setPressedBtn(null)}>
          <div className={`np-btn-slot np-btn-slot--sm${pressedBtn === 'stop' ? ' np-btn-slot--pressed' : ''}`}>
            <div className="np-btn-offset"><img src={A.imgButtonOffset} alt="" /></div>
            <div className="np-btn-inner">
              <img src={A.imgStopButton} alt="Stop" className="np-btn-img" />
              <div className="np-btn-gradient"><img src={A.imgButtonGradiant} alt="" /></div>
            </div>
          </div>
        </button>
        {/* PAUSE */}
        <button className="np-btn" onClick={handlePause} title="PAUSE · Space" aria-keyshortcuts="Space" disabled={!isInserted || (playbackState !== 'playing' && playbackState !== 'paused')}
          onMouseDown={() => { playReg(); setPressedBtn('pause') }} onMouseUp={() => { if (playbackState === 'paused') setPressedBtn(null) }} onMouseLeave={() => setPressedBtn(null)}>
          <div className={`np-btn-slot np-btn-slot--sm${(pressedBtn === 'pause' || playbackState === 'paused') ? ' np-btn-slot--pressed' : ''}`}>
            <div className="np-btn-offset"><img src={A.imgButtonOffset} alt="" /></div>
            <div className="np-btn-inner">
              <img src={A.imgPauseButton} alt="Pause" className="np-btn-img" />
              <div className="np-btn-gradient"><img src={A.imgButtonGradiant} alt="" /></div>
            </div>
          </div>
        </button>
        {/* PLAY */}
        <button className="np-btn" onClick={handlePlay} title="PLAY · Space" aria-keyshortcuts="Space" disabled={!isInserted}
          onMouseDown={() => { playReg(); setPressedBtn('play') }}
          onMouseUp={() => { if (playbackState === 'playing') setPressedBtn(null) }}
          onMouseLeave={() => setPressedBtn(null)}>
          <div className={`np-btn-slot np-btn-slot--sm${(pressedBtn === 'play' || pendingPlay || playbackState === 'playing' || playbackState === 'paused') ? ' np-btn-slot--pressed' : ''}`}>
            <div className="np-btn-offset"><img src={A.imgButtonOffset} alt="" /></div>
            <div className="np-btn-inner">
              <img src={A.imgPlayButton} alt="Play" className="np-btn-img" />
              <div className="np-btn-gradient"><img src={A.imgButtonGradiant} alt="" /></div>
            </div>
          </div>
        </button>
        {/* F.F (hold) */}
        <button
          className="np-btn"
          disabled={!isInserted || !isPlaying}
          title="F.F · hold F" aria-keyshortcuts="F"
          onMouseDown={() => { playReg(); setPressedBtn('ff'); startFF() }}
          onMouseUp={() => { setPressedBtn(null); stopFF() }}
          onMouseLeave={() => { setPressedBtn(null); stopFF() }}
          onTouchStart={() => { setPressedBtn('ff'); startFF() }}
          onTouchEnd={() => { setPressedBtn(null); stopFF() }}
          onTouchCancel={() => { setPressedBtn(null); stopFF() }}
        >
          <div className={`np-btn-slot np-btn-slot--sm${pressedBtn === 'ff' ? ' np-btn-slot--pressed' : ''}`}>
            <div className="np-btn-offset"><img src={A.imgButtonOffset} alt="" /></div>
            <div className="np-btn-inner">
              <img src={A.imgPrevButton} alt="Fast Forward" className="np-btn-img" />
              <div className="np-btn-gradient"><img src={A.imgButtonGradiant} alt="" /></div>
            </div>
          </div>
        </button>
        {/* EJECT */}
        <button className="np-btn" onClick={handleEject} title="EJECT · E" aria-keyshortcuts="E" disabled={!isInserted}
          onMouseDown={() => { playEject(); setPressedBtn('eject') }} onMouseUp={() => setPressedBtn(null)} onMouseLeave={() => setPressedBtn(null)}>
          <div className={`np-btn-slot np-btn-slot--lg${pressedBtn === 'eject' ? ' np-btn-slot--pressed' : ''}`}>
            <div className="np-btn-offset"><img src={A.imgButtonOffset} alt="" /></div>
            <div className="np-btn-inner">
              <img src={A.imgEjectButton} alt="Eject" className="np-btn-img" />
              <div className="np-btn-gradient"><img src={A.imgButtonGradiant} alt="" /></div>
            </div>
          </div>
        </button>
      </div>

      {/* ── RIGHT PANEL: Speaker + Tape Type ─────────────── */}
      <img src={A.imgSpeaker} alt="" className="np-speaker" />

      {/* Tape type selector */}
      <span className="np-label np-tapetype-label">TAPE TYPE</span>
      <div className="np-tapetype-frame">
        <img src={A.imgTapeTypeBg} alt="" className="np-tapetype-bg" />
        <div className="np-tapetype-inner" style={{
          background: 'linear-gradient(161deg, rgb(49,40,40) 20%, rgb(9,5,5) 75%)',
          boxShadow: 'inset 0px 8px 1px 0px black',
        }} />
      </div>
      <div className="np-tapetype-options">
        {qualityLabels.map((q) => (
          <button key={q} className={`np-tapetype-opt ${quality === q ? 'np-tapetype-opt--active' : ''}`} onClick={() => setQuality(q)}>
            {q.toUpperCase()}
          </button>
        ))}
      </div>
      <div
        className="np-tapetype-knob-wrap"
        style={{ left: `${tapeKnobX}px`, cursor: 'grab' }}
        onMouseDown={onKnobMouseDown}
      >
        <img src={A.imgTapeTypeNobSelector} alt="" className="np-tapetype-knob-img" />
      </div>
    </div>
  )
}
