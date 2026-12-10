import type { Experiment } from './core.js'

export const dashboardPath = '/block-experiments-dashboard'
export const states = ['active', 'paused', 'draft', 'finished'] as const
export type Status = Experiment['state'] | 'all'
export type DashboardRow = {
  id: string
  kind: 'block' | 'page'
  collection: string
  documentID: string
  name: string
  goal: string
  goalLabel: string
  state: Experiment['state']
  updatedAt: string
}

export function dashboardURL(admin: string, row: DashboardRow) {
  const base =
    admin.replace(/\/$/, '') +
    '/collections/' +
    encodeURIComponent(row.collection) +
    '/' +
    encodeURIComponent(row.documentID)
  return row.kind === 'block'
    ? base
    : base + '?abRun=' + encodeURIComponent(row.id) + '#bx-page-runs'
}

export function dashboardList(
  rows: DashboardRow[],
  status: Status,
  query: string,
) {
  const term = query.trim().toLowerCase()
  return rows.filter(
    (row) =>
      (status === 'all' || row.state === status) &&
      (!term ||
        [row.name, row.goalLabel, row.goal, row.kind, row.id].some((value) =>
          value.toLowerCase().includes(term),
        )),
  )
}

type Counts = {
  visitors: number | null
  exposures: number | null
  convertedVisitors?: number | null
  conversions: number | null
}

export function metricTotals(counts: Counts[]) {
  if (!counts.length) return null
  let visitors = 0,
    exposures = 0,
    convertedVisitors = 0,
    conversions = 0
  for (const v of counts) {
    if (
      v.visitors == null ||
      v.exposures == null ||
      v.convertedVisitors == null ||
      v.conversions == null
    )
      return null
    visitors += v.visitors
    exposures += v.exposures
    convertedVisitors += v.convertedVisitors
    conversions += v.conversions
  }
  const rate = visitors
    ? ((100 * convertedVisitors) / visitors).toFixed(2) + '%'
    : '—'
  return { visitors, exposures, convertedVisitors, conversions, rate }
}

export function rowPath(path: string, layout: string) {
  const prefix = layout + '.'
  if (!path?.startsWith(prefix)) return null
  const relative = path.slice(prefix.length)
  if (!/^\d+\.abRowAction$/.test(relative)) return null
  return path.slice(0, path.lastIndexOf('.'))
}
