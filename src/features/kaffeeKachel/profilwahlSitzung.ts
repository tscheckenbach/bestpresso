// One generation and write queue for the entire skin session, independent of React mounts.
let generation = 0
let schreibfolge: Promise<unknown> = Promise.resolve()

export class ProfilwahlUeberholt extends Error {
  constructor() { super('wahl ueberholt') }
}

export const neueProfilwahl = (): number => ++generation
export const aktuelleProfilwahl = (): number => generation

export function pruefeProfilwahl(wahl: number): void {
  if (wahl !== generation) throw new ProfilwahlUeberholt()
}

/** Discard queued obsolete writes; drain sent requests before a newer selection may write. */
export async function profilwahlSchreiben<T>(wahl: number, schreiben: () => Promise<T>): Promise<T> {
  const lauf = schreibfolge.then(() => {
    pruefeProfilwahl(wahl)
    return schreiben()
  })
  schreibfolge = lauf.catch(() => {})
  const ergebnis = await lauf
  pruefeProfilwahl(wahl)
  return ergebnis
}
