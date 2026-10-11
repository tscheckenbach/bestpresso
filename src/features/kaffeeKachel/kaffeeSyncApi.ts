// Thin wrappers around the kaffee-sync plugin endpoints (spec §6/§7). The plugin is the only place that
// writes to the tablet; the skin only calls these endpoints.
//
// Ruling R-S1: plugin errors carry their text in the body field `fehler`, which `callPluginEndpoint`
// (api/decaid/client.ts) drops because it reads only `message`/`error`. So this module posts itself, with the
// same URL scheme as `callPluginEndpoint`, and returns `{ok:false, fehler}` instead of throwing.
// `resolveApiBase()` also keeps the module importable under plain Node for the unit tests.
import { resolveApiBase } from '../newCoffee/newCoffeeApi.ts'
import { neueProfilwahl, ProfilwahlUeberholt, profilwahlSchreiben } from './profilwahlSitzung.ts'

export const KAFFEE_SYNC_PLUGIN_ID = 'kaffee-sync.reaplugin'

/** Plugin error codes the tile reacts to (German, without umlauts, as the plugin sends them). */
export const SYNC_FEHLER = {
  profilNichtGefunden: 'profil nicht gefunden',
  kaffeeOhneProfil: 'kaffee ohne profil',
  optionUnbekannt: 'option unbekannt',
  optionVeraltet: 'option veraltet',
  optionBereitsAngewandt: 'option bereits angewandt',
  wahlUeberholt: 'wahl ueberholt',
  laeuft: 'laeuft',
  ausgangVoll: 'ausgang voll',
  speicherNochNichtGelesen: 'speicher noch nicht gelesen',
  chargeUnbekannt: 'charge unbekannt',
  chargeNichtGefunden: 'charge nicht gefunden',
  bohneNichtGefunden: 'bohne nicht gefunden',
  artUngueltig: 'art ungueltig',
  analyseLaeuft: 'analyse laeuft',
  schonGeoeffnet: 'schon geoeffnet',
  dienstNichtErreichbar: 'dienst nicht erreichbar',
  /** Skin-side: the request never got an answer (offline, timeout, tablet service down). */
  netz: 'netzfehler',
} as const

/** The plugin rewrites the workflow and may resolve the profile by title; give it room, but never hang. */
const TIMEOUT_MS = 20000

export type SyncDaten = Record<string, unknown>

export type SyncErgebnis =
  | { ok: true; status: number; eingereiht: boolean; daten: SyncDaten }
  | { ok: false; status: number | null; fehler: string; daten?: SyncDaten }

export interface ProfilGespeichertBody {
  decaid_profil_id_alt: string
  decaid_profil_id_neu: string
  /** Must carry the old `title`, otherwise the plugin cannot follow a rename (T1-E5). */
  profil_vorher: { title: string; [key: string]: unknown }
  profil_nachher: Record<string, unknown>
  grund?: string
}

export interface NeueSorteBody {
  decaid_bean_id: string
  profil_titel: string
  decaid_profil_id: string
  eltern_profil_id?: string | null
  dosis_g: number
  ertrag_g: number
  profil_vorher?: Record<string, unknown> | null
  profil_nachher: Record<string, unknown>
}

const istObjekt = (wert: unknown): wert is SyncDaten => typeof wert === 'object' && wert !== null && !Array.isArray(wert)

async function koerperLesen(response: Response): Promise<SyncDaten | null> {
  try {
    const text = await response.text()
    if (!text.trim()) return null
    const wert: unknown = JSON.parse(text)
    return istObjekt(wert) ? wert : null
  } catch {
    return null
  }
}

function fehlerText(status: number, daten: SyncDaten | null) {
  for (const feld of ['fehler', 'message', 'error'] as const) {
    const wert = daten?.[feld]
    if (typeof wert === 'string' && wert.trim()) return wert
  }
  return `http ${status}`
}

async function senden(endpoint: string, body: SyncDaten, timeoutMs = TIMEOUT_MS): Promise<SyncErgebnis> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let response: Response
  try {
    response = await fetch(`${resolveApiBase()}/plugins/${encodeURIComponent(KAFFEE_SYNC_PLUGIN_ID)}/${encodeURIComponent(endpoint)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
  } catch {
    clearTimeout(timer)
    return { ok: false, status: null, fehler: SYNC_FEHLER.netz }
  }
  const daten = await koerperLesen(response)
  clearTimeout(timer)
  // A 2xx means the plugin acted; an empty or non-JSON success body must not be reported as a failure.
  if (response.ok) return { ok: true, status: response.status, eingereiht: daten?.eingereiht === true, daten: daten ?? {} }
  return daten
    ? { ok: false, status: response.status, fehler: fehlerText(response.status, daten), daten }
    : { ok: false, status: response.status, fehler: fehlerText(response.status, null) }
}

async function wahlSenden(wahl: number, endpoint: string, body: SyncDaten): Promise<SyncErgebnis> {
  try {
    return await profilwahlSchreiben(wahl, () => senden(endpoint, body))
  } catch (error) {
    if (error instanceof ProfilwahlUeberholt) return { ok: false, status: 409, fehler: SYNC_FEHLER.wahlUeberholt }
    throw error
  }
}

/** Tap on a batch (no title: the coffee's default) or on a profile from the "Profil" choice (with title). */
export const kachelWaehlen = (decaidBatchId: string, profilTitel?: string, wahl = neueProfilwahl()) =>
  wahlSenden(wahl, 'kachel-waehlen', profilTitel === undefined ? { decaid_batch_id: decaidBatchId } : { decaid_batch_id: decaidBatchId, profil_titel: profilTitel })

export const alsStandard = (decaidBeanId: string, profilTitel: string, grund?: string) =>
  senden('als-standard', grund === undefined ? { decaid_bean_id: decaidBeanId, profil_titel: profilTitel } : { decaid_bean_id: decaidBeanId, profil_titel: profilTitel, grund })

export const optionAnwenden = (analyseId: number | string, optionNr: number, wahl = neueProfilwahl()) =>
  wahlSenden(wahl, 'option-anwenden', { analyse_id: analyseId, option_nr: optionNr })

export const profilGespeichert = (body: ProfilGespeichertBody) => senden('profil-gespeichert', { ...body })

export const neueSorte = (body: NeueSorteBody) => senden('neue-sorte', { ...body })

export const chargeOeffnen = (decaidBatchId: string, datum?: string) =>
  senden('charge-oeffnen', datum === undefined ? { decaid_batch_id: decaidBatchId } : { decaid_batch_id: decaidBatchId, datum })

/** R-S9: POST with the charge id returned by charge-oeffnen, not the Decaid batch id. */
export const oeffnenStatus = (chargeId: number | string) => senden('oeffnen-status', { charge_id: chargeId })

/** Cancels automatic opening selections and drains already running plugin workflow writes. */
export const nutzerWahl = () => senden('nutzer-wahl', {}, 1000)

export const kaffeeSyncApi = { kachelWaehlen, alsStandard, optionAnwenden, profilGespeichert, neueSorte, chargeOeffnen, oeffnenStatus }
export type KaffeeSyncApi = typeof kaffeeSyncApi
