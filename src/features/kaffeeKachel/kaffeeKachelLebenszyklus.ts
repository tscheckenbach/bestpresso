import { nachladen } from './bereit.ts'
import type { KaffeeKachelSitzung } from './kaffeeKachelSitzung.ts'

/** The initial load already includes any completion that predates this mount. */
export function kachelAnmelden(session: KaffeeKachelSitzung, laden: () => void): () => void {
  let letztesEnde = session.schnappschuss().letzteEndmeldung
  const abmelden = session.abonnieren(() => {
    const ende = session.schnappschuss().letzteEndmeldung
    if (!ende || ende === letztesEnde) return
    letztesEnde = ende
    if (nachladen(ende)) laden()
  })
  laden()
  return abmelden
}

export interface AnzeigeUmgebung {
  frame: (fn: () => void) => number
  frameAbbrechen: (id: number) => void
  sichtbar: () => boolean
  beiSichtbarkeit: (fn: () => void) => () => void
}

/** Two frames leave a paint between visibility checks; cleanup preserves unseen feedback. */
export function nachSichtbarerAnzeige(anzeigen: () => void, umgebung: AnzeigeUmgebung): () => void {
  let frame: number | null = null
  let beendet = false
  let abmelden = () => {}
  const planen = () => {
    if (beendet) return
    if (frame !== null) umgebung.frameAbbrechen(frame)
    frame = null
    if (!umgebung.sichtbar()) return
    frame = umgebung.frame(() => {
      frame = null
      if (beendet || !umgebung.sichtbar()) return
      frame = umgebung.frame(() => {
        frame = null
        if (beendet || !umgebung.sichtbar()) return
        beendet = true
        abmelden()
        anzeigen()
      })
    })
  }
  abmelden = umgebung.beiSichtbarkeit(planen)
  planen()
  return () => {
    beendet = true
    if (frame !== null) umgebung.frameAbbrechen(frame)
    abmelden()
  }
}

/** IntersectionObserver includes clipping by the scrolling content area (WebView 91). */
export function browserAnzeigeUmgebung(element: HTMLElement): AnzeigeUmgebung {
  let imSichtfeld = false
  return {
    frame: fn => window.requestAnimationFrame(fn),
    frameAbbrechen: id => window.cancelAnimationFrame(id),
    sichtbar: () => document.visibilityState === 'visible' && element.isConnected && imSichtfeld
      && window.getComputedStyle(element).visibility === 'visible',
    beiSichtbarkeit: fn => {
      const observer = new IntersectionObserver(entries => {
        imSichtfeld = entries.some(entry => entry.isIntersecting && entry.intersectionRatio > 0)
        fn()
      })
      observer.observe(element)
      document.addEventListener('visibilitychange', fn)
      return () => {
        observer.disconnect()
        document.removeEventListener('visibilitychange', fn)
      }
    },
  }
}
