// Pure data for the coffee tile (spec 2026-10-11-profil-je-kaffee §7): opened Decaid batches joined with the
// profile mirror `store/kaffee/profile`, which the kaffee-sync plugin writes 1:1 from `GET /api/kaffee-profile`.
// The mirror may be missing, empty or partly broken; every reader here degrades instead of throwing.
import type { Bean, BeanBatch } from '../newCoffee/newCoffeeTypes.ts'

/** One row of `kaffee.kaffee_profile` as mirrored (dose/yield may arrive as PG-numeric strings). */
export interface SpiegelProfil {
  profil_titel?: string
  decaid_profil_id?: string | null
  eltern_profil_id?: string | null
  dosis_g?: number | string | null
  ertrag_g?: number | string | null
  rolle?: string
  grund?: string | null
  konfidenz?: number | string | null
  quelle?: string
  [key: string]: unknown
}

/** Option element for `ausloeser='shot'` (T1-E9); `profil_titel` is the working profile it targets (T1-E6). */
export interface SpiegelOption {
  nr?: number | string | null
  /** Only plugin-supported kinds, including `wiederholen` (E16), are offered. */
  art?: string
  titel_kurz?: string
  aenderungen?: { schritt?: number | string; feld?: string; alt?: unknown; neu?: unknown }[]
  ziel_profil_titel?: string | null
  dosis_g?: number | string | null
  ertrag_g?: number | string | null
  mahlgrad?: number | string | null
  erwartung?: { zeit_s?: number | string | null; geschmack?: string | null; ey?: number | string | null } | null
  konfidenz?: number | null
  begruendung?: string
  belege?: unknown[]
  profil_titel?: string
  [key: string]: unknown
}

export interface KaffeeSpiegel {
  kaffee_id?: number | string
  default?: SpiegelProfil | null
  alternativen?: SpiegelProfil[]
  optionen?: { analyse_id: number | string; erstellt_at?: string; optionen: SpiegelOption[] } | null
}

export interface ProfilSpiegel {
  stand_at?: string
  claude: { pausiert: boolean; warnung: boolean }
  kaffees: Record<string, KaffeeSpiegel>
}

export interface KachelProfil {
  titel: string
  dosis_g: number | null
  ertrag_g: number | null
}

export interface KachelOption {
  /** Number sent as `option_nr` to `option-anwenden` (see `optionNr`). */
  nr: number
  art: string | null
  titelKurz: string
  begruendung: string | null
  /** 0..1, or null when the advice gave none (then no percentage is shown). */
  konfidenz: number | null
  erwartung: { zeit_s: number | null; geschmack: string | null; ey: number | null } | null
  profilTitel: string | null
}

export interface KachelOptionen {
  analyseId: number | string
  erstelltAt: string | null
  optionen: KachelOption[]
}

export interface KachelZeile {
  decaidBatchId: string
  decaidBeanId: string
  kaffee: string
  roester: string
  geoeffnetAm: Date
  default: KachelProfil | null
  alternativen: KachelProfil[]
  optionen: KachelOptionen | null
}

const istObjekt = (wert: unknown): wert is Record<string, unknown> => typeof wert === 'object' && wert !== null && !Array.isArray(wert)
const textOderNull = (wert: unknown) => typeof wert === 'string' && wert.trim() ? wert : null

/** PG numeric arrives as number or string; anything unparseable becomes null (R-S3). */
export function zahlOderNull(wert: unknown): number | null {
  if (typeof wert === 'number') return Number.isFinite(wert) ? wert : null
  if (typeof wert !== 'string' || !wert.trim()) return null
  const zahl = Number(wert.trim())
  return Number.isFinite(zahl) ? zahl : null
}

/** Match the plugin: only absent nr uses position; unusable explicit numbers are not offered. */
export function optionNr(option: { nr?: unknown }, index: number): number | null {
  if (option.nr === undefined) return index + 1
  const nr = zahlOderNull(option.nr)
  return nr !== null && Number.isInteger(nr) && nr > 0 ? nr : null
}

/** Coerces whatever the store returned into the mirror shape, or undefined when it is not an object at all. */
export function spiegelNormalisieren(roh: unknown): ProfilSpiegel | undefined {
  if (!istObjekt(roh)) return undefined
  const claude = istObjekt(roh.claude) ? roh.claude : {}
  return {
    stand_at: typeof roh.stand_at === 'string' ? roh.stand_at : undefined,
    claude: { pausiert: claude.pausiert === true, warnung: claude.warnung === true },
    kaffees: istObjekt(roh.kaffees) ? roh.kaffees as Record<string, KaffeeSpiegel> : {},
  }
}

function kachelProfil(roh: unknown): KachelProfil | null {
  if (!istObjekt(roh)) return null
  const titel = textOderNull(roh.profil_titel)
  if (!titel) return null
  return { titel, dosis_g: zahlOderNull(roh.dosis_g), ertrag_g: zahlOderNull(roh.ertrag_g) }
}

