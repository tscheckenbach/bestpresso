import type { DecaidProfile, DecaidProfileRecord } from '../../api/decaid/types.ts'
import { cloneJsonData } from '../../utils/browserCompatibility.ts'
import { neueSorte, profilGespeichert } from './kaffeeSyncApi.ts'
import type { NeueSorteBody, ProfilGespeichertBody, SyncErgebnis } from './kaffeeSyncApi.ts'

/** Copies with a new title leave the original in place and must not move its coffees (T1-E5). */
export function profilGespeichertBody(
  sourceProfileId: string | undefined,
  previousProfile: DecaidProfile | undefined,
  verifiedRecord: DecaidProfileRecord,
  shouldOverwrite: boolean,
): ProfilGespeichertBody | null {
  const previousTitle = previousProfile?.title
  const savedId = verifiedRecord.id
  const savedProfile = verifiedRecord.profile
  const savedTitle = savedProfile?.title
  if (!sourceProfileId?.trim() || !previousProfile || !previousTitle?.trim()
    || !savedId?.trim() || !savedProfile || !savedTitle?.trim()) return null
  if (!shouldOverwrite && savedTitle !== previousTitle) return null
  return {
    decaid_profil_id_alt: sourceProfileId,
    decaid_profil_id_neu: savedId,
    profil_vorher: cloneJsonData({ ...previousProfile, title: previousTitle }),
    profil_nachher: cloneJsonData(savedProfile),
  }
}

interface NeueSorteInput {
  beanId: string | undefined
  created: DecaidProfileRecord
  baseRecord: DecaidProfileRecord
  dose: number
  targetYield: number
}

export function neueSorteBody({ beanId, created, baseRecord, dose, targetYield }: NeueSorteInput): NeueSorteBody | null {
  const createdId = created.id
  const savedProfile = created.profile
  const title = savedProfile?.title
  if (!beanId?.trim() || !createdId?.trim() || !savedProfile || !title?.trim()) return null
  return {
    decaid_bean_id: beanId,
    profil_titel: title,
    decaid_profil_id: createdId,
    ...(baseRecord.id?.trim() ? { eltern_profil_id: baseRecord.id } : {}),
    dosis_g: dose,
    ertrag_g: targetYield,
    profil_vorher: cloneJsonData(baseRecord.profile),
    profil_nachher: cloneJsonData(savedProfile),
  }
}

function warn(message: string, error?: unknown): void {
  try {
    console.warn(message, error)
  } catch {
    // Logging must not turn a successful save into an unhandled background rejection.
  }
}

/** Returns immediately; even synchronous sender exceptions stay in the background. */
export function meldeImHintergrund<Body>(name: string, send: (body: Body) => Promise<SyncErgebnis>, body: Body | null): void {
  void Promise.resolve().then(() => {
    if (body === null) {
      warn(`kaffee-sync ${name} skipped: missing data or unrelated copy`)
      return
    }
    return send(body)
  }).then((result) => {
    if (result && !result.ok) warn(`kaffee-sync ${name} failed`, result.fehler)
  }).catch((error: unknown) => warn(`kaffee-sync ${name} failed`, error))
}

export function meldeProfilGespeichert(
  sourceProfileId: string | undefined,
  previousProfile: DecaidProfile | undefined,
  verifiedRecord: DecaidProfileRecord,
  shouldOverwrite: boolean,
): void {
  meldeImHintergrund('profil-gespeichert', profilGespeichert, profilGespeichertBody(sourceProfileId, previousProfile, verifiedRecord, shouldOverwrite))
}

export function meldeNeueSorte(input: NeueSorteInput): void {
  meldeImHintergrund('neue-sorte', neueSorte, neueSorteBody(input))
}
