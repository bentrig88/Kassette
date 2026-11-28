/* eslint-disable react-refresh/only-export-components */
import { imgLine14 } from '../assets/player/playerAssets'

export interface ScreenTrack {
  name: string
  artistName: string
}
export interface ScreenMeta {
  /** null = free tempo (no steady beat): shown as "-- BPM", the LCD's no-reading mark */
  bpm: number | null
  nrg: number
  mood: number
}

export function formatBpm(bpm: number | null): string {
  return bpm === null ? '-- BPM' : `${bpm} BPM`
}

export function formatTime(sec: number) {
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

interface Props {
  now: ScreenTrack | null
  nowTime: number
  nowDuration: number
  nowProgress: number
  nowMeta: ScreenMeta | null
  /** Meta-line text when nowMeta is null and a track exists (default ANALYZING…). */
  nowMetaFallback?: string
  next: ScreenTrack | null
  nextMeta: ScreenMeta | null
  /** Small label beside NOW (try-it mode: PREVIEW). */
  tag?: string
}

/**
 * Presentational now/next LCD — the exact markup shared by CassettePlayer and
 * the loading-screen tape. No store access; all data comes in via props.
 */
export function TrackScreen({ now, nowTime, nowDuration, nowProgress, nowMeta, nowMetaFallback, next, nextMeta, tag }: Props) {
  return (
    <div className="np-screen">
      <div className="np-screen-inner">
        {/* NEXT column */}
        <div className="np-screen-col np-screen-col--next">
          <div className="np-screen-header">
            <span className="np-screen-label">NEXT</span>
          </div>
          {next ? (
            <>
              <div className="np-screen-progress-track np-screen-progress-track--empty" />
              <div className="np-screen-title np-screen-title--dim">{next.name}</div>
              <div className="np-screen-artist np-screen-artist--dim">{next.artistName}</div>
            </>
          ) : (
            <div className="np-screen-artist np-screen-artist--dim">—</div>
          )}
          {nextMeta ? (
            <div className="np-screen-meta np-screen-meta--dim">
              <span>{formatBpm(nextMeta.bpm)}</span>
              <img src={imgLine14} alt="" className="np-meta-sep" />
              <span>NRG {nextMeta.nrg}</span>
              <img src={imgLine14} alt="" className="np-meta-sep" />
              <span>MOOD {nextMeta.mood}</span>
            </div>
          ) : (
            <div className="np-screen-meta np-screen-meta--placeholder" />
          )}
        </div>

        <div className="np-screen-divider" />

        {/* NOW column */}
        <div className="np-screen-col np-screen-col--now">
          <div className="np-screen-header">
            <span className="np-screen-label">
              NOW
              {tag && <span className="np-screen-tag">{tag}</span>}
            </span>
            {now && (
              <span className="np-screen-time">{formatTime(nowTime)} / {formatTime(nowDuration)}</span>
            )}
          </div>
          {now ? (
            <>
              <div className="np-screen-progress-track">
                <div className="np-screen-progress-fill" style={{ width: `${nowProgress * 100}%` }} />
              </div>
              <div className="np-screen-title">{now.name}</div>
              <div className="np-screen-artist">{now.artistName}</div>
            </>
          ) : (
            <div className="np-screen-idle">INSERT TAPE</div>
          )}
          {nowMeta ? (
            <div className="np-screen-meta">
              <span>{formatBpm(nowMeta.bpm)}</span>
              <img src={imgLine14} alt="" className="np-meta-sep" />
              <span>NRG {nowMeta.nrg}</span>
              <img src={imgLine14} alt="" className="np-meta-sep" />
              <span>MOOD {nowMeta.mood}</span>
            </div>
          ) : (
            // A real track without meta is still being analyzed — say so
            // instead of the broken-feeling "NO DATA" (unless the caller knows
            // better, e.g. NO PREVIEW for permanently unanalyzable tracks).
            <div className="np-screen-meta np-screen-meta--empty">{now ? (nowMetaFallback ?? 'ANALYZING…') : 'NO DATA'}</div>
          )}
        </div>
      </div>
      {/* Glass reflection */}
      <div className="np-screen-glass" />
    </div>
  )
}
