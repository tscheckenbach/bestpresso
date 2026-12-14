import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { dateFormatter, t } from '../../i18n/index.ts'
import { useStableEvent } from '../../utils/useStableEvent.ts'
import { getKaffeeStoreValue, listBeanBatches, listBeans } from '../newCoffee/newCoffeeApi.ts'
import type { KachelOption, KachelZeile } from './kaffeeKachelData.ts'
import {
  automatischAktualisieren, bannerKeys, chargeWaehlen, dosisErtragText, kachelLaden, ladefehlerMeldung, meldungDarfAblaufen, meldungText, optionAnzeige, optionDetails,
  oeffnenMeldung, optionWaehlen, profilWaehlen, sichtbareOptionen, standardSetzen, type AktionsErgebnis, type KachelQuellen, type KachelStand, type Meldung,
} from './kaffeeKachelActions.ts'
import { kaffeeSyncApi } from './kaffeeSyncApi.ts'
import { BereitListe } from './BereitListe.tsx'
import type { BereitZeile } from './bereit.ts'
import { abonnieren, schnappschuss, oeffnenStarten, ausblenden, ausblendenBereinigen, sitzung, endmeldungGesehen } from './kaffeeKachelSitzung.ts'
import { browserAnzeigeUmgebung, kachelAnmelden, nachSichtbarerAnzeige } from './kaffeeKachelLebenszyklus.ts'
import './kaffeeKachel.css'

const QUELLEN: KachelQuellen = { listBeanBatches, listBeans, leseSpiegel: (key) => getKaffeeStoreValue<unknown>(key) }
const MELDUNG_MS = 6000

const datum = (wert: Date) => dateFormatter({ day: 'numeric', month: 'short' }).format(wert)

