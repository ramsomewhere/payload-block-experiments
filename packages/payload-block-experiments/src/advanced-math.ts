/** Aggregate data only. All rates use unique, consented first assignments. */
export type AdvancedVariant = {
  id: string
  label: string
  weight: number
  assigned: number
  exposures: number
  convertedVisitors: number
  matureAssigned: number
  matureConvertedVisitors: number
}
type Cohort = { variant: string; assigned: number; convertedVisitors: number }
export type Dimension = 'device' | 'campaign' | 'locale'
export type AdvancedReport = {
  asOf: string
  windowDays: number
  variants: AdvancedVariant[]
  daily: (Cohort & { date: string })[]
  segments: (Cohort & { dimension: Dimension; value: string })[]
  warnings: string[]
}
export type PlanInput = {
  baseline: number
  mde: number
  alpha: number
  power: number
  variantShare: number
  perDay: number
  windowDays: number
}
type Interval = { lower: number; upper: number }
type Allocation = Pick<AdvancedVariant, 'assigned' | 'weight'>
const count = (n: number) => Number.isSafeInteger(n) && n >= 0
const probability = (p: number) => p > 0 && p < 1 && Number.isFinite(p)

// Invert the positive half of the standard normal CDF. Integrating its
// density gives Phi(z) = .5 + phi(z) * (z + z^3/3 + z^5/15 + ...).
function quantile(p: number) {
  if (!(p > 0.5 && p < 1)) throw RangeError('Choose a less extreme alpha or power.')
  let lo = 0,
    hi = 9
  for (let i = 0; i < 50; i++) {
    const z = (lo + hi) / 2
    let term = z,
      sum = z
    for (let j = 3; j < 401; j += 2) {
      term *= (z * z) / j
      sum += term
      if (term <= sum * Number.EPSILON) break
    }
    if (0.5 + (Math.exp((-z * z) / 2) * sum) / Math.sqrt(2 * Math.PI) < p) lo = z
    else hi = z
  }
  return hi
}

/** Fleiss normal approximation, two-sided, fixed horizon, two independent arms. */
export function samplePlan(input: PlanInput) {
  const { baseline, mde, alpha, power, variantShare: w, perDay, windowDays } = input
  const target = baseline + mde
  if (!probability(baseline) || !probability(mde) || !probability(target))
    throw RangeError(
      'Baseline and absolute increase must be positive and add up to less than 100%.',
    )
  if (!probability(alpha) || !probability(power) || power <= 0.5)
    throw RangeError('Use an alpha between 0% and 100% and power above 50% and below 100%.')
  if (!probability(w) || !count(perDay) || !perDay || !count(windowDays))
    throw RangeError(
      'Both arms need traffic. Enter a positive whole number of assignments per day.',
    )
  const pooled = baseline * (1 - w) + target * w
  const underNull = (pooled * (1 - pooled)) / (w * (1 - w))
  const underAlternative = (baseline * (1 - baseline)) / (1 - w) + (target * (1 - target)) / w
  const n =
    ((quantile(1 - alpha / 2) * Math.sqrt(underNull) +
      quantile(power) * Math.sqrt(underAlternative)) /
      mde) **
    2
  const control = Math.ceil((1 - w) * n),
    variant = Math.ceil(w * n)
  const total = control + variant
  const enrollmentDays = Math.ceil(total / perDay)
  const days = enrollmentDays + windowDays
  if (!count(total) || !count(days) || !control || !variant)
    throw RangeError('The design exceeds numeric precision. Try a larger detectable effect.')
  const sparse =
    Math.min(
      control * baseline,
      control * (1 - baseline),
      variant * target,
      variant * (1 - target),
    ) < 10
  return { control, variant, total, enrollmentDays, days, sparse }
}

const logRootTau = Math.log(2 * Math.PI) / 2
function correction(x: number) {
  // Stirling remainder for x >= 12, through x^-11.
  const z = 1 / (x * x)
  return (
    (1 / 12 +
      z * (-1 / 360 + z * (1 / 1260 + z * (-1 / 1680 + z * (1 / 1188 - (z * 691) / 360360))))) /
    x
  )
}
function logGamma(x: number) {
  let shift = 0
  while (x < 12) {
    shift -= Math.log(x)
    x++
  }
  return shift + (x - 0.5) * Math.log(x) - x + logRootTau + correction(x)
}

// log Gamma(n+a) - n log(n) + n. Removing the large terms analytically
// keeps both mixture tests stable when millions of observations are balanced.
function scaledGamma(n: number, a: number) {
  const x = n + a
  if (n === 0) return logGamma(a)
  if (x < 12) return logGamma(x) - n * Math.log(n) + n
  return (a - 0.5) * Math.log(x) + n * Math.log1p(a / n) - a + logRootTau + correction(x)
}
function logMixtureAtMLE(cells: number[], n: number) {
  const prior = cells.length / 2
  return (
    logGamma(prior) -
    scaledGamma(n, prior) +
    cells.reduce((sum, cell) => sum + scaledGamma(cell, 0.5) - logGamma(0.5), 0)
  )
}
function deviance(observed: number, expected: number) {
  if (!observed) return expected
  if (!expected) return Infinity
  const delta = observed - expected
  return (
    observed *
      (Math.abs(delta) < expected / 2
        ? Math.log1p(delta / expected)
        : Math.log(observed / expected)) -
    delta
  )
}

