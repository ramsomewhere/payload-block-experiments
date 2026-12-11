import {
  createLocalReq,
  type Payload,
  type PayloadRequest,
  type CollectionSlug,
  type Config,
  type CollectionConfig,
} from 'payload'
import type { AdvancedReport } from './advanced-math.js'
import {
  collection,
  events,
  pseudonym,
  type AudienceContext,
  type Experiment,
} from './core.js'
import type { ResolvedOptions } from './options.js'
import type { PageRun } from './page-run.js'
import { asUser, atomic, fail } from './operations.js'

const assignments = 'experiment-assignments' as CollectionSlug
const runs = 'page-experiment-runs' as CollectionSlug
const pageEvents = 'page-run-observations' as CollectionSlug
const deny = () => false
const day = 86400000
type Enrollment = {
  kind: 'block' | 'page'
  id: string
  variant: string
  tenant?: string | null
}
type Assignment = {
  visitor: string
  variant: string
  device: string
  locale: string
  campaign: string
  createdAt: string
}
type Event = Pick<Assignment, 'visitor' | 'variant' | 'createdAt'> & {
  kind: string
}
type Group = { variant: string; assigned: number; convertedVisitors: number }
type Variant = { id: string; label: string; weight: number }

// Server-side only. The renderer calls this before returning personalized HTML.
// Each unit enters the cohort at most once, independently of visibility.
export async function collectAssignments(
  payload: Payload,
  headers: Headers,
  rows: Enrollment[],
  audience: AudienceContext = {},
) {
  const record = payload.collections?.[assignments]?.config.custom
    ?.recordAssignments as
    | ((
        payload: Payload,
        headers: Headers,
        rows: Enrollment[],
        audience: AudienceContext,
      ) => Promise<void>)
    | undefined
  if (
    !record ||
    !rows.length ||
    headers.get('x-ab-preview-experiment') ||
    headers.has('next-router-prefetch') ||
    /prefetch|prerender/i.test(
      [headers.get('purpose'), headers.get('sec-purpose')].join(' '),
    )
  )
    return
  try {
    await record(payload, headers, rows, audience)
  } catch {
    // A reporting problem must never take a public page offline.
    payload.logger.warn(
      'Could not store experiment assignments. Check the statistics collection and permissions.',
    )
  }
}

function recordWith(options: ResolvedOptions) {
  return async (
    payload: Payload,
    headers: Headers,
    rows: Enrollment[],
    audience: AudienceContext,
  ) => {
    const req = await createLocalReq(
      { req: { headers: new Headers(headers) } },
      payload,
    )
    if (!options.consent(req)) return
    const raw = options.visitor(req) || headers.get('x-ab-visitor')
    if (!raw) return
    const visitor = pseudonym(payload.secret, raw)
    const pending = new Map<string, Enrollment>()
    for (const row of rows) {
      if (
        row.kind === 'page' &&
        !payload.collections[runs]?.config.custom?.advancedAuthorize
      )
        continue
      pending.set(
        pseudonym(payload.secret, JSON.stringify([row.kind, row.id, visitor])),
        row,
      )
    }
    if (!pending.size) return
    const device =
      audience.device === 'mobile' || audience.device === 'desktop'
        ? audience.device
        : 'unknown'
    const locale =
      audience.locale &&
      /^[a-z]{2,3}([-_][a-z0-9]{2,8}){0,2}$/i.test(audience.locale)
        ? audience.locale
        : 'unknown'
    const campaign =
      audience.campaign &&
      options.statisticsCampaigns?.includes(audience.campaign)
        ? audience.campaign
        : audience.campaign
          ? 'other'
          : 'direct'
    await atomic(req, async () => {
      await options.lock(req, visitor)
      const existing = await payload.find({
        req,
        collection: assignments,
        overrideAccess: true,
        depth: 0,
        where: { key: { in: Array.from(pending.keys()) } },
        pagination: false,
        select: { key: true },
      })
      const keys = new Set(
        (existing.docs as unknown as { key: string }[]).map((row) => row.key),
      )
      for (const [key, row] of pending) {
        if (keys.has(key)) continue
        await payload.create({
          req,
          collection: assignments,
          overrideAccess: true,
          depth: 0,
          data: {
            key,
            visitor,
            target: row.kind + ':' + row.id,
            variant: row.variant,
            tenant: row.tenant,
            device,
            locale,
            campaign,
          } as any,
        })
      }
    })
  }
}