/** Coffee content opened by the existing sidebar menu; tablet writes remain plugin-owned. */
export function KaffeeKachel({ onClose }: { onClose: () => void }) {
  const [stand, setStand] = useState<KachelStand | null>(null)
  const [ladefehler, setLadefehler] = useState<Meldung | null>(null)
  const [aktion, setAktion] = useState<string | null>(null)
  const [meldung, setMeldung] = useState<Meldung | null>(null)
  const { ausgeblendet, staende: oeffnenStaende, laeuft: oeffnenLaeuft, offeneEndmeldung } = useSyncExternalStore(abonnieren, schnappschuss)
  const [auswahl, setAuswahl] = useState<string | null>(null)
  const ladeNr = useRef(0)
  const gemountet = useRef(true)
  const laufend = useRef(false)
  const meldungsElement = useRef<HTMLParagraphElement>(null)
  const endmeldung = offeneEndmeldung ? oeffnenMeldung(offeneEndmeldung) : null
  const angezeigteMeldung = endmeldung ?? meldung

  // Only the latest load may update the state; an older, slower answer is dropped.
  const laden = useStableEvent(async () => {
    const nr = ++ladeNr.current
    try {
      const neu = await kachelLaden(QUELLEN, new Date())
      if (!gemountet.current || nr !== ladeNr.current) return
      setStand(neu)
      setLadefehler(null)
      // A failed mirror read shows no options at all; keep the hidden set until the mirror answers again.
      if (neu.spiegelGelesen) ausblendenBereinigen(neu.zeilen)
    } catch (error) {
      if (!gemountet.current || nr !== ladeNr.current) return
      setLadefehler(ladefehlerMeldung(error))
    }
  })

  const oeffnen = (zeile: BereitZeile) => {
    if (oeffnenStarten(zeile)) setMeldung(null)
  }

  useEffect(() => {
    gemountet.current = true
    const abmelden = kachelAnmelden(sitzung(), laden)
    const stop = automatischAktualisieren(() => { void laden() })
    return () => {
      gemountet.current = false
      abmelden()
      stop()
    }
  }, [laden])

  // Reading or mounting is not seeing: acknowledge only feedback that survived a visible paint.
  useEffect(() => {
    if (!offeneEndmeldung) return
    const text = oeffnenMeldung(offeneEndmeldung)
    if (!text) {
      // Unaccepted errors are already owned by their row, with no second panel alert.
      endmeldungGesehen(offeneEndmeldung)
      return
    }
    const element = meldungsElement.current
    if (!element) return
    return nachSichtbarerAnzeige(() => {
      setMeldung(text)
      endmeldungGesehen(offeneEndmeldung)
    }, browserAnzeigeUmgebung(element))
  }, [offeneEndmeldung])

  const meldungLaeuftAb = meldungDarfAblaufen(meldung, true) && !endmeldung
  useEffect(() => {
    if (!meldungLaeuftAb) return
    const timer = window.setTimeout(() => setMeldung(null), MELDUNG_MS)
    return () => window.clearTimeout(timer)
  }, [meldung, meldungLaeuftAb])

  const ausfuehren = async (id: string, lauf: () => Promise<AktionsErgebnis>) => {
    // A ref, not the state, guards against a fast double tap before the next render.
    if (laufend.current) return
    laufend.current = true
    setAktion(id)
    setMeldung(null)
    try {
      const ergebnis = await lauf()
      const analyse = ergebnis.ausblenden
      if (analyse !== undefined) ausblenden(analyse)
      if (!gemountet.current) return
      setMeldung(ergebnis.meldung)
    } finally {
      laufend.current = false
      if (gemountet.current) setAktion(null)
      void laden()
    }
  }

  const zeilen = stand?.zeilen ?? []
  const banner = bannerKeys(stand?.claude)
  const beschaeftigt = aktion !== null

  const profilKnopf = (zeile: KachelZeile, titel: string, standard: boolean) => <li key={titel} className="kaffee-kachel__profil">
    <button type="button" className="kaffee-kachel__profil-waehlen" disabled={beschaeftigt}
      onClick={() => void ausfuehren(`profil:${zeile.decaidBatchId}:${titel}`, () => profilWaehlen(kaffeeSyncApi, zeile, titel))}>
      <span>{titel}</span>
      {standard && <span className="kaffee-kachel__tag">{t('kaffeeKachel.defaultTag')}</span>}
    </button>
    {!standard && <button type="button" className="kaffee-kachel__standard" disabled={beschaeftigt}
      aria-label={t('kaffeeKachel.alsStandardAria', { title: titel })}
      onClick={() => void ausfuehren(`standard:${zeile.decaidBeanId}:${titel}`, () => standardSetzen(kaffeeSyncApi, zeile, titel))}>
      {t('kaffeeKachel.alsStandard')}
    </button>}
  </li>

  const optionKnopf = (zeile: KachelZeile, option: KachelOption) => {
    const details = optionDetails(option)
    const anzeige = optionAnzeige(option)
    return <button key={option.nr} type="button" className="kaffee-kachel__option" disabled={beschaeftigt}
      onClick={() => void ausfuehren(`option:${zeile.decaidBatchId}:${option.nr}`, () => optionWaehlen(kaffeeSyncApi, zeile, option))}>
      <strong>{anzeige.titel}</strong>
      {anzeige.begruendung && <span>{anzeige.begruendung}</span>}
      {details.length > 0 && <span>{details.join(' · ')}</span>}
    </button>
  }

  const zeileAnzeigen = (zeile: KachelZeile) => {
    const optionen = sichtbareOptionen(zeile, ausgeblendet)
    const auswahlOffen = auswahl === zeile.decaidBatchId
    const dosisErtrag = dosisErtragText(zeile.default)
    const profile = zeile.default ? [zeile.default, ...zeile.alternativen] : zeile.alternativen
    return <li key={zeile.decaidBatchId} className="kaffee-kachel__zeile">
      <button type="button" className="kaffee-kachel__charge" disabled={beschaeftigt} aria-label={t('kaffeeKachel.select', { coffee: zeile.kaffee })}
        onClick={() => void ausfuehren(`charge:${zeile.decaidBatchId}`, () => chargeWaehlen(kaffeeSyncApi, zeile))}>
        <span className="kaffee-kachel__kaffee">{zeile.kaffee}</span>
        <span className="kaffee-kachel__meta">{zeile.roester ? `${zeile.roester} · ` : ''}{t('kaffeeKachel.openedOn', { date: datum(zeile.geoeffnetAm) })}</span>
        <span className="kaffee-kachel__profilzeile">
          <span>{zeile.default ? zeile.default.titel : t('kaffeeKachel.noDefault')}</span>
          {dosisErtrag && <span className="kaffee-kachel__dosis">{dosisErtrag}</span>}
        </span>
      </button>
      {profile.length > 0 && <button type="button" className="kaffee-kachel__auswahl" aria-expanded={auswahlOffen}
        onClick={() => setAuswahl(auswahlOffen ? null : zeile.decaidBatchId)}>{t('kaffeeKachel.profile')}</button>}
      {auswahlOffen && <ul className="kaffee-kachel__profile">
        {zeile.default && profilKnopf(zeile, zeile.default.titel, true)}
        {zeile.alternativen.map((alternative) => profilKnopf(zeile, alternative.titel, false))}
      </ul>}
      {optionen && <div className="kaffee-kachel__optionen">
        <p className="kaffee-kachel__label">{t('kaffeeKachel.options')}</p>
        {optionen.optionen.map((option) => optionKnopf(zeile, option))}
      </div>}
    </li>
  }

  return <div className="kaffee-kachel">
    <section id="kaffee-kachel-panel" className="kaffee-kachel__panel" aria-label={t('kaffeeKachel.title')}>
      <header className="kaffee-kachel__kopf">
        <h2>{t('kaffeeKachel.title')}</h2>
        <button type="button" className="kaffee-kachel__schliessen" aria-label={t('kaffeeKachel.close')} onClick={onClose}>×</button>
      </header>
      {banner.map((key) => <p key={key} className="kaffee-kachel__banner" role="status">{t(key)}</p>)}
      {angezeigteMeldung && <p ref={meldungsElement} className={`kaffee-kachel__meldung kaffee-kachel__meldung--${angezeigteMeldung.ton}`} role={angezeigteMeldung.ton === 'fehler' ? 'alert' : 'status'}>{meldungText(angezeigteMeldung)}</p>}
      {ladefehler && <p className="kaffee-kachel__meldung kaffee-kachel__meldung--fehler" role="alert">{meldungText(ladefehler)}</p>}
      {!stand && !ladefehler && <p className="kaffee-kachel__leer">{t('kaffeeKachel.loading')}</p>}
      {stand && zeilen.length === 0 && <p className="kaffee-kachel__leer">{t('kaffeeKachel.empty')}</p>}
      {zeilen.length > 0 && <ul className="kaffee-kachel__liste">{zeilen.map(zeileAnzeigen)}</ul>}
      {stand && <BereitListe zeilen={stand.bereit} staende={oeffnenStaende} laufend={oeffnenLaeuft}
        geoeffneteIds={new Set(zeilen.map((zeile) => zeile.decaidBatchId))} onOeffnen={oeffnen} />}
    </section>
  </div>
}
