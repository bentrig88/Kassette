// GPU-compressed (KTX2) copies of the cassette body artworks, for the 3D tapes
// (npm run encode:tape-art). Kept out of cassetteAssets.ts on purpose: the
// loading screen's image preloader loads every URL that module exports, and
// these aren't images it can decode.
import body1 from './cassette-body-flat.webp'
import body2 from './cassette2-body-flat.webp'
import body3 from './cassette3-body-flat.webp'
import body4 from './cassette4-body-flat.webp'
import body5 from './cassette5-body-flat.webp'
import body6 from './cassette6-body-flat.webp'
import body7 from './cassette7-body-flat.webp'
import body8 from './cassette8-body-flat.webp'
import ktx1 from './ktx2/cassette-body-flat.ktx2?url'
import ktx2 from './ktx2/cassette2-body-flat.ktx2?url'
import ktx3 from './ktx2/cassette3-body-flat.ktx2?url'
import ktx4 from './ktx2/cassette4-body-flat.ktx2?url'
import ktx5 from './ktx2/cassette5-body-flat.ktx2?url'
import ktx6 from './ktx2/cassette6-body-flat.ktx2?url'
import ktx7 from './ktx2/cassette7-body-flat.ktx2?url'
import ktx8 from './ktx2/cassette8-body-flat.ktx2?url'

/** Body artwork (its webp URL, as in genreBodyMap) → the KTX2 copy the 3D tapes put on the GPU. */
export const bodyArtKtx2: Record<string, string> = {
  [body1]: ktx1, [body2]: ktx2, [body3]: ktx3, [body4]: ktx4,
  [body5]: ktx5, [body6]: ktx6, [body7]: ktx7, [body8]: ktx8,
}
