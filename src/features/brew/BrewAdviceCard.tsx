import { useEffect, useState } from 'react'
import { formatDecimal, t } from '../../i18n/index.ts'
import { brewAdviceChange, brewAdviceConfidencePercent, loadBrewAdvice, type BrewAdvice } from './brewAdvice.ts'
import './brewAdvice.css'

/**
 * The advice for one finished pull, read from the store the kaffee-sync plugin fills. Renders
 * nothing at all while loading and nothing when no advice exists - a pull the engine has not judged
 * yet must not leave an empty box behind on the result surface.
 */
export function BrewAdviceCard({ shotId }: { shotId: string }) {
  // Keyed by shot id rather than reset inside the effect: switching pulls must never show the
  // previous pull's advice for a frame, and the effect stays free of a synchronous setState.
  const [loaded, setLoaded] = useState<{ shotId: string; advice?: BrewAdvice }>()
  useEffect(() => {
    let active = true
    void loadBrewAdvice(shotId).then((advice) => { if (active) setLoaded({ shotId, advice }) })
    return () => { active = false }
  }, [shotId])

  const advice = loaded?.shotId === shotId ? loaded.advice : undefined
  if (!advice) return null
  const change = brewAdviceChange(advice)
  const percent = brewAdviceConfidencePercent(advice)
  const ruleLine = !advice.rule ? undefined
    : percent === undefined ? t('brewAdvice.rule', { rule: advice.rule })
      : t('brewAdvice.ruleWithConfidence', { rule: advice.rule, percent: String(percent) })

  return <section className="brew-advice" aria-label={t('brewAdvice.region')}>
    {/* The sentence comes ready-made from the engine and is the one thing read from 60 cm away. */}
    <p className="brew-advice__action">{advice.text}</p>
    {change?.newValue !== undefined
      && <p className="brew-advice__value">{t('brewAdvice.newValue', { value: formatDecimal(change.newValue, 1) })}</p>}
    {ruleLine && <p className="brew-advice__rule">{ruleLine}</p>}
    {advice.observations.length > 0 && <ul className="brew-advice__observations">
      {advice.observations.map((observation) => <li key={observation}>{observation}</li>)}
    </ul>}
  </section>
}
