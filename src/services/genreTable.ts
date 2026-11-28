/**
 * Which tape a track goes on. Apple genre names map to exactly one tape via an
 * explicit table; names it doesn't list fall back to the genre keywords
 * (GENRE_KEYWORDS, longest match wins), and a track goes on the tape of its
 * first genre that maps anywhere.
 *
 * Before this table, a genre went on every tape with a keyword it CONTAINED
 * (substring), so Dancehall and Dubstep sat on both Electronic and Reggae,
 * Alternative Rap on Rock and Hip-Hop, Vocal Jazz on Jazz and Pop — and about
 * forty common genres (Disco, Funk, Soundtrack, Big Band, Latin, Gospel,
 * Romantic Era…) matched no keyword, so their tracks were on no tape at all.
 * See the audit, L6.
 */
import { GENRES, GENRE_KEYWORDS } from '../types/music'
import type { Genre, Track } from '../types/music'

// Lowercased Apple genre name → tape (null: not music, never on a tape).
// Genres no tape is named for go to the nearest one. Edit freely: this table
// is the whole policy.
const TABLE: Record<string, Genre | null> = {
  // Rock
  'rock': 'Rock', 'alternative': 'Rock', 'adult alternative': 'Rock', 'college rock': 'Rock',
  'goth rock': 'Rock', 'grunge': 'Rock', 'indie rock': 'Rock', 'new wave': 'Rock', 'punk': 'Rock',
  'blues': 'Rock', 'blues-rock': 'Rock', 'arena rock': 'Rock', 'hard rock': 'Rock', 'metal': 'Rock',
  'death metal/black metal': 'Rock', 'prog-rock/art rock': 'Rock', 'psychedelic': 'Rock',
  'rock & roll': 'Rock', 'rockabilly': 'Rock', 'surf': 'Rock', 'soft rock': 'Rock', 'britpop': 'Rock',
  'christian rock': 'Rock', 'industrial': 'Rock', 'emo': 'Rock',
  // Hip-Hop (the tape holds R&B and soul too)
  'hip-hop/rap': 'Hip-Hop', 'hip-hop': 'Hip-Hop', 'rap': 'Hip-Hop', 'alternative rap': 'Hip-Hop',
  'dirty south': 'Hip-Hop', 'east coast rap': 'Hip-Hop', 'west coast rap': 'Hip-Hop',
  'gangsta rap': 'Hip-Hop', 'hardcore rap': 'Hip-Hop', 'latin rap': 'Hip-Hop', 'old school rap': 'Hip-Hop',
  'underground rap': 'Hip-Hop', 'uk hip-hop': 'Hip-Hop', 'rap français': 'Hip-Hop',
  'r&b/soul': 'Hip-Hop', 'contemporary r&b': 'Hip-Hop', 'neo-soul': 'Hip-Hop', 'soul': 'Hip-Hop',
  'gospel': 'Hip-Hop',
  // Electronic
  'electronic': 'Electronic', 'électronique': 'Electronic', 'electronica': 'Electronic', 'dance': 'Electronic',
  'house': 'Electronic', 'techno': 'Electronic', 'trance': 'Electronic', 'breakbeat': 'Electronic',
  'garage': 'Electronic', 'hardcore': 'Electronic', "jungle/drum'n'bass": 'Electronic', 'dubstep': 'Electronic',
  'ambient': 'Electronic', 'downtempo': 'Electronic', 'idm/experimental': 'Electronic', 'lo-fi': 'Electronic',
  'new age': 'Electronic', 'fitness & workout': 'Electronic',
  // Reggae (with Afro, Latin-Caribbean and world music)
  'reggae': 'Reggae', 'roots reggae': 'Reggae', 'dancehall': 'Reggae', 'dub': 'Reggae', 'ska': 'Reggae',
  'afro-beat': 'Reggae', 'afrobeats': 'Reggae', 'afro-pop': 'Reggae', 'amapiano': 'Reggae',
  'worldwide': 'Reggae', 'latin': 'Reggae', 'salsa y tropical': 'Reggae',
  'reggaeton y hip-hop': 'Reggae',
  // Classical (with scores and soundtracks)
  'classical': 'Classical', 'avant-garde': 'Classical', 'baroque era': 'Classical',
  'chamber music': 'Classical', 'chant': 'Classical', 'choral': 'Classical', 'classical crossover': 'Classical',
  'early music': 'Classical', 'impressionist': 'Classical', 'minimalism': 'Classical', 'modern era': 'Classical',
  'opera': 'Classical', 'orchestral': 'Classical', 'renaissance': 'Classical', 'romantic era': 'Classical',
  'instrumental': 'Classical', 'soundtrack': 'Classical', 'original score': 'Classical',
  'video game': 'Classical',
  // Folk (with country)
  'folk': 'Folk', 'alternative folk': 'Folk', 'contemporary folk': 'Folk', 'folk-rock': 'Folk',
  'traditional folk': 'Folk', 'new acoustic': 'Folk', 'singer/songwriter': 'Folk', 'celtic': 'Folk',
  'country': 'Folk', 'alternative country': 'Folk', 'contemporary country': 'Folk', 'americana': 'Folk',
  'bluegrass': 'Folk', 'honky tonk': 'Folk', 'regional mexicano': 'Folk',
  // Jazz
  'jazz': 'Jazz', 'vocal jazz': 'Jazz', 'avant-garde jazz': 'Jazz', 'big band': 'Jazz', 'bebop': 'Jazz',
  'contemporary jazz': 'Jazz', 'cool jazz': 'Jazz', 'crossover jazz': 'Jazz', 'dixieland': 'Jazz',
  'fusion': 'Jazz', 'hard bop': 'Jazz', 'latin jazz': 'Jazz', 'mainstream jazz': 'Jazz', 'ragtime': 'Jazz',
  'smooth jazz': 'Jazz', 'lounge': 'Jazz', 'easy listening': 'Jazz',
  // Pop
  'pop': 'Pop', 'pop/rock': 'Pop', 'adult contemporary': 'Pop', 'teen pop': 'Pop', 'indie pop': 'Pop',
  'k-pop': 'Pop', 'j-pop': 'Pop', 'pop latino': 'Pop', 'french pop': 'Pop', 'variété française': 'Pop',
  'vocal': 'Pop', 'traditional pop': 'Pop', 'musicals': 'Pop', 'disco': 'Pop', 'funk': 'Pop',
  'motown': 'Pop', 'doo wop': 'Pop', 'holiday': 'Pop', 'christmas': 'Pop', 'anime': 'Pop',
  "children's music": 'Pop', 'christian': 'Pop',
  // Not music: never on a tape. 'music' is Apple's catch-all second genre.
  'music': null, 'comedy': null, 'spoken word': null,
}

// Fallback for names the table doesn't list: every (keyword, tape) pair,
// longest keyword first, so "pop punk" → 'punk' (Rock) and "afro house" →
// 'house' (Electronic). Equal lengths keep GENRES order.
const KEYWORDS: readonly (readonly [string, Genre])[] = GENRES
  .flatMap((g) => GENRE_KEYWORDS[g].map((kw) => [kw, g] as const))
  .sort((a, b) => b[0].length - a[0].length)

const cache = new Map<string, Genre | null>()

/** The tape an Apple genre name belongs on (lowercased name), or null for none. */
export function tapeForGenre(lowerName: string): Genre | null {
  const hit = cache.get(lowerName)
  if (hit !== undefined) return hit
  let tape: Genre | null
  if (lowerName in TABLE) tape = TABLE[lowerName]
  else tape = KEYWORDS.find(([kw]) => lowerName.includes(kw))?.[1] ?? null
  cache.set(lowerName, tape)
  return tape
}

/** The one tape a track goes on: its first genre that maps to a tape. */
export function tapeForTrack(track: Track): Genre | null {
  for (const g of track.genreNames) {
    const tape = tapeForGenre(g.toLowerCase())
    if (tape) return tape
  }
  return null
}
