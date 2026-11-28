/**
 * MusicKit's playback-state numbers, available without MusicKit's script
 * (try-it mode must work when Apple's CDN is blocked). The preview player
 * emits these same values.
 */
export const PLAYBACK_STATES = {
  none: 0,
  loading: 1,
  playing: 2,
  paused: 3,
  stopped: 4,
  ended: 5,
  seeking: 6,
  waiting: 8,
  stalled: 9,
  completed: 10,
} as const

/** MusicKit's own table when its script has loaded, else the copy above. */
export function playbackStates(): typeof MusicKit.PlaybackStates {
  return typeof MusicKit !== 'undefined' && MusicKit.PlaybackStates ? MusicKit.PlaybackStates : PLAYBACK_STATES
}
