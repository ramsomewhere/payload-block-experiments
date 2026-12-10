/** Full-factorial draft planning. This does not mutate Payload content or activate tests. */
export type Factor = { key: string; levels: readonly string[] }
export type FactorialCombination = { levels: Record<string, string>; weight: number }

export function planFactorial(factors: readonly Factor[], limit = 16): FactorialCombination[] {
  if (!Number.isSafeInteger(limit) || limit < 2 || limit > 100 ||
      factors.length < 2 || factors.length > 6)
    throw Error('Provide 2–6 factors and a combination limit of 2–100')
  const keys = new Set<string>()
  let count = 1
  for (const factor of factors) {
    if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(factor.key) ||
        ['constructor', 'prototype', '__proto__'].includes(factor.key) ||
        keys.has(factor.key) || factor.levels.length < 2 ||
        new Set(factor.levels).size !== factor.levels.length ||
        factor.levels.some(level => typeof level !== 'string' || !level.trim() || level.length > 128))
      throw Error('Factor keys and level IDs must be unique and valid')
    keys.add(factor.key)
    count *= factor.levels.length
    if (count > limit) throw Error('Too many combinations for the configured limit')
  }
  // Preserve input order: the first combination is the control.
  let combinations: Record<string, string>[] = [{}]
  for (const factor of factors)
    combinations = combinations.flatMap(previous =>
      factor.levels.map(level => ({ ...previous, [factor.key]: level })))
  const weight = Math.floor(100 / count)
  return combinations.map((levels, index) => ({
    levels, weight: weight + (index < 100 % count ? 1 : 0),
  }))
}