function kachelOption(roh: unknown, index: number): KachelOption | null {
  if (!istObjekt(roh)) return null
  if (typeof roh.art !== 'string' || !['profil_aenderung', 'profilwechsel', 'workflow', 'wiederholen'].includes(roh.art)) return null
  const nr = optionNr(roh, index)
  if (nr === null) return null
  const titelKurz = textOderNull(roh.titel_kurz)
  // Repeat has a translated title; other supported kinds need a service title.
  if (!titelKurz && roh.art !== 'wiederholen') return null
  const konfidenz = typeof roh.konfidenz === 'number' && Number.isFinite(roh.konfidenz) && roh.konfidenz >= 0 && roh.konfidenz <= 1 ? roh.konfidenz : null
  const erwartung = istObjekt(roh.erwartung)
    ? { zeit_s: zahlOderNull(roh.erwartung.zeit_s), geschmack: textOderNull(roh.erwartung.geschmack), ey: zahlOderNull(roh.erwartung.ey) }
    : null
  const hatErwartung = erwartung && (erwartung.zeit_s !== null || erwartung.geschmack !== null || erwartung.ey !== null)
  return {
    nr,
    art: textOderNull(roh.art),
    titelKurz: titelKurz ?? '',
    begruendung: textOderNull(roh.begruendung),
    konfidenz,
    erwartung: hatErwartung ? erwartung : null,
    profilTitel: textOderNull(roh.profil_titel),
  }
}

function kachelOptionen(roh: unknown): KachelOptionen | null {
  if (!istObjekt(roh) || !Array.isArray(roh.optionen)) return null
  const analyseId = roh.analyse_id
  if ((typeof analyseId !== 'number' || !Number.isFinite(analyseId)) && !textOderNull(analyseId)) return null
  // Positions are taken before filtering, so a skipped element never shifts the numbers of the others.
  const optionen = roh.optionen.map(kachelOption).filter((option): option is KachelOption => option !== null)
  if (!optionen.length) return null
  return { analyseId: analyseId as number | string, erstelltAt: textOderNull(roh.erstellt_at), optionen }
}

function geoeffnetAm(batch: BeanBatch, jetzt: Date): Date | null {
  if (typeof batch.openDate !== 'string' || !batch.openDate) return null
  const datum = new Date(batch.openDate)
  if (Number.isNaN(datum.getTime()) || datum.getTime() > jetzt.getTime()) return null
  return datum
}

/**
 * Tile rows: batches with `openDate` set (and not in the future), not archived, not frozen, whose bean is known
 * and not archived; most recently opened first. Mirror data (default, alternatives, open options) is joined by
 * Decaid bean id; a missing mirror or mirror entry leaves `default: null`.
 */
export function kachelZeilen(batches: BeanBatch[], beans: Bean[], spiegel: ProfilSpiegel | undefined, jetzt: Date): KachelZeile[] {
  const bohnen = new Map<string, Bean>()
  for (const bean of Array.isArray(beans) ? beans : []) if (istObjekt(bean) && typeof bean.id === 'string') bohnen.set(bean.id, bean)
  const kaffees = spiegelNormalisieren(spiegel)?.kaffees ?? {}
  const zeilen: KachelZeile[] = []
  for (const batch of Array.isArray(batches) ? batches : []) {
    if (!istObjekt(batch) || typeof batch.id !== 'string' || typeof batch.beanId !== 'string') continue
    if (batch.archived === true || batch.frozen === true) continue
    const geoeffnet = geoeffnetAm(batch, jetzt)
    const bean = bohnen.get(batch.beanId)
    if (!geoeffnet || !bean || bean.archived === true) continue
    const eintrag: unknown = Object.prototype.hasOwnProperty.call(kaffees, batch.beanId) ? kaffees[batch.beanId] : undefined
    const spiegelEintrag = istObjekt(eintrag) ? eintrag : {}
    const standard = kachelProfil(spiegelEintrag.default)
    // Titles identify profiles for `kachel-waehlen`, so the default and repeated titles are listed once.
    const gesehen = new Set(standard ? [standard.titel] : [])
    const alternativen = (Array.isArray(spiegelEintrag.alternativen) ? spiegelEintrag.alternativen : [])
      .map(kachelProfil)
      .filter((profil): profil is KachelProfil => {
        if (profil === null || gesehen.has(profil.titel)) return false
        gesehen.add(profil.titel)
        return true
      })
    zeilen.push({
      decaidBatchId: batch.id,
      decaidBeanId: batch.beanId,
      kaffee: typeof bean.name === 'string' ? bean.name : '',
      roester: typeof bean.roaster === 'string' ? bean.roaster : '',
      geoeffnetAm: geoeffnet,
      default: standard,
      alternativen,
      optionen: kachelOptionen(spiegelEintrag.optionen),
    })
  }
  return zeilen.sort((a, b) => b.geoeffnetAm.getTime() - a.geoeffnetAm.getTime() || (a.decaidBatchId < b.decaidBatchId ? -1 : a.decaidBatchId > b.decaidBatchId ? 1 : 0))
}
