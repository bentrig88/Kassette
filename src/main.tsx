import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import authLogo from './assets/auth/auth-logo.svg'
import authBg from './assets/auth/auth-background.webp'
import { getDeveloperToken } from './services/developerToken'

// Warm the loading-screen-critical assets at the earliest JS moment. The
// post-auth LoadingScreen mounts before its own asset preloader can help it
// (chicken-and-egg). Fetching here — on every load, including the pre-auth
// visit — means the post-connect reload gets them straight from HTTP cache:
// the concrete background, the wordmark (the 3D tape's logo texture) and the
// lazy 3D chunks (three.js + loading tape, sign-in hero, genre carousel, bay).
for (const url of [authLogo, authBg]) {
  new Image().src = url
}
void import('./components/LoadingTape3D')
void import('./components/AuthHero3D')
void import('./components/CarouselTapes3D')
void import('./components/BayTape3D')
void import('./components/FlightTape3D')
// Fetch the developer token now, alongside MusicKit's script, so it's ready
// when MusicKit is configured. A rejection here is retried by the next caller.
void getDeveloperToken().catch(() => {})

// DEV ONLY: `window.__kassetteTry` console handles for checking try-it mode.
if (import.meta.env.DEV) { void import('./dev/tryHooks'); void import('./dev/tapeHooks') }

const root = createRoot(document.getElementById('root')!)

// DEV ONLY: `/?tape-preview` shows the loading screen without signing in;
// `/?auth-preview` shows the sign-in screen without signing out;
// `/?player-preview` shows the carousel + player with sample cassettes.
// `import.meta.env.DEV` is a literal `false` in production builds, so this
// branch (and the TapePreview chunk) is dropped entirely.
const params = new URLSearchParams(window.location.search)
if (import.meta.env.DEV && params.has('player-preview')) {
  import('./dev/PlayerPreview').then(({ PlayerPreview }) => {
    root.render(
      <StrictMode>
        <PlayerPreview />
      </StrictMode>,
    )
  })
} else if (import.meta.env.DEV && params.has('auth-preview')) {
  import('./dev/AuthPreview').then(({ AuthPreview }) => {
    root.render(
      <StrictMode>
        <AuthPreview />
      </StrictMode>,
    )
  })
} else if (import.meta.env.DEV && params.has('tape-preview')) {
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
