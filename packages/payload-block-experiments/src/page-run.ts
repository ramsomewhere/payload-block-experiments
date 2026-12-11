import { selectPageVariant } from './page-routing.js'

export type PageRunVariant = Readonly<{
  id: string
  pageID: string
  path: string
  weight: number
}>
export type PageRunDefinition = Readonly<{
  id: string
  tenant?: string
  goal: string
  /** Snapshotted at launch. Runs created before v0.3 only supported clicks. */
  goalSource?: 'click' | 'business'
  windowDays?: number
  control: string
  variants: readonly PageRunVariant[]
}>
export type PageRun = PageRunDefinition & Readonly<{
  state: 'active' | 'paused' | 'finished'
  startedAt: number
  updatedAt: number
  endedAt: number | null
  winner: string | null
}>

function validPath(path: string) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || /[\\?#]/.test(path)) return false
  try {
    const decoded = decodeURIComponent(path)
    return !decoded.startsWith('//') && !/[\\?#\u0000-\u001f]/.test(decoded) &&
      !decoded.split('/').some(s => s === '.' || s === '..')
  } catch { return false }
}

function nonempty(value: string) {
  return typeof value === 'string' && !!value.trim()
}

/** A run is a new immutable traffic allocation, not a mutable page document. */
export function startPageRun(definition: PageRunDefinition, now: number): PageRun {
  if (![definition.id, definition.goal, definition.control].every(nonempty) ||
      (definition.goalSource !== undefined && !['click', 'business'].includes(definition.goalSource)) ||
      (definition.tenant !== undefined && typeof definition.tenant !== 'string') ||
      !Number.isSafeInteger(now) || now < 0 ||
      (definition.windowDays !== undefined && (!Number.isInteger(definition.windowDays) || definition.windowDays < 1 || definition.windowDays > 90)) ||
      definition.variants.length < 2 || definition.variants.length > 100)
    throw Error('Invalid page experiment run')
  const ids = new Set<string>(), pages = new Set<string>(), paths = new Set<string>()
  let total = 0
  for (const variant of definition.variants) {
    if (!nonempty(variant.id) || !nonempty(variant.pageID) || !validPath(variant.path) ||
        ids.has(variant.id) || pages.has(variant.pageID) || paths.has(variant.path) ||
        !Number.isFinite(variant.weight) || variant.weight < 0 || variant.weight > 100)
      throw Error('Invalid or duplicate run variant')
    ids.add(variant.id); pages.add(variant.pageID); paths.add(variant.path)
    total += variant.weight
  }
  if (!ids.has(definition.control) || Math.abs(total - 100) > 1e-9) throw Error('Control and total allocation of 100% required')
  const ordered = [...definition.variants].sort((a, b) =>
    a.id === definition.control ? -1 : b.id === definition.control ? 1 : 0,
  )
  const variants = Object.freeze(ordered.map(v => Object.freeze({ ...v })))
  return Object.freeze({ ...definition, windowDays: definition.windowDays ?? 7, variants, state: 'active', startedAt: now, updatedAt: now,
    endedAt: null, winner: null })
}

export type PageRunTransition =
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'finish'; winner: string }

export function transitionPageRun(run: PageRun, action: PageRunTransition, now: number): PageRun {
  if (!Number.isSafeInteger(now) || now < run.updatedAt || run.state === 'finished')
    throw Error('Invalid run transition')
  if (action.type === 'pause' && run.state === 'active')
    return Object.freeze({ ...run, state: 'paused', updatedAt: now })
  if (action.type === 'resume' && run.state === 'paused')
    return Object.freeze({ ...run, state: 'active', updatedAt: now })
  if (action.type === 'finish' && run.variants.some(v => v.id === action.winner))
    return Object.freeze({ ...run, state: 'finished', updatedAt: now, endedAt: now, winner: action.winner })
  throw Error('Invalid run transition')
}

export async function resolvePageRun(run: PageRun, visitor: string) {
  const fallback = run.variants.find(v => v.id === run.control)!
  if (run.state === 'finished')
    return { variant: run.variants.find(v => v.id === run.winner)!, measure: false }
  if (run.state !== 'active' || !visitor)
    return { variant: fallback, measure: false }
  const selected = await selectPageVariant(
    JSON.stringify([run.tenant || '', run.id]), visitor,
    run.variants.map(v => ({ bucket: v.id, rewritePath: v.path, passPercentage: v.weight })),
  )
  const variant = selected && run.variants.find(v => v.id === selected.bucket)
  return variant ? { variant, measure: true } : { variant: fallback, measure: false }
}


/** Public routing projection: assignment metadata only, with no page content or visitor identifiers. */
export type PageRunRoute = Readonly<{
  runID: string
  goal: string
  windowDays: number
  key: string
  state: PageRun['state']
  controlPath: string
  winnerPath?: string
  variants: readonly { bucket: string; rewritePath: string; passPercentage: number }[]
}>

export type PublishedRunPage = Readonly<{
  id: string
  path: string
  tenant?: string
  original: string | null
}>

/**
 * Resolve delivery paths from currently published identities, never from stale URLs.
 * A missing/mismatched active member fails closed to control; a deleted or unpublished
 * finished winner also falls back to control. An unavailable control has no route.
 */
export function projectPageRunRoute(run: PageRun, published: readonly PublishedRunPage[]): PageRunRoute | null {
  const root = run.variants.find(v => v.id === run.control)
  if (!root) return null
  const matches = new Map(published.map(p => [p.id, p]))
  const control = matches.get(root.pageID)
  if (!control || control.original !== null || (control.tenant || '') !== (run.tenant || '') ||
      !validPath(control.path)) return null
  const pathFor = (variant: PageRunVariant) => {
    const page = matches.get(variant.pageID)
    if (!page || (page.tenant || '') !== (run.tenant || '') ||
        (page.id === control.id ? page.original !== null : page.original !== control.id) ||
        !validPath(page.path)) return undefined
    return page.path
  }
  const key = JSON.stringify([run.tenant || '', run.id])
  const variants = run.variants.flatMap(v => {
    const path = pathFor(v)
    return path ? [{ bucket: v.id, rewritePath: path, passPercentage: v.weight }] : []
  })
  const winner = run.variants.find(v => v.id === run.winner)
  return {
    runID: run.id, goal: run.goal, windowDays: run.windowDays ?? 7, key, state: run.state, controlPath: control.path,
    ...(winner && pathFor(winner) ? { winnerPath: pathFor(winner) } : {}),
    variants: variants.length === run.variants.length ? variants : [],
  }
}

export async function selectPageRunRoute(route: PageRunRoute, visitor: string) {
  if (route.state === 'finished') {
    const variant = route.variants.find(v => v.rewritePath === route.winnerPath)
    return { path: route.winnerPath && validPath(route.winnerPath) ? route.winnerPath : route.controlPath,
      variant: variant?.bucket, measure: false }
  }
  if (route.state !== 'active' || !visitor ||
      Math.abs(route.variants.reduce((sum, v) => sum + v.passPercentage, 0) - 100) > 1e-9)
    return { path: route.controlPath, variant: undefined, measure: false }
  const chosen = await selectPageVariant(route.key, visitor, route.variants)
  return { path: chosen?.rewritePath ?? route.controlPath, variant: chosen?.bucket, measure: Boolean(chosen) }
}
