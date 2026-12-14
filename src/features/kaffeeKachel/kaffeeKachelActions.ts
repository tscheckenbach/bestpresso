// Handler logic of the coffee tile, kept out of the component so it can be tested under plain node:test.
// Every tap goes through the kaffee-sync plugin (the only writer on the tablet); the skin itself never sets
// workflow, profile or grinder setting.
import { formatDecimal, t } from '../../i18n/index.ts'
import type { Bean, BeanBatch } from '../newCoffee/newCoffeeTypes.ts'
import { kachelZeilen, spiegelNormalisieren, type KachelOption, type KachelOptionen, type KachelProfil, type KachelZeile, type ProfilSpiegel } from './kaffeeKachelData.ts'
import { SYNC_FEHLER, type KaffeeSyncApi, type SyncErgebnis } from './kaffeeSyncApi.ts'
import { bereiteChargen, hinweisKey } from './bereit.ts'
import type { BereitZeile, OeffnenStand } from './bereit.ts'
import { aktuelleProfilwahl, neueProfilwahl } from './profilwahlSitzung.ts'

export type MeldungTon = 'erfolg' | 'hinweis' | 'fehler'

export type Meldung =
  | { ton: MeldungTon; key: 'kaffeeKachel.meldung.gewaehlt' | 'kaffeeKachel.meldung.standardGesetzt' | 'kaffeeKachel.meldung.optionAngewandt'; titel: string }
  | { ton: MeldungTon; key: NonNullable<ReturnType<typeof hinweisKey>>; kaffee: string }
  | {
    ton: MeldungTon
    key: 'kaffeeKachel.meldung.vorgemerkt' | 'kaffeeKachel.meldung.profilNichtGefunden' | 'kaffeeKachel.meldung.kaffeeOhneProfil'
      | 'kaffeeKachel.meldung.optionVeraltet' | 'kaffeeKachel.meldung.optionBereitsAngewandt' | 'kaffeeKachel.meldung.optionUnbekannt'
      | 'kaffeeKachel.meldung.laeuft' | 'kaffeeKachel.meldung.ausgangVoll' | 'kaffeeKachel.meldung.fehler'
      | 'kaffeeKachel.meldung.wahlUeberholt'
      | 'kaffeeKachel.meldung.bohneNichtGefunden' | 'kaffeeKachel.bereit.analyseLaeuft'
      | 'kaffeeKachel.meldung.netz' | 'kaffeeKachel.meldung.speicherNochNichtGelesen'
      | 'kaffeeKachel.meldung.gewaehltOhneTitel' | 'kaffeeKachel.meldung.wiederholen' | 'kaffeeKachel.loadError'
      | 'kaffeeKachel.bereit.chargeUnbekannt' | 'kaffeeKachel.bereit.schonGeoeffnet' | 'kaffeeKachel.bereit.dienstNichtErreichbar'
  }

export interface AktionsErgebnis {
  meldung: Meldung
  /** Analysis id (as string) the tile hides locally because it was applied (T1-E12, R-S5). */
  ausblenden?: string
}

export function meldungText(meldung: Meldung): string {
  if ('titel' in meldung) return t(meldung.key, { title: meldung.titel })
  if ('kaffee' in meldung) return `${meldung.kaffee}: ${t(meldung.key)}`
  return t(meldung.key)
}

export function oeffnenMeldung(stand: OeffnenStand): Meldung | null {
  if (stand.zustand === 'fehler' && !stand.angenommen) return null
  const key = hinweisKey(stand)
  if (!key || stand.zustand === 'berechnet') return null
  return { ton: stand.zustand === 'fertig' ? 'erfolg' : stand.zustand === 'fehler' ? 'fehler' : 'hinweis',
    key, kaffee: stand.zeile.kaffee }
}

/** Only opening feedback waits for a visible panel; existing action timers retain their behavior. */
export function meldungDarfAblaufen(meldung: Meldung | null, panelOffen: boolean): boolean {
  return meldung !== null && (!('kaffee' in meldung) || panelOffen)
}

