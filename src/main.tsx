import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import authLogo from './assets/auth/auth-logo.svg'
import authBg from './assets/auth/auth-background.webp'

// Warm the loading-screen-critical assets at the earliest JS moment. The
// post-auth LoadingScreen mounts before its own asset preloader can help it
// (chicken-and-egg). Fetching here — on every load, including the pre-auth
// visit — means the post-connect reload gets them straight from HTTP cache:
// the concrete background, the wordmark (the 3D tape's logo texture) and the
// lazy 3D-tape chunk (three.js).
for (const url of [authLogo, authBg]) {
  new Image().src = url
}
void import('./components/LoadingTape3D')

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
