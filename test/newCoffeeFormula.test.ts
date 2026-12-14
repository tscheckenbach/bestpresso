import assert from 'node:assert/strict'
import test from 'node:test'
import { weberToRing } from '../src/domain/grinder.ts'
import { GO_NUTS_REFERENCE, ringTicks, SEED_TRIAGE_FACTORS, ageTicks, correctionStep, extractionYield, plateauFlow, roastAgeDays, startEstimate, triageFactorsFromStore } from '../src/domain/newCoffeeFormula.ts'

test('Go Nuts back-calculation: choked 0.5 -> 0.8, then 0.8 at 0.8 ml/s -> ring 1.0 (Weber 6.0)', () => {
  // Shot 1: ring 0.5 = Weber 5.5, 109 s, 0.1-0.4 ml/s -> choked rule, +3 ticks.
  const first = correctionStep({ weber: 5.5, plateauFlow: 0.3 })
  assert.equal(first.reason, 'choked')
  assert.equal(first.deltaTicks, 3)
  assert.equal(weberToRing(first.weber), 0.8)
  // Shot 2: ring 0.8 = Weber 5.8 at 0.8 ml/s, target 1.0 ml/s: ln(1.0/0.8)/0.10 = 2.23 -> 2 ticks.
  const second = correctionStep({ weber: first.weber, plateauFlow: 0.8 })
  assert.equal(second.reason, 'flow')
  assert.equal(second.deltaTicks, 2)
  assert.ok(Math.abs(second.rawTicks! - 2.231) < 0.001)
  assert.equal(second.weber, 6.0)
  assert.equal(weberToRing(second.weber), 1.0)
  // With the research target 1.05 ml/s the same shot lands on 1.1 (report §4.4).
  const wider = correctionStep({ weber: 5.8, plateauFlow: 0.8 }, { ...SEED_TRIAGE_FACTORS, targetFlow: 1.05 })
  assert.equal(weberToRing(wider.weber), 1.1)
  // Shot 3: 1.0 at ~1.0 ml/s is on target.
  assert.equal(correctionStep({ weber: 6.0, plateauFlow: 0.98 }).reason, 'onTarget')
})

test('start estimate for the reference coffee is the reference itself', () => {
  const estimate = startEstimate({ agtronGround: 88.55, roastAgeDays: null, dose: 18 })
  assert.equal(estimate.weber, GO_NUTS_REFERENCE.weber)
  assert.equal(estimate.ticks, 60)
  assert.deepEqual(estimate.terms.map((term) => term.id), ['reference', 'agtron', 'age', 'dose', 'frozen', 'learned'])
  assert.equal(estimate.terms.find((term) => term.id === 'age')?.unknown, true)
})

test('start estimate terms: lighter roast finer, fresh coarser, more dose coarser, frozen coarser', () => {
  // 20 Agtron points lighter -> -5 ticks.
  assert.equal(startEstimate({ agtronGround: 108.55, dose: 18 }).weber, 5.5)
  // Darker -> coarser.
  assert.equal(startEstimate({ agtronGround: 76.55, dose: 18 }).weber, 6.3)
  // Fresh (< 7 d) +1, 19 g +0.5, frozen +1: 60 + 1 + 0.5 + 1 = 62.5 -> 63 (Math.round).
  assert.equal(startEstimate({ agtronGround: 88.55, roastAgeDays: 3, dose: 19, frozen: true }).ticks, 63)
  // Unknown Agtron counts 0 and is flagged.
  const noOmni = startEstimate({ dose: 18, roastAgeDays: 14 })
  assert.equal(noOmni.weber, 6.0)
  assert.equal(noOmni.terms.find((term) => term.id === 'agtron')?.unknown, true)
})

test('roast age term follows the spec bands', () => {
  assert.equal(ageTicks(undefined), undefined)
  assert.equal(ageTicks(0), 1)
  assert.equal(ageTicks(6), 1)
  assert.equal(ageTicks(7), 0)
  assert.equal(ageTicks(21), 0)
  assert.equal(ageTicks(35), -1)
  assert.equal(roastAgeDays('2026-09-04', new Date(2026, 8, 18)), 14)
  assert.equal(roastAgeDays('2026-09-20', new Date(2026, 8, 18)), undefined)
  assert.equal(roastAgeDays('unbekannt'), undefined)
})