/** All tile actions share the mapping; raw plugin/Decaid text is never rendered. */
function fehlerMeldung(ergebnis: Extract<SyncErgebnis, { ok: false }>): Meldung {
  switch (ergebnis.fehler) {
    case SYNC_FEHLER.profilNichtGefunden: return { ton: 'hinweis', key: 'kaffeeKachel.meldung.profilNichtGefunden' }
    case SYNC_FEHLER.kaffeeOhneProfil: return { ton: 'hinweis', key: 'kaffeeKachel.meldung.kaffeeOhneProfil' }
    case SYNC_FEHLER.optionVeraltet: return { ton: 'hinweis', key: 'kaffeeKachel.meldung.optionVeraltet' }
    case SYNC_FEHLER.wahlUeberholt: return { ton: 'hinweis', key: 'kaffeeKachel.meldung.wahlUeberholt' }
    case SYNC_FEHLER.optionBereitsAngewandt: return { ton: 'hinweis', key: 'kaffeeKachel.meldung.optionBereitsAngewandt' }
    case SYNC_FEHLER.artUngueltig:
    case SYNC_FEHLER.optionUnbekannt: return { ton: 'hinweis', key: 'kaffeeKachel.meldung.optionUnbekannt' }
    case SYNC_FEHLER.laeuft: return { ton: 'hinweis', key: 'kaffeeKachel.meldung.laeuft' }
    case SYNC_FEHLER.ausgangVoll: return { ton: 'fehler', key: 'kaffeeKachel.meldung.ausgangVoll' }
    case SYNC_FEHLER.speicherNochNichtGelesen: return { ton: 'hinweis', key: 'kaffeeKachel.meldung.speicherNochNichtGelesen' }
    case SYNC_FEHLER.netz: return { ton: 'fehler', key: 'kaffeeKachel.meldung.netz' }
    case SYNC_FEHLER.bohneNichtGefunden: return { ton: 'hinweis', key: 'kaffeeKachel.meldung.bohneNichtGefunden' }
    case SYNC_FEHLER.analyseLaeuft: return { ton: 'hinweis', key: 'kaffeeKachel.bereit.analyseLaeuft' }
    case SYNC_FEHLER.chargeNichtGefunden:
    case SYNC_FEHLER.chargeUnbekannt: return { ton: 'hinweis', key: 'kaffeeKachel.bereit.chargeUnbekannt' }
    case SYNC_FEHLER.schonGeoeffnet: return { ton: 'hinweis', key: 'kaffeeKachel.bereit.schonGeoeffnet' }
    case SYNC_FEHLER.dienstNichtErreichbar: return { ton: 'fehler', key: 'kaffeeKachel.bereit.dienstNichtErreichbar' }
    default:
      console.warn('Coffee tile action failed', ergebnis.fehler)
      return { ton: 'fehler', key: 'kaffeeKachel.meldung.fehler' }
  }
}

export function ladefehlerMeldung(error: unknown): Meldung {
  console.warn('Coffee tile loading failed', error)
  return { ton: 'fehler', key: 'kaffeeKachel.loadError' }
}
const vorgemerkt: Meldung = { ton: 'hinweis', key: 'kaffeeKachel.meldung.vorgemerkt' }

function waehlenErgebnis(ergebnis: SyncErgebnis, titel: string | undefined): AktionsErgebnis {
  if (ergebnis.ok) {
    if (ergebnis.eingereiht) return { meldung: vorgemerkt }
    const gesetzt = typeof ergebnis.daten.profil_titel === 'string' && ergebnis.daten.profil_titel.trim() ? ergebnis.daten.profil_titel : titel
    return { meldung: gesetzt?.trim()
      ? { ton: 'erfolg', key: 'kaffeeKachel.meldung.gewaehlt', titel: gesetzt }
      : { ton: 'erfolg', key: 'kaffeeKachel.meldung.gewaehltOhneTitel' } }
  }
  if (titel === undefined && ergebnis.fehler === SYNC_FEHLER.profilNichtGefunden && ergebnis.daten?.profil_titel == null) {
    return { meldung: { ton: 'hinweis', key: 'kaffeeKachel.meldung.kaffeeOhneProfil' } }
  }
  return { meldung: fehlerMeldung(ergebnis) }
}

/** Tap on a row: set this batch with its coffee's default profile. */
export async function chargeWaehlen(api: KaffeeSyncApi, zeile: KachelZeile): Promise<AktionsErgebnis> {
  return waehlenErgebnis(await api.kachelWaehlen(zeile.decaidBatchId), zeile.default?.titel)
}

