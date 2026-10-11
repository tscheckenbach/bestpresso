import type { DecaidWorkflowPatch } from '../../api/decaid/types.ts'
import { setWorkflow } from '../newCoffee/newCoffeeApi.ts'
import { nutzerWahl } from './kaffeeSyncApi.ts'

/** Also used when the active profile is only refreshed, preserving its unsaved recipe. */
export async function bestaetigeManuelleProfilwahl() {
  const result = await nutzerWahl()
  if (!result.ok || result.eingereiht) throw new Error('Manual profile selection was not coordinated')
}

/** Shared by Home and Library through useBrewingData.selectProfile. */
export async function manuelleProfilwahl(patch: DecaidWorkflowPatch) {
  await bestaetigeManuelleProfilwahl()
  return setWorkflow(patch)
}
