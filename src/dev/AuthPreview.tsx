import { AuthScreen } from '../components/AuthScreen'
import { VhsOverlay } from '../components/VhsOverlay'
import { VhsDebug } from '../components/VhsDebug'
import { useVhsParams } from '../hooks/useVhsParams'

/**
 * DEV ONLY — `http://localhost:5173/?auth-preview`
 *
 * The sign-in screen without signing out (the app only shows it to signed-out
 * users), with the same VHS overlay + tuning panel as the real one. Don't
 * click Connect here: it really starts Apple Music authorization. main.tsx
 * only imports this behind `import.meta.env.DEV`.
 */
export function AuthPreview() {
  const { vals, set } = useVhsParams()
  return (
    <>
      <AuthScreen vhs={vals} onTry={() => {}} />
      <VhsOverlay animate />
      <VhsDebug vals={vals} onChange={set} />
    </>
  )
}
