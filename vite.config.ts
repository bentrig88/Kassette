import { readFileSync } from 'node:fs'
import { defineConfig, loadEnv } from 'vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { tokenResponse } from './api/token.ts'
import type { TokenConfig } from './api/token.ts'

/**
 * DEV ONLY: `/api/token` on `npm run dev`, as Vercel serves it in production,
 * signed with the .p8 on this machine (APPLE_MUSIC_PRIVATE_KEY_PATH in
 * .env.local). Not configured → 503, and the app falls back to the baked
 * token. No origin claim (Apple doesn't say loopback origins are accepted),
 * and never cached, so env changes show up at once.
 */
function devTokenRoute(env: Record<string, string>): Plugin {
  function config(): TokenConfig | null {
    const keyId = env.APPLE_MUSIC_KEY_ID?.trim()
    const teamId = env.APPLE_MUSIC_TEAM_ID?.trim()
    const keyPath = env.APPLE_MUSIC_PRIVATE_KEY_PATH?.trim()
    if (!keyId || !teamId || !keyPath) return null
    try {
      return { keyId, teamId, privateKey: readFileSync(keyPath, 'utf8') }
    } catch {
      return null
    }
  }
  return {
    name: 'kassette-dev-token-route',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/token', async (_req, res) => {
        const response = tokenResponse(config(), undefined, Date.now())
        res.statusCode = response.status
        response.headers.forEach((value, name) => res.setHeader(name, value))
        res.setHeader('Cache-Control', 'no-store')
        res.end(await response.text())
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react(), devTokenRoute(loadEnv(mode, process.cwd(), ''))],
  server: {
    // Vite's defaults plus the MusicKit private key (*.p8): the dev server
    // otherwise serves any file in the project, and every token's `kid` names it.
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '*.p8'] },
  },
  resolve: {
    alias: {
      'lottie-web': 'lottie-web/build/player/lottie_light.min.js',
    },
  },
  // KTX2Loader finds its Basis transcoder next to itself (new URL(…,
  // import.meta.url)): pre-bundled into .vite/deps that path would 404 in dev.
  // The build emits the transcoder as hashed assets on its own.
  optimizeDeps: { exclude: ['three/examples/jsm/loaders/KTX2Loader.js'] },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom'],
          'vendor-framer': ['framer-motion'],
          'vendor-lottie': ['lottie-react'],
          'vendor-zustand': ['zustand'],
          // Only ever imported by the lazy 3D chunks (loading tape, sign-in hero),
          // so it stays out of the entry bundle; named so it isn't called after
          // whichever shared module Rollup happens to pick.
          'vendor-three': ['three', '@react-three/fiber'],
        },
      },
    },
  },
}))
