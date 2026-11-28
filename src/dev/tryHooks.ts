import { fetchDemoTapes } from '../services/demoTapes'

/**
 * DEV ONLY — `window.__kassetteTry`, console handles for checking try-it mode
 * in a signed-out browser. main.tsx imports this behind `import.meta.env.DEV`.
 */
const hooks = { fetchDemoTapes }

declare global {
  interface Window { __kassetteTry?: typeof hooks }
}

window.__kassetteTry = hooks
