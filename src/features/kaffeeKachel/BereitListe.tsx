import { useEffect, useRef, useState } from 'react'
import { dateFormatter, formatNumber, t } from '../../i18n/index.ts'
import { useStableEvent } from '../../utils/useStableEvent.ts'
import { getKaffeeStoreValue } from '../newCoffee/newCoffeeApi.ts'
import { OeffnenAbfrage } from './bereit.ts'
import type { BereitZeile, OeffnenStand } from './bereit.ts'
import { kaffeeSyncApi } from './kaffeeSyncApi.ts'

interface BereitListeProps {
  zeilen: BereitZeile[]
  onEnde: () => Promise<void>
}

/** Uses the parent's batch/bean snapshot; polling reads only the plugin status and profile mirror. */
export function BereitListe({ zeilen, onEnde }: BereitListeProps) {
  const abfrage = useRef<OeffnenAbfrage | null>(null)
  const [staende, setStaende] = useState<ReadonlyMap<string, OeffnenStand>>(() => new Map())
  const [laufend, setLaufend] = useState(false)
  const beendet = useStableEvent((stand: OeffnenStand) => {
    setLaufend(false)
    if (stand.angenommen && (stand.zustand === 'fertig' || stand.zustand === 'kein_profil')) void onEnde()
  })

  useEffect(() => {
    const neu = new OeffnenAbfrage(kaffeeSyncApi, () => getKaffeeStoreValue<unknown>('profile'), (stand) => {
      setStaende((alt) => new Map(alt).set(stand.zeile.decaidBatchId, stand))
      setLaufend(stand.zustand === 'berechnet')
    }, beendet)
    abfrage.current = neu
    return () => {
      neu.stop()
      abfrage.current = null
    }
  }, [beendet])

  // An openDate may arrive on the regular refresh before the analysis ends. Keep that row's feedback
  // mounted, including the no-profile fallback after reload, so the user can still see what happened.
  const sichtbar = new Map(zeilen.map((zeile) => [zeile.decaidBatchId, zeile]))
  for (const [id, stand] of staende) if (stand.angenommen || stand.zustand === 'berechnet') sichtbar.set(id, stand.zeile)

  const hinweis = (stand: OeffnenStand): string | null => {
    if (stand.hinweis) return t(stand.hinweis)
    if (stand.zustand === 'berechnet') return t('kaffeeKachel.bereit.berechnet')
    if (stand.zustand === 'kein_profil') return t('kaffeeKachel.bereit.keinProfil')
    if (stand.zustand === 'fertig') return t('kaffeeKachel.bereit.fertig')
    return null
  }

  return <section className="kaffee-kachel__bereit" aria-labelledby="kaffee-kachel-bereit">
    <h3 id="kaffee-kachel-bereit" className="kaffee-kachel__label">{t('kaffeeKachel.bereit.title')}</h3>
    {sichtbar.size === 0 && <p className="kaffee-kachel__leer">{t('kaffeeKachel.bereit.leer')}</p>}
    <ul className="kaffee-kachel__liste">
      {[...sichtbar.values()].map((zeile) => {
        const stand = staende.get(zeile.decaidBatchId)
        const meldung = stand ? hinweis(stand) : null
        const roestung = zeile.roestDatum
          ? t('kaffeeKachel.bereit.roestung', { date: dateFormatter({ day: 'numeric', month: 'short', year: 'numeric' }).format(zeile.roestDatum) })
          : t('kaffeeKachel.bereit.roestungUnbekannt')
        return <li key={zeile.decaidBatchId} className="kaffee-kachel__zeile">
          <span className="kaffee-kachel__kaffee">{zeile.kaffee}</span>
          <span className="kaffee-kachel__meta">{zeile.roester ? `${zeile.roester} · ` : ''}{roestung}</span>
          {zeile.tageSeitRoestung !== null && <span className="kaffee-kachel__meta">{t('kaffeeKachel.bereit.tage', { days: formatNumber(zeile.tageSeitRoestung) })}</span>}
          <button type="button" className="kaffee-kachel__auswahl"
            disabled={laufend || stand?.angenommen || stand?.hinweis === 'kaffeeKachel.bereit.zeitAbgelaufen'}
            aria-label={t('kaffeeKachel.bereit.oeffnenAria', { coffee: zeile.kaffee })}
            onClick={() => abfrage.current?.start(zeile)}>{t('kaffeeKachel.bereit.oeffnen')}</button>
          {meldung && <p className={`kaffee-kachel__meldung kaffee-kachel__meldung--${stand?.zustand === 'fehler' ? 'fehler' : 'hinweis'}`}
            role={stand?.zustand === 'fehler' ? 'alert' : 'status'}>{meldung}</p>}
        </li>
      })}
    </ul>
  </section>
}
