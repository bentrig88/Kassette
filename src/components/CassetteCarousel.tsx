import { Component, Suspense, lazy, memo, useCallback, useRef, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { motion, useMotionValue, animate, AnimatePresence } from 'framer-motion'
import type { AnimationPlaybackControls } from 'framer-motion'
import { useMusicStore } from '../store/musicStore'
import { usePlayerStore } from '../store/playerStore'
import { isPreviewMode, loadCassetteQueue } from '../services/appleMusic'
import { SIDE_MS, demoSideMs } from '../lib/tapeSide'
import { useDeckKeys } from '../hooks/useDeckKeys'
import type { Cassette } from '../types/music'
import { CassetteTapeBody } from './CassetteTapeBody'
import { BackgroundDebug } from './BackgroundDebug'
import { GenreBackground } from './GenreBackground'
import { carouselItems, setTapes3d, useTapes3d } from '../lib/tapes3d'

// 3D genre tapes (lazy: three.js stays out of the main bundle). Until it has
// drawn — or for good if WebGL / the chunk fails — the DOM tapes show.
const CarouselTapes3D = lazy(() => import('./CarouselTapes3D'))

/** DEV ONLY: `?side-ms=<ms>` shortens the sides, to reach a side's end quickly. */
const DEV_SIDE_MS = import.meta.env.DEV ? Number(new URLSearchParams(window.location.search).get('side-ms')) || 0 : 0

class Tapes3dBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(err: unknown) {
    console.warn('[CassetteCarousel] 3D tapes unavailable, using 2D:', err)
    setTapes3d({ enabled: false })
  }
  render() { return this.state.failed ? null : this.props.children }
}

const BASE_CASSETTE_GAP = 100
const BASE_CASSETTE_HEIGHT = 140
const SPRING = { type: 'spring' as const, stiffness: 300, damping: 30 }

function getCassetteDims() {
  const height = window.innerHeight * 0.22
  const width = Math.round(height * 550 / 342) // matches cassette-body--new aspect-ratio
  const gap = Math.round(height * BASE_CASSETTE_GAP / BASE_CASSETTE_HEIGHT)
  return { width, gap, itemWidth: width + gap }
}

