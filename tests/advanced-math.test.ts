import assert from 'node:assert/strict'
import test from 'node:test'
import {
  analyzeReport,
  assignmentCheck,
  bernoulliSequence,
  samplePlan,
  type AdvancedReport,
  type AdvancedVariant,
} from '../packages/payload-block-experiments/src/advanced-math'

const design = {
  baseline: 0.1,
  mde: 0.02,
  alpha: 0.05,
  power: 0.8,
  variantShare: 0.5,
  perDay: 1000,
  windowDays: 7,
}
const arm = (id: string, assigned: number, converted: number, weight = 50): AdvancedVariant => ({
  id,
  label: id,
  weight,
  assigned,
  exposures: assigned,
  convertedVisitors: converted,
  matureAssigned: assigned,
  matureConvertedVisitors: converted,
})
const report = (...variants: AdvancedVariant[]): AdvancedReport => ({
  asOf: '2026-01-02T03:04:05.000Z',
  windowDays: 7,
  warnings: [],
  variants,
  daily: [],
  segments: [],
})
function close(actual: number, expected: number, tolerance = 1e-10) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} vs ${expected}`)
}

test('Fleiss sample plan uses weighted pooling, rounds each arm up and waits for follow-up', () => {
  // Independent fixtures from the two-variance formula with Python NormalDist.inv_cdf.
  assert.deepEqual(samplePlan(design), {
    control: 3841,
    variant: 3841,
    total: 7682,
    enrollmentDays: 8,
    days: 15,
    sparse: false,
  })
  const unequal = samplePlan({ ...design, variantShare: 0.25 })
  assert.equal(unequal.control, 7556)
  assert.equal(unequal.variant, 2519)
  assert.equal(unequal.days, 18)
  const strict = samplePlan({
    ...design,
    baseline: 0.4,
    mde: 0.05,
    alpha: 0.01,
    power: 0.9,
    variantShare: 0.75,
  })
  assert.equal(strict.control, 1942)
  assert.equal(strict.variant, 5826)
  assert.ok(samplePlan({ ...design, baseline: 0.001, mde: 0.5 }).sparse)
})

test('invalid planning inputs and unattainable precision never yield plausible estimates', () => {
  for (const bad of [
    { baseline: 0 },
    { mde: 0 },
    { mde: 0.9 },
    { power: 1 },
    { power: 0.5 },
    { alpha: 0 },
    { variantShare: 1 },
    { variantShare: -1 },
    { perDay: 0 },
    { perDay: NaN },
    { windowDays: -1 },
    { mde: 1e-15 },
  ])
    assert.throws(() => samplePlan({ ...design, ...bad }))
})

test('mixture inversion handles boundaries, symmetry and large counts', () => {
  const interval = bernoulliSequence(10, 100, 0.025)
  close(interval.lower, 0.02647286092490745)
  close(interval.upper, 0.23685885662405337)
  close(bernoulliSequence(90, 100, 0.025).lower, 1 - interval.upper)
  close(bernoulliSequence(0, 100, 0.025).upper, 0.06354217690332636)
  assert.equal(bernoulliSequence(0, 100, 0.025).lower, 0)
  assert.equal(bernoulliSequence(5, 5, 0.025).upper, 1)
  close(bernoulliSequence(20000, 1000000, 0.05).lower, 0.0193763359735817)
  assert.deepEqual(bernoulliSequence(0, 0, 0.05), { lower: 0, upper: 1 })
  for (const args of [
    [1, 0, 0.05],
    [-1, 3, 0.05],
    [0, 1.2, 0.05],
    [1, 3, 0],
  ])
    assert.throws(() => bernoulliSequence(args[0], args[1], args[2]))
})

test('assignment SRM uses exact multinomial mixture odds and protects small or impossible cells', () => {
  const check = (n: number[], weights: number[]) =>
    assignmentCheck(n.map((assigned, i) => ({ assigned, weight: weights[i] })))
  assert.equal(check([8, 1], [50, 50]).status, 'insufficient')
  assert.equal(check([98, 2], [99, 1]).p, null)
  assert.equal(check([100, 0], [100, 0]).status, 'insufficient')
  assert.equal(check([80, 20, 0], [80, 20, 0]).status, 'clear')
  assert.equal(check([99, 1], [100, 0]).status, 'mismatch')
  close(check([65, 35], [50, 50]).p!, 0.13015712037741495)
  close(check([80, 20], [50, 50]).p!, 5.35493559265e-8, 1e-16)
  const multi = check([25, 10, 65], [100 / 3, 100 / 3, 100 / 3])
  assert.equal(multi.status, 'mismatch')
  close(multi.p!, 3.19743622521e-9, 1e-17)
  assert.throws(() => check([5, 5], [50, 40]))
  assert.throws(() => check([-1, 1], [50, 50]))
})

test('only mature assignments enter simultaneous differences and all quality gates suppress signals', () => {
  const a = arm('A', 10000, 1000)
  const b = arm('B', 10000, 2500)
  const data = report(a, b)
  const result = analyzeReport(data)
  assert.equal(result.state, 'signal')
  assert.equal(result.arms[1].direction, 'higher')
  close(result.arms[1].difference!, 0.15)
  assert.equal(analyzeReport(report(b, a)).arms[1].direction, 'lower')
  const pending = { ...b, matureAssigned: 5000, matureConvertedVisitors: 500 }
  const mixed = analyzeReport(report(a, { ...pending, exposures: 20000 }))
  assert.equal(mixed.state, 'inconclusive')
  assert.equal(mixed.arms[1].difference, 0)
  assert.equal(mixed.srm.p, result.srm.p)
  const immature = analyzeReport(report(a, { ...b, matureAssigned: 0, matureConvertedVisitors: 0 }))
  assert.equal(immature.state, 'collecting')
  assert.equal(immature.arms[1].direction, null)
  for (const bad of [
    { ...data, warnings: ['Conflicting assignments'] },
    report(a, arm('B', 50000, 25000)),
    report({ ...a, exposures: 0 }, b),
    report(arm('A', 0, 0, 0), arm('B', 10000, 2500, 100)),
  ]) {
    const blocked = analyzeReport(bad)
    assert.equal(blocked.state, 'blocked')
    assert.equal(blocked.arms[1].direction, null)
    assert.equal(blocked.arms[1].interval, null)
  }
  assert.throws(() => analyzeReport(report(a, { ...b, matureConvertedVisitors: 2501 })))
  assert.throws(() => analyzeReport(report(a, a)))
  const three = analyzeReport(
    report(...[a, b, arm('C', 10000, 1100)].map((v) => ({ ...v, weight: 100 / 3 }))),
  )
  assert.ok(three.arms[1].interval!.lower < result.arms[1].interval!.lower)
  assert.ok(three.arms[1].interval!.upper > result.arms[1].interval!.upper)
})

test('seeded null simulation checks repeated looks across three arms and monitored assignment SRM', () => {
  let seed = 0x621197
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2 ** 32
  }
  let missed = 0,
    mismatched = 0
  for (let trial = 0; trial < 400; trial++) {
    const totals = [0, 0, 0],
      outcomes = [0, 0, 0]
    let miss = false,
      mismatch = false
    for (let i = 1; i <= 600; i++) {
      const arm = Math.floor(random() * 3)
      totals[arm]++
      outcomes[arm] += Number(random() < 0.1)
      if (i % 20) continue
      const check = assignmentCheck(totals.map((assigned) => ({ assigned, weight: 100 / 3 })))
      mismatch ||= check.status === 'mismatch'
      for (let j = 0; j < 3; j++) {
        const interval = bernoulliSequence(outcomes[j], totals[j], 0.05 / 3)
        miss ||= interval.lower > 0.1 || interval.upper < 0.1
      }
    }
    missed += Number(miss)
    mismatched += Number(mismatch)
  }
  // Regression smoke test only. The time-uniform guarantee follows from Ville's inequality.
  assert.ok(missed <= 20, String(missed))
  assert.ok(mismatched <= 4, String(mismatched))
})

test('the collapsed admin panel does not fetch or display data, and a draft still offers planning', async () => {
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { default: AdvancedPanel, AdvancedResults } =
    await import('../packages/payload-block-experiments/src/advanced-panel')
  const closed = renderToStaticMarkup(createElement(AdvancedPanel, { url: '/private/example' }))
  assert.match(closed, /Advanced statistics/)
  assert.doesNotMatch(closed, /private|Sample size|Loading/)
  const empty = renderToStaticMarkup(
    createElement(AdvancedResults, {
      report: report(arm('A', 0, 0), arm('B', 0, 0)),
    }),
  )
  assert.match(empty, /No assignments yet/)
  assert.match(empty, /Sample size/)
  assert.doesNotMatch(empty, /No mismatch detected|Higher than control/)
})

test('advanced report distinguishes delayed outcomes from all-assignment data and labels segments as exploratory', async () => {
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { AdvancedResults } =
    await import('../packages/payload-block-experiments/src/advanced-panel')
  const data = report(arm('A', 10000, 1000), arm('B', 10000, 2500))
  data.daily.push({ date: '2026-01-01', variant: 'A', assigned: 142, convertedVisitors: 17 })
  data.segments.push({
    dimension: 'device',
    value: 'Phone',
    variant: 'A',
    assigned: 142,
    convertedVisitors: 17,
  })
  const markup = renderToStaticMarkup(createElement(AdvancedResults, { report: data }))
  assert.match(markup, /Higher than control/)
  assert.match(markup, /95%/)
  assert.match(markup, /2026-01-01/)
  assert.match(markup, /Phone/)
  assert.match(markup, /Exploratory/)
  assert.match(markup, /11.97%/)
  data.warnings = ['Delayed event import']
  const blocked = renderToStaticMarkup(createElement(AdvancedResults, { report: data }))
  assert.match(blocked, /Delayed event import/)
  assert.doesNotMatch(blocked, /Higher than control/)
})

test('malformed breakdowns cannot produce convincing charts or rates', () => {
  const data = report(arm('A', 35, 2), arm('B', 35, 1))
  data.daily.push({ date: '2026-03-01', variant: 'unknown', assigned: 1, convertedVisitors: 2 })
  assert.throws(() => analyzeReport(data))
})

test('small but detectable changes keep their sign and precision in the evidence table', async () => {
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { AdvancedResults } =
    await import('../packages/payload-block-experiments/src/advanced-panel')
  const data = report(arm('Control', 1e10, 10000000), arm('Treatment', 1e10, 10400000))
  const markup = renderToStaticMarkup(createElement(AdvancedResults, { report: data }))
  assert.match(markup, /Higher than control/)
  assert.doesNotMatch(markup, /\+0\.00</)
})
