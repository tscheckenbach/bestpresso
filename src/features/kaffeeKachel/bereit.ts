// Data and opening lifecycle for the ready section. No React or tablet writes: all actions use the plugin.
import type { Bean, BeanBatch } from '../newCoffee/newCoffeeTypes.ts'
import { spiegelNormalisieren } from './kaffeeKachelData.ts'
import { SYNC_FEHLER } from './kaffeeSyncApi.ts'
import type { KaffeeSyncApi, SyncErgebnis } from './kaffeeSyncApi.ts'

export interface BereitZeile {
  decaidBatchId: string
  decaidBeanId: string
  kaffee: string
  roester: string
  roestDatum: Date | null
  tageSeitRoestung: number | null
}

const objekt = (wert: unknown): wert is Record<string, unknown> => typeof wert === 'object' && wert !== null && !Array.isArray(wert)
const text = (wert: unknown): wert is string => typeof wert === 'string' && wert.trim().length > 0
const tagFormat = new Intl.DateTimeFormat('en', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' })
function kalenderTag(datum: Date): number {
  const teile = tagFormat.formatToParts(datum)
  const teil = (typ: string) => Number(teile.find((p) => p.type === typ)?.value)
  return Date.UTC(teil('year'), teil('month') - 1, teil('day')) / 86400000
}
function roestDatum(wert: unknown): Date | null {
  if (!text(wert)) return null
  const datum = new Date(wert)
  if (!Number.isFinite(datum.getTime())) return null
  // JavaScript normalizes impossible ISO dates; never invent a roast date from such input.
  const isoTag = /^(\d{4}-\d{2}-\d{2})(?:$|T)/.exec(wert)
  if (isoTag && new Date(isoTag[1]).toISOString().slice(0, 10) !== isoTag[1]) return null
  return datum
}

/** Unknown dates sort last. The optional clock makes roast age deterministic in tests. */
export function bereiteChargen(batches: BeanBatch[], beans: Bean[], jetzt: Date = new Date()): BereitZeile[] {
  const bohnen = new Map<string, Bean>()
  for (const bean of Array.isArray(beans) ? beans : []) if (objekt(bean) && text(bean.id)) bohnen.set(bean.id, bean)
  const zeilen: BereitZeile[] = []
  for (const batch of Array.isArray(batches) ? batches : []) {
    if (!objekt(batch) || !text(batch.id) || !text(batch.beanId)) continue
    if (batch.openDate || batch.frozen === true || batch.archived === true) continue
    const bean = bohnen.get(batch.beanId)
    if (!bean || bean.archived === true) continue
    const datum = roestDatum(batch.roastDate)
    zeilen.push({
      decaidBatchId: batch.id, decaidBeanId: batch.beanId,
      kaffee: typeof bean.name === 'string' ? bean.name : '', roester: typeof bean.roaster === 'string' ? bean.roaster : '',
      roestDatum: datum,
      tageSeitRoestung: datum ? Math.max(0, kalenderTag(jetzt) - kalenderTag(datum)) : null,
    })
  }
  return zeilen.sort((a, b) => (a.roestDatum?.getTime() ?? Infinity) - (b.roestDatum?.getTime() ?? Infinity)
    || a.decaidBatchId.localeCompare(b.decaidBatchId))
}

export type OeffnenZustand = 'bereit' | 'berechnet' | 'fertig' | 'kein_profil' | 'fehler'
export type OeffnenLauf = { status?: unknown }

/**
 * R-S10 / T2-E20: completion waits for a tablet profile id in the mirror. `grenzeErreicht` carries the
 * deadline without reading the clock here; `gestartet` distinguishes idle from an unavailable status.
 * Unknown input is intentional: missing and damaged mirrors/status responses must never crash the UI.
 */
export function oeffnenZustand(lauf: OeffnenLauf | undefined, profilSpiegel: unknown, decaidBeanId: string,
  grenzeErreicht = false, gestartet = false): OeffnenZustand {
  if (lauf?.status === 'pausiert' || lauf?.status === 'fehler') return 'kein_profil'
  if (lauf?.status === 'fertig') {
    const kaffees = spiegelNormalisieren(profilSpiegel)?.kaffees ?? {}
    const kaffee: unknown = Object.prototype.hasOwnProperty.call(kaffees, decaidBeanId) ? kaffees[decaidBeanId] : undefined
    const profil = objekt(kaffee) && objekt(kaffee.default) ? kaffee.default : undefined
    if (text(profil?.decaid_profil_id)) return 'fertig'
    return grenzeErreicht ? 'kein_profil' : 'berechnet'
  }
  if (grenzeErreicht) return 'fehler'
  return gestartet || lauf !== undefined ? 'berechnet' : 'bereit'
}

export function oeffnenFehlerKey(antwort: SyncErgebnis) {
  if (!antwort.ok) {
    if (antwort.fehler === SYNC_FEHLER.chargeUnbekannt || antwort.fehler === SYNC_FEHLER.chargeNichtGefunden) return 'kaffeeKachel.bereit.chargeUnbekannt'
    if (antwort.fehler === SYNC_FEHLER.analyseLaeuft) return 'kaffeeKachel.bereit.analyseLaeuft'
    if (antwort.fehler === SYNC_FEHLER.schonGeoeffnet) return 'kaffeeKachel.bereit.schonGeoeffnet'
    if (antwort.fehler === SYNC_FEHLER.dienstNichtErreichbar) return 'kaffeeKachel.bereit.dienstNichtErreichbar'
    if (antwort.status === null) return 'kaffeeKachel.bereit.netz'
  }
  return 'kaffeeKachel.bereit.fehler'
}

export interface OeffnenStand {
  zeile: BereitZeile
  zustand: OeffnenZustand
  angenommen: boolean
  hinweis?: ReturnType<typeof oeffnenFehlerKey> | 'kaffeeKachel.bereit.zeitAbgelaufen'
}

export function hinweisKey(stand: OeffnenStand | undefined) {
  if (stand?.hinweis) return stand.hinweis
  switch (stand?.zustand) {
    case 'berechnet': return 'kaffeeKachel.bereit.berechnet'
    case 'fertig': return 'kaffeeKachel.bereit.fertig'
    case 'kein_profil': return 'kaffeeKachel.bereit.keinProfil'
    default: return null
  }
}

/** Keep feedback while calculating even if openDate arrives before the profile mirror. */
export function sichtbareBereitZeilen(zeilen: readonly BereitZeile[], staende: ReadonlyMap<string, OeffnenStand>,
  geoeffneteIds: ReadonlySet<string>): BereitZeile[] {
  const sichtbar = new Map<string, BereitZeile>()
  for (const zeile of zeilen) {
    const stand = staende.get(zeile.decaidBatchId)
    // A confirmed opening can precede the refreshed batch snapshot.
    if (stand?.angenommen && (stand.zustand === 'fertig' || stand.zustand === 'kein_profil')) continue
    if (!geoeffneteIds.has(zeile.decaidBatchId)) sichtbar.set(zeile.decaidBatchId, zeile)
  }
  for (const [id, stand] of staende) if (stand.zustand === 'berechnet') sichtbar.set(id, stand.zeile)
  return [...sichtbar.values()]
}

export function oeffnenGesperrt(stand: OeffnenStand | undefined, laufend: boolean): boolean {
  return laufend || stand?.zustand === 'berechnet' || stand?.angenommen === true
    || stand?.hinweis === 'kaffeeKachel.bereit.zeitAbgelaufen' || stand?.hinweis === 'kaffeeKachel.bereit.schonGeoeffnet' || stand?.hinweis === 'kaffeeKachel.bereit.analyseLaeuft'
}

export function nachladen(stand: OeffnenStand): boolean {
  return (stand.angenommen && (stand.zustand === 'fertig' || stand.zustand === 'kein_profil'))
    || stand.hinweis === 'kaffeeKachel.bereit.analyseLaeuft'
    || stand.hinweis === 'kaffeeKachel.bereit.schonGeoeffnet' || stand.hinweis === 'kaffeeKachel.bereit.chargeUnbekannt'
    || stand.hinweis === 'kaffeeKachel.bereit.zeitAbgelaufen'
}

export const OEFFNEN_TAKT_MS = 3000
export const OEFFNEN_GRENZE_MS = 180000
const statusLesen = (wert: unknown): OeffnenLauf | undefined => {
  if (!objekt(wert) || !['laufend', 'fertig', 'fehler', 'pausiert'].includes(String(wert.status))) return undefined
  return { status: wert.status }
}

/**
 * One opening at a time; synchronous locking also blocks taps before React renders. Separate deadline
 * and interval bound pending requests; generation checks discard all late results after stop or completion.
 * Dependencies let node:test exercise this exact production lifecycle with fake timers.
 */
export class OeffnenAbfrage {
  private api: Pick<KaffeeSyncApi, 'chargeOeffnen' | 'oeffnenStatus'>
  private leseSpiegel: () => Promise<unknown>
  private beiStand: (stand: OeffnenStand) => void
  private beiEnde: (stand: OeffnenStand) => void
  private intervall: ReturnType<typeof setInterval> | undefined
  private deadline: ReturnType<typeof setTimeout> | undefined
  private generation = 0
  private aktiv = false
  private gestoppt = false
  private angenommen = new Set<string>()

  constructor(api: Pick<KaffeeSyncApi, 'chargeOeffnen' | 'oeffnenStatus'>, leseSpiegel: () => Promise<unknown>,
    beiStand: (stand: OeffnenStand) => void, beiEnde: (stand: OeffnenStand) => void) {
    this.api = api
    this.leseSpiegel = leseSpiegel
    this.beiStand = beiStand
    this.beiEnde = beiEnde
  }

  private aufraeumen() {
    clearInterval(this.intervall)
    clearTimeout(this.deadline)
    this.intervall = undefined
    this.deadline = undefined
    this.aktiv = false
    this.generation++
  }

  stop(): void {
    this.gestoppt = true
    this.aufraeumen()
  }

  start(zeile: BereitZeile): boolean {
    if (this.gestoppt || this.aktiv || this.angenommen.has(zeile.decaidBatchId)) return false
    this.aktiv = true
    const nr = ++this.generation
    const gueltig = () => this.aktiv && !this.gestoppt && nr === this.generation
    let chargeId: number | string | undefined
    let lauf: OeffnenLauf | undefined
    let spiegel: unknown
    let abfrageLaeuft = false
    let akzeptiert = false
    const melden = (zustand: OeffnenZustand, hinweis?: OeffnenStand['hinweis']) => {
      const stand: OeffnenStand = { zeile, zustand, angenommen: akzeptiert, hinweis }
      this.beiStand(stand)
      if (zustand !== 'berechnet') {
        this.aufraeumen()
        this.beiEnde(stand)
      }
    }
    melden('berechnet')
    this.deadline = setTimeout(() => {
      if (!gueltig()) return
      // Even an unknown request outcome must not trigger another opening automatically.
      this.angenommen.add(zeile.decaidBatchId)
      const zustand = oeffnenZustand(lauf, spiegel, zeile.decaidBeanId, true, true)
      melden(zustand, zustand === 'fehler' ? 'kaffeeKachel.bereit.zeitAbgelaufen' : undefined)
    }, OEFFNEN_GRENZE_MS)
    this.intervall = setInterval(() => { void abfragen() }, OEFFNEN_TAKT_MS)
    const abfragen = async () => {
      if (!gueltig() || chargeId === undefined || abfrageLaeuft) return
      abfrageLaeuft = true
      try {
        const antwort = await this.api.oeffnenStatus(chargeId)
        if (!gueltig()) return
        if (!antwort.ok) return // Includes transient R-S9 storage, network and missing-run errors.
        const neu = statusLesen(antwort.daten)
        if (!neu) return
        lauf = neu
        if (lauf.status === 'fertig') {
          try { spiegel = await this.leseSpiegel() } catch { /* Retry the mirror on the next tick. */ }
          if (!gueltig()) return
        }
        melden(oeffnenZustand(lauf, spiegel, zeile.decaidBeanId, false, true))
      } catch {
        // Injected transports may throw; production wrappers return SyncErgebnis instead.
      } finally {
        abfrageLaeuft = false
      }
    }
    const oeffnen = async () => {
      let antwort: SyncErgebnis
      try { antwort = await this.api.chargeOeffnen(zeile.decaidBatchId) }
      catch { antwort = { ok: false, status: null, fehler: SYNC_FEHLER.netz } }
      if (!gueltig()) return
      const id = antwort.ok ? antwort.daten.charge_id : undefined
      if (!antwort.ok || !(text(id) || (typeof id === 'number' && Number.isFinite(id)))) {
        // A stale snapshot must not allow opening an already opened batch again while reloading.
        if (!antwort.ok && (antwort.fehler === SYNC_FEHLER.schonGeoeffnet || antwort.fehler === SYNC_FEHLER.analyseLaeuft)) this.angenommen.add(zeile.decaidBatchId)
        melden('fehler', oeffnenFehlerKey(antwort))
        return
      }
      chargeId = id
      akzeptiert = true
      this.angenommen.add(zeile.decaidBatchId)
      // analyse_lauf may be just an id; the first authoritative status arrives via oeffnen-status.
      melden('berechnet')
    }
    void oeffnen()
    return true
  }
}
