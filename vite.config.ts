import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      'lottie-web': 'lottie-web/build/player/lottie_light.min.js',
    },
  },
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
})
