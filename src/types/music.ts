export const GENRES = ['Rock', 'Hip-Hop', 'Electronic', 'Reggae', 'Classical', 'Folk', 'Jazz', 'Pop'] as const
export type Genre = typeof GENRES[number]

export const GENRE_COLORS: Record<Genre, string> = {
  'Rock': '#c0392b',
  'Hip-Hop': '#8e44ad',
  'Electronic': '#2980b9',
  'Reggae': '#27ae60',
  'Classical': '#d4a017',
  'Folk': '#e67e22',
  'Jazz': '#1a6b8a',
  'Pop': '#e91e8c',
}

// Fallback only: tapes come from the explicit table in services/genreTable.ts;
// these keywords place genre names it doesn't list (longest match wins).
export const GENRE_KEYWORDS: Record<Genre, string[]> = {
  'Rock': [
    'rock', 'metal', 'punk', 'grunge', 'alternative', 'indie rock', 'hard rock',
    'blues', 'prog-rock', 'art rock', 'punk', 'metal', 'heavy metal',
  ],
  'Hip-Hop': [
    'hip-hop', 'hip hop', 'rap', 'trap', 'r&b', 'r&amp;b', 'soul', 'alternative rap',
    'uk hip-hop', 'afro rap', 'rap français', 'rap/electro', 'old school rap', 'hardcore rap',
  ],
  'Electronic': [
    'electronic', 'electro', 'techno', 'house', 'edm', 'dance', 'synth', 'trance', 'ambient',
    'idm', 'experimental', 'bass', 'breakbeat', 'électronique', 'drum and bass',
    'dubstep', 'garage', 'jungle', 'anime', 'idm/experimental', 'electronica', 'breakbeat',
  ],
  'Reggae': [
    'reggae', 'dancehall', 'ska', 'dub',
    'afro-beat', 'afrobeat', 'afro beat', 'worldwide', 'roots reggae',
  ],
  'Classical': [
    'classical', 'orchestra', 'symphony', 'opera', 'chamber', 'baroque', 'piano',
    'instrumental', 'score', 'classique',
  ],
  'Folk': [
    'folk', 'country', 'bluegrass', 'acoustic', 'folk-rock', 'alternative folk',
    'singer-songwriter', 'singer/songwriter', 'americana',
  ],
  'Jazz': [
    'jazz', 'fusion', 'bebop', 'swing', 'bossa nova', 'smooth jazz', 'contemporary jazz',
  ],
  'Pop': [
    'pop', 'french pop', 'synth-pop', 'indie pop', 'dream pop', 'holiday', 'vocal', 'variété',
  ],
}

export interface Track {
  id: string
  catalogId?: string   // Apple Music catalog ID, used to fetch audio features
  name: string
  artistName: string
  albumName: string
  durationInMillis: number
  isrc?: string
  artworkUrl?: string
  genreNames: string[]
  /** Try-it mode: the 30 s preview clip, known up front from the chart response. */
  previewUrl?: string
}

export interface Cassette {
  id: string
  genre: Genre
  tracks: Track[]
  color: string
}

export type PlaybackState = 'stopped' | 'playing' | 'paused' | 'loading' | 'seeking'

export type AudioQuality = 'lo' | 'mid' | 'hi'
