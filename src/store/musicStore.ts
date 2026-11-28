import { create } from 'zustand'
import type { Cassette, Track } from '../types/music'

interface MusicState {
  isAuthenticated: boolean
  isLoading: boolean
  loadingProgress: number // 0-100
  cassettes: Cassette[]
  allTracks: Track[]
  selectedCassetteIndex: number
  error: string | null
  /** Try-it mode: demo tapes of chart previews, played by the preview player. */
  tryMode: boolean

  setAuthenticated: (value: boolean) => void
  setLoading: (value: boolean) => void
  setLoadingProgress: (value: number) => void
  setCassettes: (cassettes: Cassette[]) => void
  setAllTracks: (tracks: Track[]) => void
  setSelectedIndex: (index: number) => void
  setError: (error: string | null) => void
  setTryMode: (value: boolean) => void
}

export const useMusicStore = create<MusicState>((set) => ({
  isAuthenticated: false,
  isLoading: false,
  loadingProgress: 0,
  cassettes: [],
  allTracks: [],
  selectedCassetteIndex: 0,
  error: null,
  tryMode: false,

  setAuthenticated: (value) => set({ isAuthenticated: value }),
  setLoading: (value) => set({ isLoading: value }),
  setLoadingProgress: (value) => set({ loadingProgress: value }),
  setCassettes: (cassettes) => set({ cassettes }),
  setAllTracks: (tracks) => set({ allTracks: tracks }),
  setSelectedIndex: (index) => set({ selectedCassetteIndex: index }),
  setError: (error) => set({ error }),
  setTryMode: (value) => set({ tryMode: value }),
}))

// Selector helpers
export const selectedCassette = (state: MusicState): Cassette | null =>
  state.cassettes[state.selectedCassetteIndex] ?? null

export type { Track }
