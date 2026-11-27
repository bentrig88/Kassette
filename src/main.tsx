import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { imgLeftReelTape, imgRightReelTape } from './assets/tapes/cassetteAssets'
import loadingTapeBody from './assets/tapes/cassette0-body-flat.webp'
import authLogo from './assets/auth/auth-logo.svg'
import authBg from './assets/auth/auth-background.webp'

// Warm the loading-screen-critical images at the earliest JS moment. The
// post-auth LoadingScreen mounts before its own asset preloader can help it
// (chicken-and-egg), so over a real network its tape pops in late. Fetching
// here — on every load, including the pre-auth visit — means the post-connect
// reload paints the loading tape straight from HTTP cache.
for (const url of [loadingTapeBody, imgLeftReelTape, imgRightReelTape, authLogo, authBg]) {
  new Image().src = url
}

// EXPERIMENT: warm the lazy 3D-tape chunk when the dev toggle is on, so it is
// usually ready by the time the post-auth loading screen mounts.
try {
  if (localStorage.getItem('kassette-dbg-tape3d') === '1') void import('./components/LoadingTape3D')
} catch { /* storage blocked */ }

const root = createRoot(document.getElementById('root')!)

// DEV ONLY: `/?tape-preview` shows the loading screen without signing in.
// `import.meta.env.DEV` is a literal `false` in production builds, so this
// branch (and the TapePreview chunk) is dropped entirely.
if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('tape-preview')) {
  import('./dev/TapePreview').then(({ TapePreview }) => {
    root.render(
      <StrictMode>
        <TapePreview />
      </StrictMode>,
    )
  })
} else {
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
