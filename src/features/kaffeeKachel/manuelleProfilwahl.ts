import type { DecaidWorkflowPatch } from '../../api/decaid/types.ts'
import { setWorkflow } from '../newCoffee/newCoffeeApi.ts'
import { nutzerWahl } from './kaffeeSyncApi.ts'
import { neueProfilwahl, profilwahlSchreiben, pruefeProfilwahl } from './profilwahlSitzung.ts'

async function pluginAbstimmen(wahl: number) {
  let result = await nutzerWahl()
  pruefeProfilwahl(wahl)
  if (!result.ok && result.status === 503) {
    await new Promise<void>(resolve => setTimeout(resolve, 150))
    pruefeProfilwahl(wahl)
    result = await nutzerWahl()
  }
  // Older, disconnected or still starting plugins must not block profile selection.
  if (!result.ok && (result.status === 404 || result.status === null || result.status === 503)) {
    console.warn('Manual profile selection continues without plugin coordination', { status: result.status })
    return
  }
  if (!result.ok || result.eingereiht) throw new Error('Manual profile selection was not coordinated')
}

/** Also used when the active profile is only refreshed, preserving its unsaved recipe. */
export function bestaetigeManuelleProfilwahl() {
  const wahl = neueProfilwahl()
  return profilwahlSchreiben(wahl, () => pluginAbstimmen(wahl))
}

/** Shared by Home and Library through useBrewingData.selectProfile. */
export function manuelleProfilwahl(patch: DecaidWorkflowPatch) {
  const wahl = neueProfilwahl()
  return profilwahlSchreiben(wahl, async () => {
    await pluginAbstimmen(wahl)
    pruefeProfilwahl(wahl)
    return setWorkflow(patch)
  })
}