export function aggregateAssignments(
  variants: Variant[],
  windowDays: number,
  now = Date.now(),
  closedAt = Infinity,
) {
  const report: AdvancedReport = {
    asOf: new Date(now).toISOString(),
    windowDays,
    variants: variants.map(({ id, label, weight }) => ({
      id,
      label,
      weight,
      assigned: 0,
      exposures: 0,
      convertedVisitors: 0,
      matureAssigned: 0,
      matureConvertedVisitors: 0,
    })),
    daily: [],
    segments: [],
    warnings: [],
  }
  const byId = new Map(report.variants.map((v) => [v.id, v]))
  const groups = new Map<string, Group>()
  function update<T extends Group>(
    list: T[],
    key: string,
    group: T,
    converted: number,
  ) {
    let current = groups.get(key)
    if (!current) {
      current = group
      groups.set(key, group)
      list.push(group)
    }
    current.assigned++
    current.convertedVisitors += converted
  }
  function add(rows: Assignment[], ledger: Event[]) {
    const byVisitor = new Map<string, Event[]>()
    for (const e of ledger) {
      const list = byVisitor.get(e.visitor) || []
      list.push(e)
      byVisitor.set(e.visitor, list)
    }
    for (const row of rows) {
      const item = byId.get(row.variant)
      if (!item) continue
      const start = Date.parse(row.createdAt),
        end = start + windowDays * day
      const observed = (byVisitor.get(row.visitor) ?? []).filter(
        (e) =>
          e.variant === row.variant &&
          Date.parse(e.createdAt) >= start &&
          Date.parse(e.createdAt) <= now,
      )
      const converted = Number(
        observed.some(
          (e) => e.kind === 'conversion' && Date.parse(e.createdAt) <= end,
        ),
      )
      item.assigned++
      item.exposures += observed.filter((e) => e.kind === 'exposure').length
      item.convertedVisitors += converted
      if (end > closedAt && !report.warnings.length)
        report.warnings.push(
          'Traffic stopped before follow-up was complete. Check for missed conversions before interpreting this experiment.',
        )
      if (end <= Math.min(now, closedAt)) {
        item.matureAssigned++
        item.matureConvertedVisitors += converted
      }
      const date = new Date(start).toISOString().slice(0, 10)
      const group = { variant: row.variant, assigned: 0, convertedVisitors: 0 }
      update(
        report.daily,
        JSON.stringify([date, row.variant]),
        { ...group, date },
        converted,
      )
      for (const dimension of ['device', 'locale', 'campaign'] as const) {
        const value = row[dimension]
        update(
          report.segments,
          JSON.stringify([dimension, value, row.variant]),
          { ...group, dimension, value },
          converted,
        )
      }
    }
  }
  return { report, add }
}

