import { dateFormatter, plural, t } from '../../i18n/index.ts'
import { hinweisKey, oeffnenGesperrt, sichtbareBereitZeilen } from './bereit.ts'
import type { BereitZeile, OeffnenStand } from './bereit.ts'

interface BereitListeProps {
  zeilen: BereitZeile[]
  staende: ReadonlyMap<string, OeffnenStand>
  geoeffneteIds: ReadonlySet<string>
  laufend: boolean
  onOeffnen: (zeile: BereitZeile) => void
}

/** The tile owns the opening lifecycle; closing this view never stops a running query. */
export function BereitListe({ zeilen, staende, geoeffneteIds, laufend, onOeffnen }: BereitListeProps) {
  const sichtbar = sichtbareBereitZeilen(zeilen, staende, geoeffneteIds)

  return <section className="kaffee-kachel__bereit" aria-labelledby="kaffee-kachel-bereit">
    <h3 id="kaffee-kachel-bereit" className="kaffee-kachel__label">{t('kaffeeKachel.bereit.title')}</h3>
    {sichtbar.length === 0 && <p className="kaffee-kachel__leer">{t('kaffeeKachel.bereit.leer')}</p>}
    <ul className="kaffee-kachel__liste">
      {sichtbar.map((zeile) => {
        const stand = staende.get(zeile.decaidBatchId)
        const key = hinweisKey(stand)
        const meldung = key ? t(key) : null
        const roestung = zeile.roestDatum
          ? t('kaffeeKachel.bereit.roestung', { date: dateFormatter({ day: 'numeric', month: 'short', year: 'numeric' }).format(zeile.roestDatum) })
          : t('kaffeeKachel.bereit.roestungUnbekannt')
        return <li key={zeile.decaidBatchId} className="kaffee-kachel__zeile">
          <span className="kaffee-kachel__kaffee">{zeile.kaffee}</span>
          <span className="kaffee-kachel__meta">{zeile.roester ? `${zeile.roester} · ` : ''}{roestung}</span>
          {zeile.tageSeitRoestung !== null && <span className="kaffee-kachel__meta">{plural('kaffeeKachel.bereit.tage', zeile.tageSeitRoestung)}</span>}
          <button type="button" className="kaffee-kachel__auswahl"
            disabled={oeffnenGesperrt(stand, laufend)}
            aria-label={t('kaffeeKachel.bereit.oeffnenAria', { coffee: zeile.kaffee })}
            onClick={() => onOeffnen(zeile)}>{t('kaffeeKachel.bereit.oeffnen')}</button>
          {meldung && <p className={`kaffee-kachel__meldung kaffee-kachel__meldung--${stand?.zustand === 'fehler' ? 'fehler' : 'hinweis'}`}
            role={stand?.zustand === 'fehler' ? 'alert' : 'status'}>{meldung}</p>}
        </li>
      })}
    </ul>
  </section>
}
