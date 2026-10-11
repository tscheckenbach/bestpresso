// Handler logic of the coffee tile, kept out of the component so it can be tested under plain node:test.
// Every tap goes through the kaffee-sync plugin (the only writer on the tablet); the skin itself never sets
// workflow, profile or grinder setting.
import { formatDecimal, t } from '../../i18n/index.ts'
import type { Bean, BeanBatch } from '../newCoffee/newCoffeeTypes.ts'
import { kachelZeilen, spiegelNormalisieren, type KachelOption, type KachelOptionen, type KachelProfil, type KachelZeile, type ProfilSpiegel } from './kaffeeKachelData.ts'
import { SYNC_FEHLER, type KaffeeSyncApi, type SyncErgebnis } from './kaffeeSyncApi.ts'
import { bereiteChargen } from './bereit.ts'
import type { BereitZeile } from './bereit.ts'

export type MeldungTon = 'erfolg' | 'hinweis' | 'fehler'

export type Meldung =
  | { ton: MeldungTon; key: 'kaffeeKachel.meldung.gewaehlt' | 'kaffeeKachel.meldung.standardGesetzt' | 'kaffeeKachel.meldung.optionAngewandt'; titel: string }
  | { ton: MeldungTon; key: 'kaffeeKachel.meldung.fehler'; detail: string }
  | {
    ton: MeldungTon
    key: 'kaffeeKachel.meldung.vorgemerkt' | 'kaffeeKachel.meldung.profilNichtGefunden' | 'kaffeeKachel.meldung.kaffeeOhneProfil'
      | 'kaffeeKachel.meldung.optionVeraltet' | 'kaffeeKachel.meldung.optionBereitsAngewandt' | 'kaffeeKachel.meldung.optionUnbekannt'
      | 'kaffeeKachel.meldung.laeuft' | 'kaffeeKachel.meldung.ausgangVoll'
  }

export interface AktionsErgebnis {
  meldung: Meldung
  /** Analysis id (as string) the tile hides locally because it was applied (T1-E12, R-S5). */
  ausblenden?: string
}

export function meldungText(meldung: Meldung): string {
  if ('titel' in meldung) return t(meldung.key, { title: meldung.titel })
  if ('detail' in meldung) return t(meldung.key, { detail: meldung.detail })
  return t(meldung.key)
}

const allgemeinerFehler = (ergebnis: Extract<SyncErgebnis, { ok: false }>): Meldung => ({ ton: 'fehler', key: 'kaffeeKachel.meldung.fehler', detail: ergebnis.fehler })
const vorgemerkt: Meldung = { ton: 'hinweis', key: 'kaffeeKachel.meldung.vorgemerkt' }

function waehlenErgebnis(ergebnis: SyncErgebnis, titel: string | undefined): AktionsErgebnis {
  if (ergebnis.ok) {
    if (ergebnis.eingereiht) return { meldung: vorgemerkt }
    const gesetzt = typeof ergebnis.daten.profil_titel === 'string' && ergebnis.daten.profil_titel ? ergebnis.daten.profil_titel : titel ?? ''
    return { meldung: { ton: 'erfolg', key: 'kaffeeKachel.meldung.gewaehlt', titel: gesetzt } }
  }
  // Nothing was set on the tablet in either 404 case; the tile only explains why (R-S4).
  if (ergebnis.fehler === SYNC_FEHLER.profilNichtGefunden) return { meldung: { ton: 'hinweis', key: 'kaffeeKachel.meldung.profilNichtGefunden' } }
  if (ergebnis.fehler === SYNC_FEHLER.kaffeeOhneProfil) return { meldung: { ton: 'hinweis', key: 'kaffeeKachel.meldung.kaffeeOhneProfil' } }
  return { meldung: allgemeinerFehler(ergebnis) }
}

/** Tap on a row: set this batch with its coffee's default profile. */
export async function chargeWaehlen(api: KaffeeSyncApi, zeile: KachelZeile): Promise<AktionsErgebnis> {
  return waehlenErgebnis(await api.kachelWaehlen(zeile.decaidBatchId), zeile.default?.titel)
}

/** Choice from the "Profil" list (default or an alternative); the plugin records `alternative_probiert`. */
export async function profilWaehlen(api: KaffeeSyncApi, zeile: KachelZeile, titel: string): Promise<AktionsErgebnis> {
  return waehlenErgebnis(await api.kachelWaehlen(zeile.decaidBatchId, titel), titel)
}

/** "★ als Standard" next to an alternative. */
export async function standardSetzen(api: KaffeeSyncApi, zeile: KachelZeile, titel: string): Promise<AktionsErgebnis> {
  const ergebnis = await api.alsStandard(zeile.decaidBeanId, titel)
  if (ergebnis.ok) return { meldung: ergebnis.eingereiht ? vorgemerkt : { ton: 'erfolg', key: 'kaffeeKachel.meldung.standardGesetzt', titel } }
  if (ergebnis.fehler === SYNC_FEHLER.ausgangVoll) return { meldung: { ton: 'fehler', key: 'kaffeeKachel.meldung.ausgangVoll' } }
  return { meldung: allgemeinerFehler(ergebnis) }
}

/** Tap on a suggestion of the advice. */
export async function optionWaehlen(api: KaffeeSyncApi, zeile: KachelZeile, option: KachelOption): Promise<AktionsErgebnis> {
  if (!zeile.optionen) return { meldung: { ton: 'hinweis', key: 'kaffeeKachel.meldung.optionUnbekannt' } }
  const analyse = String(zeile.optionen.analyseId)
  const ergebnis = await api.optionAnwenden(zeile.optionen.analyseId, option.nr)
  // Once applied (or queued) the analysis must not be offered again, or a second tap would re-apply it.
  if (ergebnis.ok) return { meldung: ergebnis.eingereiht ? vorgemerkt : { ton: 'erfolg', key: 'kaffeeKachel.meldung.optionAngewandt', titel: option.titelKurz }, ausblenden: analyse }
  switch (ergebnis.fehler) {
    case SYNC_FEHLER.optionBereitsAngewandt: return { meldung: { ton: 'hinweis', key: 'kaffeeKachel.meldung.optionBereitsAngewandt' }, ausblenden: analyse }
    case SYNC_FEHLER.optionVeraltet: return { meldung: { ton: 'hinweis', key: 'kaffeeKachel.meldung.optionVeraltet' } }
    case SYNC_FEHLER.optionUnbekannt: return { meldung: { ton: 'hinweis', key: 'kaffeeKachel.meldung.optionUnbekannt' } }
    case SYNC_FEHLER.laeuft: return { meldung: { ton: 'hinweis', key: 'kaffeeKachel.meldung.laeuft' } }
    default: return { meldung: allgemeinerFehler(ergebnis) }
  }
}

export type BannerKey = 'kaffeeKachel.banner.pausiert' | 'kaffeeKachel.banner.warnung'

export function bannerKeys(claude: ProfilSpiegel['claude'] | undefined): BannerKey[] {
  const keys: BannerKey[] = []
  if (claude?.pausiert === true) keys.push('kaffeeKachel.banner.pausiert')
  if (claude?.warnung === true) keys.push('kaffeeKachel.banner.warnung')
  return keys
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