async function advancedReport(req: PayloadRequest, opt: ResolvedOptions) {
  if (!req.user) fail('Sign in to continue', 401)
  const kind = String(req.routeParams?.kind),
    id = String(req.routeParams?.id)
  const page = kind === 'page'
  if (!page && kind !== 'block') fail('Unknown experiment kind', 404)
  const read = { req, overrideAccess: true, depth: 0 } as const
  let variants: Variant[], windowDays: number, tenant: string | null | undefined
  let closedAt = Infinity
  if (page) {
    const authorize = req.payload.collections[runs]?.config.custom
      ?.advancedAuthorize as
      ((req: PayloadRequest, row: unknown) => Promise<unknown>) | undefined
    if (!authorize) fail('Page statistics disabled', 404)
    const found = await req.payload.find({
      ...read,
      collection: runs,
      where: { runID: { equals: id } },
      limit: 1,
    })
    if (!found.docs[0]) fail('Unknown run', 404)
    await authorize(req, found.docs[0])
    const run = (found.docs[0] as unknown as { snapshot: PageRun }).snapshot
    variants = run.variants.map((v) => ({
      id: v.id,
      weight: v.weight,
      label: v.id === run.control ? 'Control' : v.path,
    }))
    windowDays = run.windowDays ?? 7
    tenant = run.tenant
    if (run.state !== 'active') closedAt = run.endedAt ?? run.updatedAt
  } else {
    const block = (await req.payload.findByID({
      ...asUser(req),
      collection,
      id,
    })) as unknown as Experiment
    if (!(await opt.canManage(req, block))) fail('Permission denied', 403)
    variants = block.variants
    windowDays = block.windowDays ?? 7
    tenant = block.tenant
    if (block.state === 'paused' || block.state === 'finished')
      closedAt = Date.parse(block.endedAt ?? block.updatedAt)
  }
  const { report, add } = aggregateAssignments(
    variants,
    windowDays,
    Date.now(),
    closedAt,
  )
  const ledger = page ? pageEvents : events
  const subject = page ? 'runID' : 'experiment'
  const where = {
    [subject]: { equals: id },
    kind: { equals: 'exposure' },
    createdAt: { less_than_equal: report.asOf },
  }
  // Bound each read and keep only aggregate counts across batches.
  let cursor: string | number | undefined
  while (true) {
    const batch = await req.payload.find({
      ...read,
      collection: assignments,
      limit: 150,
      sort: 'id',
      where: {
        target: { equals: kind + ':' + id },
        createdAt: { less_than_equal: report.asOf },
        ...(cursor !== undefined ? { id: { greater_than: cursor } } : {}),
      },
    })
    if (!batch.docs.length) break
    const rows = (
      batch.docs as unknown as (Assignment & { tenant?: string })[]
    ).filter((row) => (row.tenant || '') === (tenant || ''))
    if (rows.length) {
      const observations = await req.payload.find({
        ...read,
        collection: ledger,
        pagination: false,
        where: {
          [subject]: { equals: id },
          visitor: { in: rows.map((r) => r.visitor) },
        },
        select: {
          visitor: true,
          variant: true,
          kind: true,
          createdAt: true,
          tenant: true,
        },
      })
      const filtered = (
        observations.docs as unknown as (Event & { tenant?: string })[]
      ).filter((e) => (e.tenant || '') === (tenant || ''))
      add(rows, filtered)
    }
    if (!batch.hasNextPage) break
    cursor = batch.docs[batch.docs.length - 1].id
  }
  const count = await req.payload.count({
    req,
    overrideAccess: true,
    collection: ledger,
    where,
  })
  if (count.totalDocs !== report.variants.reduce((n, v) => n + v.exposures, 0))
    report.warnings.push(
      'Some exposures have no matching assignment. Check consent timing and whether tracking began after launch.',
    )
  report.daily.sort(
    (a, b) =>
      a.date.localeCompare(b.date) || a.variant.localeCompare(b.variant),
  )
  return Response.json(report, {
    headers: { 'Cache-Control': 'private, no-store' },
  })
}

export function withAdvancedStatistics(
  config: Config,
  opt: ResolvedOptions,
): Config {
  if (!opt.advancedStatistics) return config
  if (config.collections?.some((c) => c.slug === assignments))
    throw Error('The experiment-assignments collection already exists')
  const ledger: CollectionConfig = {
    slug: assignments,
    admin: { hidden: true },
    access: { create: deny, read: deny, update: deny, delete: deny },
    custom: { recordAssignments: recordWith(opt) },
    fields: [
      { name: 'key', type: 'text', required: true, unique: true },
      { name: 'target', type: 'text', required: true, index: true },
      { name: 'tenant', type: 'text' },
      ...['visitor', 'variant', 'device', 'locale', 'campaign'].map((name) => ({
        name,
        type: 'text' as const,
        required: true,
      })),
    ],
  }
  return {
    ...config,
    collections: [...(config.collections ?? []), ledger],
    endpoints: [
      ...(config.endpoints ?? []),
      {
        path: '/_ab/statistics/:kind/:id',
        method: 'get',
        handler: (req) => advancedReport(req, opt),
      },
    ],
  }
}