/** Only alternatives carry a title, so choosing the default never records `alternative_probiert`. */
export async function profilWaehlen(api: KaffeeSyncApi, zeile: KachelZeile, titel: string): Promise<AktionsErgebnis> {
  if (titel === zeile.default?.titel) return chargeWaehlen(api, zeile)
  return waehlenErgebnis(await api.kachelWaehlen(zeile.decaidBatchId, titel), titel)
}

/** "★ als Standard" next to an alternative. */
export async function standardSetzen(api: KaffeeSyncApi, zeile: KachelZeile, titel: string): Promise<AktionsErgebnis> {
  const ergebnis = await api.alsStandard(zeile.decaidBeanId, titel)
  if (ergebnis.ok) return { meldung: ergebnis.eingereiht ? vorgemerkt : { ton: 'erfolg', key: 'kaffeeKachel.meldung.standardGesetzt', titel } }
  return { meldung: fehlerMeldung(ergebnis) }
}

/** Tap on a suggestion of the advice. */
export async function optionWaehlen(api: KaffeeSyncApi, zeile: KachelZeile, option: KachelOption): Promise<AktionsErgebnis> {
  if (!zeile.optionen) return { meldung: { ton: 'hinweis', key: 'kaffeeKachel.meldung.optionUnbekannt' } }
  const wahl = option.art === 'wiederholen' ? aktuelleProfilwahl() : neueProfilwahl()
  // Establish the row's coffee and the advice's working profile before changing global settings.
  // Repeating is a tablet no-op and must not switch coffee or profile.
  if (option.art !== 'wiederholen') {
    const titel = option.profilTitel ?? zeile.default?.titel
    const auswahl = await api.kachelWaehlen(zeile.decaidBatchId, titel === zeile.default?.titel ? undefined : titel, wahl)
    if (!auswahl.ok || auswahl.eingereiht) return waehlenErgebnis(auswahl, titel)
  }
  const analyse = String(zeile.optionen.analyseId)
  const ergebnis = await api.optionAnwenden(zeile.optionen.analyseId, option.nr, wahl)
  // Once applied (or queued) the analysis must not be offered again, or a second tap would re-apply it.
  if (ergebnis.ok) return {
    meldung: option.art === 'wiederholen'
      ? { ton: ergebnis.eingereiht ? 'hinweis' : 'erfolg', key: 'kaffeeKachel.meldung.wiederholen' }
      : ergebnis.eingereiht ? vorgemerkt : { ton: 'erfolg', key: 'kaffeeKachel.meldung.optionAngewandt', titel: option.titelKurz },
    ausblenden: analyse,
  }
  return { meldung: fehlerMeldung(ergebnis), ...(ergebnis.fehler === SYNC_FEHLER.optionBereitsAngewandt ? { ausblenden: analyse } : {}) }
}

export type BannerKey = 'kaffeeKachel.banner.pausiert' | 'kaffeeKachel.banner.warnung'

export function bannerKeys(claude: ProfilSpiegel['claude'] | undefined): BannerKey[] {
  const keys: BannerKey[] = []
  if (claude?.pausiert === true) keys.push('kaffeeKachel.banner.pausiert')
  if (claude?.warnung === true) keys.push('kaffeeKachel.banner.warnung')
  return keys
}

/** Repeat advice has a local title; other supported kinds retain their service title. */
export function optionAnzeige(option: KachelOption): { titelKey: 'kaffeeKachel.option.wiederholen' | null; titel: string; begruendung: string | null } {
  const titelKey = option.art === 'wiederholen' ? 'kaffeeKachel.option.wiederholen' : null
  return { titelKey, titel: titelKey ? t(titelKey) : option.titelKurz, begruendung: option.begruendung }
}

/** The row's options unless their analysis was applied locally and is still mirrored. */
export function sichtbareOptionen(zeile: KachelZeile, ausgeblendet: ReadonlySet<string>): KachelOptionen | null {
  return zeile.optionen && !ausgeblendet.has(String(zeile.optionen.analyseId)) ? zeile.optionen : null
}

/** Forgets hidden analyses the mirror no longer carries (it dropped them or moved on to a new analysis). */
export function ausblendenBereinigen(ausgeblendet: ReadonlySet<string>, zeilen: KachelZeile[]): Set<string> {
  const gespiegelt = new Set(zeilen.flatMap((zeile) => zeile.optionen ? [String(zeile.optionen.analyseId)] : []))
  return new Set([...ausgeblendet].filter((analyse) => gespiegelt.has(analyse)))
}

