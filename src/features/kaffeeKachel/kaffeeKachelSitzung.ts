// Session state outlives dashboard, brewing and sleep views. Subscribers own only their subscription.
import { getKaffeeStoreValue } from '../newCoffee/newCoffeeApi.ts'
import { ausblendenBereinigen as bereinigteAnalysen } from './kaffeeKachelActions.ts'
import type { KachelZeile } from './kaffeeKachelData.ts'
import { OeffnenAbfrage } from './bereit.ts'
import type { BereitZeile, OeffnenStand } from './bereit.ts'
import { kaffeeSyncApi } from './kaffeeSyncApi.ts'
import type { KaffeeSyncApi } from './kaffeeSyncApi.ts'

export interface SitzungsSchnappschuss {
  readonly staende: ReadonlyMap<string, OeffnenStand>
  readonly laeuft: boolean
  readonly offeneEndmeldung: OeffnenStand | null
  readonly letzteEndmeldung: OeffnenStand | null
  readonly ausgeblendet: ReadonlySet<string>
}

/** Isolated production store factory; tests inject transports without sharing the browser singleton. */
export function sitzungFuerTest(api: Pick<KaffeeSyncApi, 'chargeOeffnen' | 'oeffnenStatus'>, leseSpiegel: () => Promise<unknown>) {
  const hoerer = new Set<() => void>()
  const endmeldungen: OeffnenStand[] = []
  let stand: SitzungsSchnappschuss = Object.freeze({
    staende: new Map<string, OeffnenStand>(), laeuft: false,
    offeneEndmeldung: null, letzteEndmeldung: null, ausgeblendet: new Set<string>(),
  })
  const aendern = (patch: Partial<SitzungsSchnappschuss>) => {
    stand = Object.freeze({ ...stand, ...patch })
    for (const fn of hoerer) fn()
  }
  const abfrage = new OeffnenAbfrage(api, leseSpiegel, (neu) => {
    aendern({ staende: new Map(stand.staende).set(neu.zeile.decaidBatchId, neu), laeuft: neu.zustand === 'berechnet' })
  }, (neu) => {
    endmeldungen.push(neu)
    // Display the oldest unseen completion; loading follows the latest completion independently.
    aendern({ offeneEndmeldung: endmeldungen[0], letzteEndmeldung: neu })
  })

  return {
    abonnieren(fn: () => void): () => void {
      hoerer.add(fn)
      return () => { hoerer.delete(fn) }
    },
    schnappschuss: (): SitzungsSchnappschuss => stand,
    oeffnenStarten: (zeile: BereitZeile): boolean => abfrage.start(zeile),
    ausblenden(id: string): void {
      if (!stand.ausgeblendet.has(id)) aendern({ ausgeblendet: new Set([...stand.ausgeblendet, id]) })
    },
    ausblendenBereinigen(zeilen: KachelZeile[]): void {
      const neu = bereinigteAnalysen(stand.ausgeblendet, zeilen)
      if (neu.size !== stand.ausgeblendet.size) aendern({ ausgeblendet: neu })
    },
    endmeldungAbholen(): OeffnenStand | null {
      return stand.offeneEndmeldung
    },
    endmeldungGesehen(ende: OeffnenStand): void {
      // Acknowledge only the displayed head; stale or premature acknowledgements are no-ops.
      if (stand.offeneEndmeldung !== ende) return
      endmeldungen.shift()
      aendern({ offeneEndmeldung: endmeldungen[0] ?? null })
    },
  }
}

export type KaffeeKachelSitzung = ReturnType<typeof sitzungFuerTest>
let singleton: KaffeeKachelSitzung | undefined

export function sitzung(): KaffeeKachelSitzung {
  if (!singleton) singleton = sitzungFuerTest(kaffeeSyncApi, () => getKaffeeStoreValue<unknown>('profile'))
  return singleton
}

// Stable React callbacks keep useSyncExternalStore from resubscribing on every render.
export const abonnieren = (fn: () => void): (() => void) => sitzung().abonnieren(fn)
export const schnappschuss = (): SitzungsSchnappschuss => sitzung().schnappschuss()
export const oeffnenStarten = (zeile: BereitZeile): boolean => sitzung().oeffnenStarten(zeile)
export const ausblenden = (id: string): void => sitzung().ausblenden(id)
export const ausblendenBereinigen = (zeilen: KachelZeile[]): void => sitzung().ausblendenBereinigen(zeilen)
export const endmeldungAbholen = (): OeffnenStand | null => sitzung().endmeldungAbholen()
export const endmeldungGesehen = (ende: OeffnenStand): void => sitzung().endmeldungGesehen(ende)
