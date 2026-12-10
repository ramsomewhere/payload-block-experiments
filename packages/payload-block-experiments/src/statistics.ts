/** Exploratory, visitor-level binary conversion statistics. No external engine. */
export type VariantSample = {
  id: string
  weight: number
  visitors: number
  convertedVisitors: number
}
export type Interval = { lower: number; upper: number }

function wilson(successes: number, total: number): Interval | null {
  if (!total) return null
  const z = 1.959963984540054
  const p = successes / total
  const zz = z * z
  const d = 1 + zz / total
  const center = (p + zz / (2 * total)) / d
  const half = z * Math.sqrt(p * (1 - p) / total + zz / (4 * total * total)) / d
  return { lower: Math.max(0, center - half), upper: Math.min(1, center + half) }
}

export function summarizeExperiment(samples: readonly VariantSample[]) {
  if (new Set(samples.map(s => s.id)).size !== samples.length ||
      samples.some(s => !Number.isSafeInteger(s.visitors) || s.visitors < 0 ||
        !Number.isSafeInteger(s.convertedVisitors) || s.convertedVisitors < 0 ||
        s.convertedVisitors > s.visitors || !Number.isFinite(s.weight) || s.weight < 0))
    return null
  const control = samples[0]
  const total = samples.reduce((sum, s) => sum + s.visitors, 0)
  if (!control || !Number.isSafeInteger(total)) return null
  const baseline = control.visitors ? control.convertedVisitors / control.visitors : null
  const baselineInterval = wilson(control.convertedVisitors, control.visitors)
  const variants = samples.map(s => {
    const rate = s.visitors ? s.convertedVisitors / s.visitors : null
    const interval = wilson(s.convertedVisitors, s.visitors)
    const difference = rate === null || baseline === null ? null : rate - baseline
    // Newcombe's hybrid score interval for the difference of independent proportions.
    const differenceInterval = s.id !== control.id && interval && baselineInterval &&
      difference !== null && rate !== null && baseline !== null
      ? {
          lower: Math.max(-1, difference - Math.hypot(rate - interval.lower, baselineInterval.upper - baseline)),
          upper: Math.min(1, difference + Math.hypot(interval.upper - rate, baseline - baselineInterval.lower)),
        } : null
    return {
      id: s.id, rate, interval,
      difference: s.id === control.id ? null : difference,
      differenceInterval,
      relativeLift: s.id !== control.id && difference !== null && baseline !== null && baseline > 0
        ? difference / baseline : null,
      expectedVisitors: total * s.weight / 100,
    }
  })
  // Conservative union-bound alert under independent assignment and equal observation
  // probability: P(any absolute cell deviation >= bound) <= .01 by Hoeffding.
  // Exposure counts are not assignment counts, so this is NOT a definitive SRM test.
  const validWeights = Math.abs(samples.reduce((sum, s) => sum + s.weight, 0) - 100) < 1e-8
  const bound = Math.sqrt(total / 2 * Math.log(2 * samples.length / .01))
  const exposureImbalance = total > 0 && validWeights && samples.length > 1 &&
    samples.some(s => (s.weight === 0 && s.visitors > 0) ||
      Math.abs(s.visitors - total * s.weight / 100) > bound)
  return { control: control.id, confidence: .95, exploratory: true as const, variants, exposureImbalance }
}
export type ExperimentStatistics = NonNullable<ReturnType<typeof summarizeExperiment>>
