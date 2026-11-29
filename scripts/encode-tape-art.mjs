/**
 * GPU-compresses the 8 genre tape artworks for the 3D tapes: each
 * `src/assets/tapes/cassette*-body-flat.webp` → `src/assets/tapes/ktx2/<same>.ktx2`
 * (KTX2, Basis Universal UASTC + Zstandard, mipmaps, sRGB, Y-flipped to match
 * three's flipY convention for the webp texture it replaces). The transcoder
 * that decodes them in the browser comes with three (KTX2Loader bundles it).
 *
 * On the GPU an artwork transcodes to a 1-byte-per-pixel format with alpha
 * (BC7 / ASTC 4×4 / ETC2 EAC): ~1 MB with mipmaps instead of ~4 MB as RGBA.
 * The webp stays: the 2D tapes show it and genreLooks measures the shell
 * (outline, holes) from its alpha.
 *
 * Run after changing an artwork: npm run encode:tape-art
 * Needs macOS `sips` (webp → png) and the devDependencies ktx2-encoder + pngjs.
 * `--etc1s` writes ETC1S versions to the OS temp dir instead (size comparison only).
 */
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { encodeToKTX2 } from 'ktx2-encoder'
import pngjs from 'pngjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const ART = join(ROOT, 'src/assets/tapes')
const ETC1S = process.argv.includes('--etc1s')
const OUT = ETC1S ? join(tmpdir(), 'kassette-ktx2-etc1s') : join(ART, 'ktx2')
// Block-compressed formats work in 4×4 blocks: the artworks are 1115 wide, so
// resample to the next multiple of 4 (0.09% wider — invisible; the UVs are 0–1).
const W = 1116, H = 700

const decode = async (buffer) => {
  const png = pngjs.PNG.sync.read(Buffer.from(buffer))
  return { width: png.width, height: png.height, data: new Uint8Array(png.data) }
}

mkdirSync(OUT, { recursive: true })
const tmp = join(tmpdir(), 'kassette-tape-art.png')
const files = readdirSync(ART).filter((f) => /^cassette\d*-body-flat\.webp$/.test(f)).sort()
let before = 0, after = 0
for (const f of files) {
  execFileSync('sips', ['-s', 'format', 'png', '-z', String(H), String(W), join(ART, f), '--out', tmp], { stdio: 'ignore' })
  const ktx2 = await encodeToKTX2(new Uint8Array(readFileSync(tmp)), {
    imageDecoder: decode,
    isKTX2File: true,
    generateMipmap: true,
    isPerceptual: true,
    isSetKTX2SRGBTransferFunc: true,
    isYFlip: true,
    ...(ETC1S
      ? { isUASTC: false, qualityLevel: 255, compressionLevel: 2 }
      : { isUASTC: true, uastcLDRQualityLevel: 2, needSupercompression: true, enableRDO: true, rdoQualityLevel: 1 }),
  })
  const out = join(OUT, basename(f, '.webp') + '.ktx2')
  writeFileSync(out, ktx2)
  before += statSync(join(ART, f)).size
  after += ktx2.byteLength
  console.log(`${f}: ${(statSync(join(ART, f)).size / 1024).toFixed(0)} KB webp → ${(ktx2.byteLength / 1024).toFixed(0)} KB ktx2`)
}
console.log(`total: ${(before / 1024).toFixed(0)} KB webp, ${(after / 1024).toFixed(0)} KB ktx2 → ${OUT}`)