test('flow correction is capped, too fast goes finer, missing flow changes nothing', () => {
  const fast = correctionStep({ weber: 6.0, plateauFlow: 3 })
  assert.equal(fast.reason, 'flowCapped')
  assert.equal(fast.deltaTicks, -6)
  assert.equal(fast.weber, 5.4)
  assert.equal(correctionStep({ weber: 6.0, choked: true }).deltaTicks, 3)
  assert.equal(correctionStep({ weber: 6.0 }).reason, 'noFlow')
})

test('taste decides only when the flow is on target, gated by the EY window', () => {
  assert.deepEqual(correctionStep({ weber: 6.0, plateauFlow: 1.0, tastes: ['sour'], ey: 17 }).deltaTicks, -1)
  assert.equal(correctionStep({ weber: 6.0, plateauFlow: 1.0, tastes: ['sour'] }).reason, 'tasteSour')
  assert.equal(correctionStep({ weber: 6.0, plateauFlow: 1.0, tastes: ['sour'], ey: 20 }).reason, 'onTarget')
  assert.equal(correctionStep({ weber: 6.0, plateauFlow: 1.0, tastes: ['bitter'], ey: 23 }).deltaTicks, 1)
  assert.equal(correctionStep({ weber: 6.0, plateauFlow: 1.0, tastes: ['bitter'], ey: 21 }).reason, 'onTarget')
  assert.equal(correctionStep({ weber: 6.0, plateauFlow: 0.8, tastes: ['sour'], ey: 15 }).reason, 'flow')
})

test('triage factors read the KV mirror and fall back to the seed', () => {
  assert.deepEqual(triageFactorsFromStore(null), SEED_TRIAGE_FACTORS)
  const mirrored = triageFactorsFromStore({ b_log_fluss: { wert: 0.112, einheit: '1/Strich', vertrauen: 'mittel' }, q_ziel: { wert: '1.05' }, dosis_je_g: { wert: 'x' } })
  assert.equal(mirrored.logFlowPerTick, 0.112)
  assert.equal(mirrored.targetFlow, 1.05)
  assert.equal(mirrored.dosePerGram, 0.5)
  assert.equal(triageFactorsFromStore([{ name: 'agtron_je_punkt', wert: -0.3 }]).agtronPerPoint, -0.3)
  assert.equal(triageFactorsFromStore({ parameter: { gefroren: 2 } }).frozen, 2)
  assert.equal(triageFactorsFromStore({ b_log_fluss: 0 }).logFlowPerTick, 0.10)
})

test('plateau flow averages flow while pressure is within 90 % of the peak', () => {
  const samples = [
    { pressure: 1, flow: 4 }, { pressure: 3, flow: 2 }, { pressure: 5.5, flow: 1.4 },
    { pressure: 6, flow: 1.0 }, { pressure: 5.9, flow: 1.1 }, { pressure: 5.6, flow: 1.2 }, { pressure: 2, flow: 3 },
  ]
  // 90 % of 6 = 5.4 -> samples 5.5, 6, 5.9, 5.6.
  assert.ok(Math.abs(plateauFlow(samples)! - 1.175) < 1e-9)
  assert.equal(plateauFlow([]), undefined)
  assert.equal(extractionYield(9, 36, 18), 18)
  assert.equal(extractionYield(9, 36, 0), undefined)
})

test('learned start offset from the VM shifts the estimate; contract ticks count on the ring scale', () => {
  const factors = triageFactorsFromStore({ start_versatz_gelernt: { wert: -2, einheit: 'Strich', vertrauen: 'mittel' } })
  assert.equal(factors.learnedStartOffset, -2)
  assert.equal(startEstimate({ agtronGround: 88.55, dose: 18 }, factors).weber, 5.8)
  assert.equal(ringTicks(1.0), 10)
  assert.equal(ringTicks(0.8), 8)
  assert.equal(ringTicks(weberToRing(6.0)), 10)
})
