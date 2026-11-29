/**
 * Checks for the side math (src/lib/tapeSide.ts) and the persisted-store
 * migration (src/lib/playerPersist.ts).
 * Run: npm run check:side
 */
import assert from 'node:assert/strict'
import {
  FALLBACK_TRACK_MS,
  SIDE_MS,
  counterReading,
  counterUnits,
  demoSideMs,
  freshQueue,
  remapSideStart,
  sideEndIndex,
  sidePositionMs,
  trackMs,
  windowBounds,
} from '../src/lib/tapeSide.ts'
import { migratePlayer } from '../src/lib/playerPersist.ts'

let count = 0
function check(name: string, fn: () => void): void {
  try {
    fn()
    count++
  } catch (err) {
    console.error(`FAIL check: ${name}`)
    console.error(err)
    process.exit(1)
  }
}

const song = (min: number) => ({ id: String(Math.random()), durationInMillis: min * 60_000, genreNames: [] as string[] })

check('15 × 3:00 fill a side exactly', () => {
  const q = Array.from({ length: 20 }, () => song(3))
  assert.equal(sideEndIndex(q, 0, SIDE_MS), 14)
  assert.equal(sideEndIndex(q, 15, SIDE_MS), 19)
})

check('a song that would overflow starts the next side', () => {
  assert.equal(sideEndIndex([song(20), song(20), song(10)], 0, SIDE_MS), 1)
})

check('a song longer than a side gets its own side', () => {
  const q = [song(50), song(3)]
  assert.equal(sideEndIndex(q, 0, SIDE_MS), 0)
  assert.equal(sideEndIndex([song(10), song(50)], 0, SIDE_MS), 0)
})

check('the queue runs out mid-side', () => {
  assert.equal(sideEndIndex([song(3), song(3)], 0, SIDE_MS), 1)
  assert.equal(sideEndIndex([song(3)], 1, SIDE_MS), -1)
})

check('a re-sort recomputes the end', () => {
  const head = [song(10), song(10)]
  assert.equal(sideEndIndex([...head, song(30)], 0, SIDE_MS), 1)
  assert.equal(sideEndIndex([...head, song(20)], 0, SIDE_MS), 2)
})

check('missing lengths count as 3:30', () => {
  assert.equal(trackMs({ durationInMillis: 0 }), FALLBACK_TRACK_MS)
  assert.equal(trackMs({ durationInMillis: NaN }), FALLBACK_TRACK_MS)
  assert.equal(sideEndIndex(Array.from({ length: 20 }, () => ({ durationInMillis: 0 })), 0, SIDE_MS), 11)
})

check('position: NEXT uses tape, time clamps to the song', () => {
  const q = [song(3), song(4), song(5)]
  assert.equal(sidePositionMs(q, 0, 0, 30_000), 30_000)
  assert.equal(sidePositionMs(q, 0, 1, 0), 180_000)
  assert.equal(sidePositionMs(q, 0, 1, 999_999), 420_000)
  assert.equal(sidePositionMs(q, 1, 2, 0), 240_000)
  assert.equal(sidePositionMs(q, 0, 2, Infinity), 720_000)
})

check('demo side: exactly two sides', () => {
  for (const n of [1, 2, 49, 50, 51]) {
    const q = Array.from({ length: n }, () => ({ durationInMillis: 30_000 }))
    const ms = demoSideMs(q)
    const a = sideEndIndex(q, 0, ms)
    const b = sideEndIndex(q, a + 1, ms)
    assert.equal(n === 1 ? a : b, n - 1, `n=${n}`)
  }
  assert.equal(demoSideMs(Array.from({ length: 51 }, () => ({ durationInMillis: 30_000 }))), 780_000)
})

check('counter: 000 → ~700, faster at the start, monotonic', () => {
  assert.equal(counterUnits(0), 0)
  assert.ok(Math.abs(counterUnits(1) - 700) < 1e-6)
  assert.ok(counterUnits(0.5) > 400 && counterUnits(0.5) < 420)
  for (let f = 0; f < 1; f += 0.01) assert.ok(counterUnits(f + 0.01) > counterUnits(f))
})

check('counter reading: reset mark and wrap', () => {
  assert.equal(counterReading(0, 0, SIDE_MS), 0)
  assert.equal(counterReading(SIDE_MS, 0, SIDE_MS), 700)
  assert.equal(counterReading(600_000, 600_000, SIDE_MS), 0)
  assert.equal(
    counterReading(500_000, 600_000, SIDE_MS),
    999 - Math.floor(counterUnits(600_000 / SIDE_MS) - counterUnits(500_000 / SIDE_MS)),
  )
})

check('windows never cross the side end', () => {
  assert.deepEqual(windowBounds(0, 14), [0, 15])
  assert.deepEqual(windowBounds(0, 40), [0, 20])
  assert.deepEqual(windowBounds(14, 14), [14, 15])
  assert.deepEqual(windowBounds(15, 14), [15, 15])
})

check('side start follows a re-sort that drops unheard history', () => {
  const ids = (s: string) => s.split('').map((id) => ({ id }))
  assert.equal(remapSideStart(ids('abcdef'), 2, 4, ids('acdeXY'), 3), 1)
  assert.equal(remapSideStart(ids('abcdef'), 2, 4, ids('abeXY'), 2), 2)
  assert.equal(remapSideStart(ids('abc'), 0, 0, ids('aXY'), 0), 0)
})

check('fresh queue keeps the subgenre selection', () => {
  const t = (id: string, g: string) => ({ id, genreNames: [g] })
  const pool = [t('1', 'Rock'), t('2', 'Pop'), t('3', 'Rock')]
  assert.deepEqual(freshQueue(pool, ['Rock'], (c) => [...c].reverse()).map((x) => x.id), ['3', '1'])
  assert.equal(freshQueue(pool, [], (c) => c).length, 3)
})

check('store migration', () => {
  const f = { tempo: 40, energy: null, mood: 70 }
  assert.deepEqual(migratePlayer({ volume: 0.5, filters: f }, 2), { volume: 0.5, filters: f, autoReverse: false })
  assert.deepEqual(migratePlayer({ volume: 0.3, tempo: 55 }, 1), {
    volume: 0.3, filters: { tempo: null, energy: null, mood: null }, autoReverse: false,
  })
  assert.equal(migratePlayer(null, 0).volume, 0.8)
})

console.log(`ok ${count} checks`)