const gramm = (wert: number) => t('kaffeeKachel.grams', { value: formatDecimal(wert, Number.isInteger(wert) ? 0 : 1) })

/** "18 g → 36 g"; a missing side shows a dash, nothing at all when both are unknown. */
export function dosisErtragText(profil: KachelProfil | null): string | null {
  if (!profil || (profil.dosis_g === null && profil.ertrag_g === null)) return null
  return t('kaffeeKachel.doseYield', { dose: profil.dosis_g === null ? '–' : gramm(profil.dosis_g), yield: profil.ertrag_g === null ? '–' : gramm(profil.ertrag_g) })
}

/** Confidence (only when the advice gave one, R-S5) and the expected effect of a suggestion. */
export function optionDetails(option: KachelOption): string[] {
  const details: string[] = []
  if (option.konfidenz !== null) details.push(t('kaffeeKachel.option.confidence', { percent: String(Math.round(option.konfidenz * 100)) }))
  const erwartung = option.erwartung
  if (erwartung?.zeit_s !== null && erwartung?.zeit_s !== undefined) details.push(t('kaffeeKachel.option.time', { seconds: formatDecimal(erwartung.zeit_s, 0) }))
  if (erwartung?.ey !== null && erwartung?.ey !== undefined) details.push(t('kaffeeKachel.option.ey', { ey: formatDecimal(erwartung.ey, Number.isInteger(erwartung.ey) ? 0 : 1) }))
  if (erwartung?.geschmack) details.push(erwartung.geschmack)
  return details
}

export interface KachelQuellen {
  listBeanBatches: () => Promise<BeanBatch[]>
  listBeans: () => Promise<Bean[]>
  leseSpiegel: (key: string) => Promise<unknown>
}

export interface KachelStand {
  zeilen: KachelZeile[]
  bereit: BereitZeile[]
  claude: ProfilSpiegel['claude']
  /** False when the mirror could not be read; hidden analyses must then not be forgotten. */
  spiegelGelesen: boolean
}

/** Mirror key in the Decaid store namespace `kaffee` (`store/kaffee/profile`). */
export const SPIEGEL_KEY = 'profile'

/**
 * Batches and beans are required (a failure rejects); the mirror is optional - without it the rows still show,
 * just without default, alternatives and suggestions.
 */
export async function kachelLaden(quellen: KachelQuellen, jetzt: Date): Promise<KachelStand> {
  const [batches, beans, roh] = await Promise.all([
    quellen.listBeanBatches(),
    quellen.listBeans(),
    quellen.leseSpiegel(SPIEGEL_KEY).then((wert) => ({ gelesen: true, wert }), () => ({ gelesen: false, wert: undefined })),
  ])
  const spiegel = spiegelNormalisieren(roh.wert)
  return {
    zeilen: kachelZeilen(batches, beans, spiegel, jetzt),
    bereit: bereiteChargen(batches, beans, jetzt),
    claude: spiegel?.claude ?? { pausiert: false, warnung: false },
    spiegelGelesen: roh.gelesen,
  }
}

export const AKTUALISIERUNG_MS = 60000

export interface AktualisierungsUmgebung {
  setInterval: (fn: () => void, ms: number) => number
  clearInterval: (id: number) => void
  sichtbar: () => boolean
  /** Subscribes to page visibility changes; returns the unsubscribe function. */
  beiSichtbarkeit: (fn: () => void) => () => void
}

export function browserUmgebung(): AktualisierungsUmgebung {
  return {
    setInterval: (fn, ms) => window.setInterval(fn, ms),
    clearInterval: (id) => window.clearInterval(id),
    sichtbar: () => document.visibilityState === 'visible',
    beiSichtbarkeit: (fn) => {
      document.addEventListener('visibilitychange', fn)
      return () => document.removeEventListener('visibilitychange', fn)
    },
  }
}

/**
 * R-S6: reload every 60 s while the tile is mounted and the page is visible; when the page becomes visible
 * again it catches up once. Returns the cleanup for unmount.
 */
export function automatischAktualisieren(laden: () => void, umgebung: AktualisierungsUmgebung = browserUmgebung()): () => void {
  const id = umgebung.setInterval(() => { if (umgebung.sichtbar()) laden() }, AKTUALISIERUNG_MS)
  const abmelden = umgebung.beiSichtbarkeit(() => { if (umgebung.sichtbar()) laden() })
  return () => {
    umgebung.clearInterval(id)
    abmelden()
  }
}