/** Invert the Jeffreys beta-binomial mixture e-process at 1/alpha. */
export function bernoulliSequence(successes: number, n: number, alpha: number): Interval {
  if (!count(successes) || !count(n) || successes > n || !probability(alpha))
    throw RangeError('Invalid Bernoulli sample or alpha.')
  if (!n) return { lower: 0, upper: 1 }
  const failures = n - successes
  const threshold = -Math.log(alpha) - logMixtureAtMLE([successes, failures], n)
  function boundary(outside: number) {
    let inside = successes / n
    for (let i = 0; i < 58; i++) {
      const p = (inside + outside) / 2
      if (p === inside || p === outside) break
      if (deviance(successes, n * p) + deviance(failures, n * (1 - p)) >= threshold) outside = p
      else inside = p
    }
    return outside
  }
  return { lower: successes ? boundary(0) : 0, upper: failures ? boundary(1) : 1 }
}

export type AssignmentCheck = {
  status: 'insufficient' | 'mismatch' | 'clear'
  p: number | null
}
export function assignmentCheck(arms: readonly Allocation[]): AssignmentCheck {
  const n = arms.reduce((sum, arm) => sum + arm.assigned, 0)
  const weight = arms.reduce((sum, arm) => sum + arm.weight, 0)
  if (
    !count(n) ||
    Math.abs(weight - 100) > 1e-8 ||
    arms.some((v) => !count(v.assigned) || !Number.isFinite(v.weight) || v.weight < 0)
  )
    throw RangeError('Invalid assignment counts or traffic split.')
  if (arms.some((v) => v.weight === 0 && v.assigned > 0)) return { status: 'mismatch', p: 0 }
  const active = arms.filter((v) => v.weight > 0)
  if (active.length < 2 || active.some((v) => (n * v.weight) / weight < 5))
    return { status: 'insufficient', p: null }
  const logE =
    logMixtureAtMLE(
      active.map((v) => v.assigned),
      n,
    ) + active.reduce((sum, v) => sum + deviance(v.assigned, (n * v.weight) / weight), 0)
  const p = Math.exp(-Math.max(0, logE))
  return { status: p <= 0.01 ? 'mismatch' : 'clear', p }
}

type Comparison = {
  id: string
  rate: number | null
  difference: number | null
  interval: Interval | null
  direction: 'higher' | 'lower' | 'uncertain' | null
}

export function analyzeReport(report: AdvancedReport) {
  const { variants, warnings } = report
  const ids = new Set(variants.map((v) => v.id))
  if (
    !variants.length ||
    ids.size !== variants.length ||
    !count(report.windowDays) ||
    !Number.isFinite(Date.parse(report.asOf)) ||
    !Array.isArray(warnings) ||
    warnings.some((message) => typeof message !== 'string') ||
    variants.some(
      (v) =>
        !v.id ||
        typeof v.label !== 'string' ||
        !count(v.exposures) ||
        !count(v.convertedVisitors) ||
        v.convertedVisitors > v.assigned ||
        !count(v.matureAssigned) ||
        v.matureAssigned > v.assigned ||
        !count(v.matureConvertedVisitors) ||
        v.matureConvertedVisitors > v.matureAssigned ||
        v.matureConvertedVisitors > v.convertedVisitors ||
        v.convertedVisitors - v.matureConvertedVisitors > v.assigned - v.matureAssigned,
    )
  )
    throw RangeError('Inconsistent experiment report.')
  const invalidCohort = (c: Cohort) =>
    !ids.has(c.variant) ||
    !count(c.assigned) ||
    !count(c.convertedVisitors) ||
    c.convertedVisitors > c.assigned
  if (
    !Array.isArray(report.daily) ||
    !Array.isArray(report.segments) ||
    report.daily.some(
      (row) =>
        invalidCohort(row) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(row.date) ||
        !Number.isFinite(Date.parse(row.date)),
    ) ||
    report.segments.some(
      (row) =>
        invalidCohort(row) ||
        typeof row.value !== 'string' ||
        !['device', 'campaign', 'locale'].includes(row.dimension),
    )
  )
    throw RangeError('Inconsistent cohort data.')
  const srm = assignmentCheck(variants)
  const active = variants.filter((v) => v.weight > 0)
  const issues = [...warnings]
  if (srm.status === 'mismatch')
    issues.push(
      'Assignment counts conflict with the configured traffic split. Check eligibility and assignment logging.',
    )
  if (!variants[0].weight || active.length < 2)
    issues.push('A control and a comparison variant must both receive traffic.')
  if (active.some((v) => v.matureAssigned && !v.exposures))
    issues.push(
      'An allocated variant has completed follow-up without any recorded exposure. Check rendering and tracking.',
    )
  const ready =
    !issues.length && srm.status === 'clear' && active.every((v) => v.matureAssigned > 0)
  // Simultaneous arm coverage gives all contrasts against the shared control.
  const bounds = ready
    ? variants.map((v) =>
        bernoulliSequence(v.matureConvertedVisitors, v.matureAssigned, 0.05 / active.length),
      )
    : null
  const rates = variants.map((v) =>
    v.matureAssigned ? v.matureConvertedVisitors / v.matureAssigned : null,
  )
  const arms = variants.map((v, i): Comparison => {
    const rate = rates[i]
    if (!bounds || !i || rate === null || rates[0] === null || !v.weight)
      return { id: v.id, rate, difference: null, interval: null, direction: null }
    const lower = bounds[i].lower - bounds[0].upper,
      upper = bounds[i].upper - bounds[0].lower
    return {
      id: v.id,
      rate,
      difference: rate - rates[0],
      interval: { lower, upper },
      direction: lower > 0 ? 'higher' : upper < 0 ? 'lower' : 'uncertain',
    }
  })
  const signal = arms.some((a) => a.direction === 'higher' || a.direction === 'lower')
  const state = issues.length
    ? 'blocked'
    : !ready
      ? 'collecting'
      : signal
        ? 'signal'
        : 'inconclusive'
  return { state, issues, srm, arms } as const
}