export function CassetteCarousel() {
  const cassettes = useMusicStore((s) => s.cassettes)
  const selectedIndex = useMusicStore((s) => s.selectedCassetteIndex)
  const setSelectedIndex = useMusicStore((s) => s.setSelectedIndex)
  const isInserted = usePlayerStore((s) => s.isInserted)
  const currentCassette = usePlayerStore((s) => s.currentCassette)
  const insertCassette = usePlayerStore((s) => s.insertCassette)
  const setQueuedTracks = usePlayerStore((s) => s.setQueuedTracks)
  const setBaseQueue = usePlayerStore((s) => s.setBaseQueue)
  const setInsertSourceRect = usePlayerStore((s) => s.setInsertSourceRect)

  const [isInserting, setIsInserting] = useState(false)
  const tapes3d = useTapes3d((s) => s.enabled)
  // y offset (px) that moves the selected cassette to 110px from viewport top.
  // Computed from cassette-item's natural layout position before animation starts.
  const liftYRef = useRef(0)

  // Reset isInserting when the cassette is ejected so the carousel reopens cleanly
  useEffect(() => {
    if (!isInserted) setIsInserting(false)
  }, [isInserted])

  const N = cassettes.length

  const [dims, setDims] = useState(getCassetteDims)
  const dimsRef = useRef(dims)
  dimsRef.current = dims

  const [windowWidth, setWindowWidth] = useState(window.innerWidth)
  useEffect(() => {
    function update() {
      setDims(getCassetteDims())
      setWindowWidth(window.innerWidth)
    }
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])

  // virtualIndex lives in the tripled array. Middle set = [N, 2N).
  const [virtualIndex, setVirtualIndex] = useState(() => N + selectedIndex)
  const virtualIndexRef = useRef(N + selectedIndex)
  virtualIndexRef.current = virtualIndex

  const x = useMotionValue(N > 0 ? -((N + selectedIndex) * dims.itemWidth) : 0)
  const prevItemWidthRef = useRef(dims.itemWidth)

  // Running animation controls — stopped before starting a new one.
  const animControls = useRef<AnimationPlaybackControls | null>(null)
  // Incremented each time we start a new animation. Lets onComplete detect staleness.
  const animVersionRef = useRef(0)
  // Set true before a silent teleport so the sync effect skips re-animating.
  const isTeleportingRef = useRef(false)

  // Animate x whenever virtualIndex or itemWidth changes.
  // When the animation finishes, silently teleport back to the middle set if needed.
  useEffect(() => {
    if (isTeleportingRef.current) {
      isTeleportingRef.current = false
      return
    }
    const isResize = prevItemWidthRef.current !== dims.itemWidth
    prevItemWidthRef.current = dims.itemWidth
    animControls.current?.stop()
    if (isResize) {
      x.set(-(virtualIndexRef.current * dims.itemWidth))
      return
    }
    const version = ++animVersionRef.current
    animControls.current = animate(x, -(virtualIndex * dims.itemWidth), {
      ...SPRING,
      onComplete: () => {
        if (animVersionRef.current !== version) return
        const vi = virtualIndexRef.current
        if (vi < N || vi >= 2 * N) {
          // Normalise vi into middle set [N, 2N)
          const normalVi = ((vi % N) + N) % N + N
          animControls.current = null
          isTeleportingRef.current = true
          x.set(-(normalVi * dimsRef.current.itemWidth))
          setVirtualIndex(normalVi)
          virtualIndexRef.current = normalVi
        }
      },
    })
  // setVirtualIndex is stable (useState setter); N is stable after library loads.
  }, [virtualIndex, dims.itemWidth, x, N])

  // Snap instantly on viewport width change
  useEffect(() => {
    animControls.current?.stop()
    x.set(-(virtualIndexRef.current * dimsRef.current.itemWidth))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [windowWidth])

  const goLeft = useCallback(() => {
    const newVi = Math.max(0, virtualIndexRef.current - 1)
    setVirtualIndex(newVi)
    virtualIndexRef.current = newVi
    setSelectedIndex(((newVi % N) + N) % N)
  }, [N, setSelectedIndex])

  const goRight = useCallback(() => {
    const newVi = Math.min(3 * N - 1, virtualIndexRef.current + 1)
    setVirtualIndex(newVi)
    virtualIndexRef.current = newVi
    setSelectedIndex(((newVi % N) + N) % N)
  }, [N, setSelectedIndex])

  // ← → choose a tape; Enter inserts it — only when the Insert Tape button is
  // showing (not during the lift / flight, not for the tape already in).
  useDeckKeys({
    left: goLeft,
    right: goRight,
    enter: () => {
      const tape = cassettes[((virtualIndexRef.current % N) + N) % N]
      if (!tape || isInserting || (isInserted && currentCassette?.id === tape.id)) return
      void handleInsert(tape)
    },
  }, !isInserted)

  async function handleInsert(cassette: Cassette) {
    // Measure cassette-item's static layout position to compute the lift offset.
    // We use the cassette-item wrapper (no transforms applied) so liftY is accurate.
    const el = document.querySelector('[data-insert-target]') as HTMLElement | null
    if (el) {
      const rect = el.getBoundingClientRect()
      liftYRef.current = -70 - rect.top
    }
    setIsInserting(true)
    // Start loading queue in parallel with the carousel lift animation
    const queuePromise = loadCassetteQueue(cassette, 0)
    // Wait for the lift animation (400ms) to finish, plus queue loading
    const [shuffled] = await Promise.all([
      queuePromise,
      new Promise<void>(resolve => setTimeout(resolve, 400)),
    ])
    // Measure the motion.div's ACTUAL rendered position after the lift animation.
    // data-flip-source is on the motion.div so getBoundingClientRect() includes
    // the translateY from the lift — this is the FLIP source position.
    const flipEl = document.querySelector('[data-flip-source]') as HTMLElement | null
    if (flipEl) {
      const rect = flipEl.getBoundingClientRect()
      setInsertSourceRect({ top: rect.top, left: rect.left, width: rect.width, height: rect.height })
    }
    // React 18 batches these into one render
    // A side: 45:00 signed in; try-it mode makes the demo tape exactly two sides.
    const sideMs = DEV_SIDE_MS > 0 ? DEV_SIDE_MS : (isPreviewMode() ? demoSideMs(cassette.tracks) : SIDE_MS)
    insertCassette(cassette, sideMs)
    setQueuedTracks(shuffled)
    setBaseQueue(shuffled) // keep the full shuffled queue for subgenre re-filtering
  }

  if (cassettes.length === 0) return null

  const extendedCassettes = [...cassettes, ...cassettes, ...cassettes]
  const totalWidth = extendedCassettes.length * dims.itemWidth
  const realIndex = ((virtualIndex % N) + N) % N
  const selectedCassette = cassettes[realIndex]
  const selectedIsInserted = isInserted && currentCassette?.id === selectedCassette?.id

  return (
    <>
      <GenreBackground isInserting={isInserting} />
      {!isInserted && <BackgroundDebug />}

      <Tapes3dBoundary>
        <Suspense fallback={null}>
          <CarouselTapes3D onReady={() => setTapes3d({ enabled: true })} />
        </Suspense>
      </Tapes3dBoundary>

      <AnimatePresence>
        {!isInserted && (
          <motion.div
            key="carousel-wrapper"
            className={`carousel-wrapper${tapes3d ? ' carousel-wrapper--3d' : ''}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0 } }}
            transition={{ duration: 0.3 }}
          >
            <motion.div
              className="carousel-header"
              animate={{ opacity: isInserting ? 0 : 1 }}
              transition={{ duration: 0.3 }}
            >
              <span className="carousel-title">Choose your genre</span>
              <motion.span
                key={selectedCassette?.genre}
                className="carousel-genre"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.2 }}
              >
                {selectedCassette?.genre}
              </motion.span>
            </motion.div>
            <div
              className="carousel-track-container"
              style={{ padding: `0 calc(50% - ${dims.width / 2}px)` }}
            >
              <motion.div
                className="carousel-track"
                drag="x"
                dragMomentum={false}
                style={{ x, width: totalWidth, gap: dims.gap }}
                onDragStart={() => animControls.current?.stop()}
                onDragEnd={() => {
                  const currentX = x.get()
                  const rawIndex = Math.round(-currentX / dims.itemWidth)
                  const clamped = Math.max(0, Math.min(extendedCassettes.length - 1, rawIndex))
                  // Normalise to middle set immediately so we never drift
                  let targetVi = clamped
                  while (targetVi < N) targetVi += N
                  while (targetVi >= 2 * N) targetVi -= N
                  if (targetVi !== clamped) {
                    isTeleportingRef.current = true
                    x.set(-(targetVi * dimsRef.current.itemWidth))
                  }
                  setVirtualIndex(targetVi)
                  virtualIndexRef.current = targetVi
                  setSelectedIndex(targetVi - N)
                }}
              >
                {extendedCassettes.map((cassette, i) => {
                  const isMiddle = i >= N && i < 2 * N
                  const section = i < N ? 'pre' : i < 2 * N ? 'mid' : 'post'
                  return (
                    <CassetteItem
                      key={`${section}-${cassette.id}`}
                      itemKey={`${section}-${cassette.id}`}
                      cassette={cassette}
                      isSelected={i === virtualIndex}
                      isInserted={isMiddle && isInserted && currentCassette?.id === cassette.id}
                      width={dims.width}
                      isInserting={isInserting}
                      selectedCassetteId={selectedCassette?.id}
                      liftY={liftYRef.current}
                      isInsertTarget={isMiddle && i === virtualIndex}
                    />
                  )
                })}
              </motion.div>
            </div>

            <motion.div
              className="carousel-nav"
              animate={{ opacity: isInserting ? 0 : 1 }}
              transition={{ duration: 0.3 }}
            >
              <button className="nav-arrow" onClick={goLeft}>&#8249;</button>
              <button className="nav-arrow" onClick={goRight}>&#8250;</button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {selectedCassette && !selectedIsInserted && !isInserting && (
          <motion.button
            key="insert-btn"
            className="insert-button insert-button--floating"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={() => handleInsert(selectedCassette)}
            title="Insert tape · Enter"
            aria-keyshortcuts="Enter"
          >
            Insert Tape
          </motion.button>
        )}
      </AnimatePresence>
    </>
  )
}

// Seeded pseudo-random helpers for stable per-cassette levitation values
function stableHash(id: string) {
  return id.split('').reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 0)
}
function pick(seed: number, max: number) {
  return (seed % (max * 2 + 1)) - max
}

interface CassetteItemProps {
  itemKey: string
  cassette: Cassette
  isSelected: boolean
  isInserted: boolean
  width: number
  isInserting: boolean
  selectedCassetteId: string | undefined
  liftY: number
  isInsertTarget: boolean
}

const LIFT_EASE = [0.895, 0.03, 0.685, 0.22] as const

function CassetteItemBase({ itemKey, cassette, isSelected, isInserted, width, isInserting, selectedCassetteId, liftY, isInsertTarget }: CassetteItemProps) {
  const h = stableHash(cassette.id)

  // Independent per-cassette keyframe targets for x, y, rotate
  const x1 = pick(h * 7,        15), x2 = pick(h * 11 + 5,  15)
  const y1 = pick(h * 13,       15), y2 = pick(h * 17 + 3,  15)
  const r1 = pick(h * 3,         5), r2 = pick(h * 19 + 7,   5)
  // Staggered durations so axes drift out of phase (3–5 s each)
  const durX = 3 + (h % 3)
  const durY = 3 + ((h >> 4) % 3)
  const durR = 4 + ((h >> 8) % 3)

  // This tape should fade+shrink if inserting a different cassette
  const isExiting = isInserting && cassette.id !== selectedCassetteId
  const isLifting = isInserting && isSelected

  // Explicit motion values (rather than declarative `animate` props) so the 3D
  // carousel can read exactly what Framer is animating — see lib/tapes3d.
  const y = useMotionValue(isSelected ? -12 : 0)
  const scale = useMotionValue(isSelected ? 1.05 : 0.95)
  const opacity = useMotionValue(1)
  const rotateX = useMotionValue(0)
  const levX = useMotionValue(x1)
  const levY = useMotionValue(y1)
  const rot = useMotionValue(r1)

  // Selection / lift / exit (same targets + timings as before).
  useEffect(() => {
    const t = isExiting || isLifting
      ? { duration: 0.4, ease: isLifting ? LIFT_EASE : ('easeInOut' as const) }
      : SPRING
    const c = [
      animate(y, isLifting ? liftY : (isSelected ? -12 : 0), t),
      animate(scale, isExiting ? 0.7 : (isSelected ? 1.05 : 0.95), t),
      animate(opacity, isExiting ? 0 : 1, t),
      animate(rotateX, isLifting ? 15 : 0, t),
    ]
    return () => c.forEach((a) => a.stop())
  }, [isSelected, isExiting, isLifting, liftY, y, scale, opacity, rotateX])

  // Levitation — independent slow drift per cassette; settles while inserting.
  useEffect(() => {
    if (isInserting) {
      const t = { duration: 0.4, ease: 'easeInOut' as const }
      const c = [animate(levX, 0, t), animate(levY, 0, t), animate(rot, 0, t)]
      return () => c.forEach((a) => a.stop())
    }
    const loop = (d: number) => ({ duration: d, ease: 'easeInOut' as const, repeat: Infinity, repeatType: 'reverse' as const })
    const c = [animate(levX, [x1, x2], loop(durX)), animate(levY, [y1, y2], loop(durY)), animate(rot, [r1, r2], loop(durR))]
    return () => c.forEach((a) => a.stop())
  }, [isInserting, x1, x2, y1, y2, r1, r2, durX, durY, durR, levX, levY, rot])

  // Register with the 3D carousel.
  const wrapperRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = wrapperRef.current
    if (!el) return
    carouselItems.set(itemKey, {
      key: itemKey, cassette, wrapper: el, selected: isSelected, insertTarget: isInsertTarget,
      mv: { y, scale, opacity, rotateX, levX, levY, rot },
    })
    return () => { carouselItems.delete(itemKey) }
  // selected / insertTarget are refreshed by the effect below without re-registering
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemKey, cassette, y, scale, opacity, rotateX, levX, levY, rot])
  useEffect(() => {
    const handle = carouselItems.get(itemKey)
    if (handle) { handle.selected = isSelected; handle.insertTarget = isInsertTarget }
  }, [itemKey, isSelected, isInsertTarget])

  return (
    // data-insert-target marks this element for DOM measurement in handleInsert
    <div ref={wrapperRef} className="cassette-item" style={{ width }} {...(isInsertTarget ? { 'data-insert-target': '' } : {})}>
      <AnimatePresence>
        {!isInserted && (
          <motion.div
            key={cassette.id}
            {...(isInsertTarget ? { 'data-flip-source': '' } : {})}
            style={{ y, scale, opacity, rotateX, transformPerspective: 800 }}
            exit={{ opacity: 0, transition: { duration: 0.3 } }}
          >
            {/* Levitation layer — independent slow drift per cassette */}
            <motion.div style={{ x: levX, y: levY, rotate: rot, filter: 'drop-shadow(0 45px 60px rgba(0,0,0,0.55))' }}>
              <div className="cassette-body cassette-body--new">
                <CassetteTapeBody cassette={cassette} />
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
const CassetteItem = memo(CassetteItemBase)
