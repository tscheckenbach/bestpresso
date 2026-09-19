import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { applyBestpressoPreferences, migrateLegacyScreensaverBrightness } from './features/settings/bestpressoPreferences.ts'

migrateLegacyScreensaverBrightness()
applyBestpressoPreferences()
void import('./features/settings/preferencesMirror.ts').then(({ bootPreferencesMirror }) => bootPreferencesMirror())

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
