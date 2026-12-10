import {
  APIError,
  commitTransaction,
  initTransaction,
  killTransaction,
  type PayloadRequest,
} from 'payload'
import type { AnalyticsEvent, Options, ResolvedOptions, Scope } from './options.js'
import { sql } from '@payloadcms/db-postgres'
import { metrics, store } from './postgres.js'
import {
  collection,
  events,
  placement,
  pseudonym,
  refID,
  verify,
  type Experiment,
  type Row,
} from './core.js'
import { copyRow } from './copy.js'
import { summarizeExperiment } from './statistics.js'

export function fail(message: string, status = 400): never {
  throw new APIError(message, status)
}
export const asUser = (req: PayloadRequest) =>
  ({ req, user: req.user, overrideAccess: false, depth: 0 }) as const
export async function atomic<T>(
  req: PayloadRequest,
  handler: () => Promise<T>,
) {
  const owner = await initTransaction(req)
  try {
    const value = await handler()
    if (owner) await commitTransaction(req)
    return value
  } catch (error) {
    if (owner) await killTransaction(req)
    throw error
  }
}
export async function usages(
  req: PayloadRequest,
  opt: ResolvedOptions,
  id: string | number,
  privileged = false,
  checkManagement = false,
  proposed?: Experiment,
  inspectConflicts = false,
) {
  // Query both current publication and latest working copies. Historical versions are not placements.
  const rows = new Map<
    string,
    {
      id: any
      title: string
      preview?: string
      pageTest?: boolean
      otherExperiments?: number
    }
  >()
  for (const draft of [false, true]) {
    const result = await req.payload.find({
      ...asUser(req),
      overrideAccess: privileged,
      collection: opt.pages as any,
      where: { abUses: { equals: id } },
      draft,
      pagination: false,
    })
    const pageTests = inspectConflicts
      ? await opt.pageTestPages?.(req, result.docs)
      : undefined
    for (const doc of result.docs as any[]) {
      if (checkManagement && !(await opt.canManagePage(req, doc)))
        fail('The experiment is used on pages you cannot edit', 403)
      if (proposed && !(await opt.canPlace(req, doc, proposed)))
        fail('A variant is incompatible with one or more linked pages', 409)
      rows.set(String(doc.id), {
        id: doc.id,
        title: doc.title || String(doc.id),
        preview: opt.previewURL?.(doc, id),
        pageTest: Boolean(
          pageTests?.has(String(doc.id)) || rows.get(String(doc.id))?.pageTest,
        ),
        otherExperiments: new Set(
          (doc.abUses || [])
            .map(refID)
            .filter((v: unknown) => String(v) !== String(id)),
        ).size,
      })
    }
  }
  return [...rows.values()]
}

export async function changePlacement(
  req: PayloadRequest,
  opt: ResolvedOptions,
  body: any,
) {
  if (!req.user) fail('Sign in to continue', 401)
  return atomic(req, async () => {
    await opt.lock(req)
    const page = (await req.payload.findByID({
      ...asUser(req),
      id: body.page,
      collection: opt.pages as any,
      draft: true,
    })) as any
    const rows: Row[] = page[opt.layout] || []
    const index = rows.findIndex((b) => b.id === body.row)
    if (index < 0) fail('The block has changed. Reload the document.', 409)
    const row = rows[index]
    const host =
      req.payload.collections[opt.pages as keyof typeof req.payload.collections]
        .config
    const layoutField = host.fields.find(
      (f) => 'name' in f && f.name === opt.layout,
    )
    const registry =
      layoutField?.type === 'blocks'
        ? [
            ...layoutField.blocks,
            ...(req.payload.config.blocks || []),
            ...opt.blocks,
          ]
        : opt.blocks
    const copy = (r: Row, duplicate = true) =>
      opt.copyBlock && duplicate
        ? opt.copyBlock(r, req)
        : copyRow(
            r,
            registry,
            {
              req,
              collection: host,
              document: page,
              path: [opt.layout, index],
              schemaPath: [opt.layout],
            },
            duplicate,
          )
    // The row keeps its identity on wrapping. A committed retry returns the existing reference.
    if (
      body.action === 'create' &&
      row.blockType === placement &&
      row.origin === body.version
    )
      return { experiment: refID(row.experiment), page: page.id }
    if (!body.version || page.updatedAt !== body.version)
      fail('The page has changed. Reload the document.', 409)
    let replacement: Row
    let expID
    if (body.action === 'create' && row.blockType !== placement) {
      const scope = opt.scopeOf?.(page) ?? {}
      if (!(await opt.canManage(req, scope)))
        fail('You cannot create experiments in this scope', 403)
      const exp = await req.payload.create({
        ...asUser(req),
        collection,
        data: {
          ...scope,
          name: body.name?.trim() || page.title + ' / ' + row.blockType,
          state: 'draft',
          goal: opt.goals[0].value,
          variants: [
            { label: 'A', weight: 50, content: [await copy(row, false)] },
            { label: 'B', weight: 50, content: [await copy(row)] },
          ],
        } as any,
      })
      expID = exp.id
      replacement = {
        blockType: placement,
        id: row.id,
        experiment: exp.id,
        origin: body.version,
        fallback: [await copy(row, false)],
      }
    } else if (body.action === 'detach' && row.blockType === placement) {
      const exp = (await req.payload.findByID({
        ...asUser(req),
        collection,
        id: refID(row.experiment),
      })) as unknown as Experiment
      if (exp.state !== 'finished' || !(await opt.canPlace(req, page, exp)))
        fail('The winner is unavailable', 403)
      replacement = await copy(
        exp.variants.find((v) => v.id === (exp.servedVariant || exp.winner))!
          .content[0],
      )
    } else fail('This action is unavailable for this block', 409)
    const layout = rows.slice()
    layout[index] = replacement
    await req.payload.update({
      ...asUser(req),
      collection: opt.pages as any,
      id: page.id,
      draft: true,
      overrideLock: false,
      data: { [opt.layout]: layout, _status: 'draft' } as any,
    })
    return { experiment: expID, page: page.id }
  })
}

type Measurement = Omit<AnalyticsEvent, 'eventID' | 'timestamp' | 'anonymousId'>

function placementKey(req: PayloadRequest, e: Omit<Measurement, 'kind'>) {
  return pseudonym(
    req.payload.secret,
    JSON.stringify([e.experiment, e.variant, e.page, e.occurrence, e.visitor]),
  )
}
async function saveEvent(req: PayloadRequest, opt: Options, data: Measurement) {
  const eventID = placementKey(req, data) + '.' + data.kind
  const identity = opt.analytics && opt.consent(req) ? opt.analyticsIdentity?.(req) : undefined
  const timestamp = new Date().toISOString()
  const queue = Boolean(opt.analytics)
  await req.payload.create({
    req,
    collection: events,
    overrideAccess: true,
    data: {
      ...data,
      page: String(data.page),
      key: eventID,
      destinationIdentity: identity,
      delivery: queue ? 'pending' : null,
      retryAt: queue ? timestamp : null,
    } as any,
  })
  return { ...data, eventID, timestamp, anonymousId: identity }
}

async function deliverInline(
  req: PayloadRequest,
  opt: Options,
  event: AnalyticsEvent,
) {
  if (
    !opt.analytics ||
    opt.analytics.delivery === 'queued' ||
    (await req.transactionID)
  )
    return
  try {
    await opt.analytics.record(event)
    await req.payload.update({
      req,
      collection: events,
      where: { key: { equals: event.eventID } },
      data: { delivery: 'sent', retryAt: null },
      overrideAccess: true,
    })
  } catch {
    req.payload.logger.warn({
      msg: 'Analytics delivery pending retry',
      eventID: event.eventID,
    })
  }
}

export async function observe(req: PayloadRequest, opt: Options, input: any) {
  const visitor = opt.visitor(req)
  if (!visitor || !opt.consent(req)) return new Response(null, { status: 204 })
  const ticket = verify(input.ticket, visitor, req.payload.secret)
  if (!ticket || !['exposure', 'conversion'].includes(input.kind))
    fail('Invalid event')
  if (
    input.kind === 'conversion' &&
    opt.goals.find((g) => g.value === ticket.goal)?.source === 'business'
  )
    fail('This goal requires a confirmed business event')
  const { expires: _expires, ...data } = ticket
  const key = placementKey(req, data)
  const event = await atomic(req, async () => {
    await opt.lock(req, data.visitor)
    const exp = await req.payload.findByID({
      req,
      collection,
      id: data.experiment,
      depth: 0,
      overrideAccess: false,
      user: null,
      select: { state: true, windowDays: true },
    })
    if (exp.state !== 'active') return
    const existing = await req.payload.find({
      req,
      collection: events,
      depth: 0,
      overrideAccess: true,
      where: { key: { in: [key + '.exposure', key + '.conversion'] } },
      limit: 2,
    })
    if (existing.docs.some((d) => d.kind === input.kind)) return
    if (input.kind === 'conversion') {
      const exposure = existing.docs.find((d) => d.kind === 'exposure')
      if (!exposure)
        fail('Record the exposure before submitting a conversion', 409)
      if (
        Date.now() - Date.parse(exposure.createdAt) >
        Number(exp.windowDays ?? 7) * 86400000
      )
        return
    }
    return saveEvent(req, opt, { ...data, kind: input.kind })
  })
  if (event) await deliverInline(req, opt, event)
  return new Response(null, { status: 204 })
}

// Invoke only from the trusted success path of a business operation.
// One credit per experiment, on its most recent qualifying placement.
export async function recordBusinessGoal(
  req: PayloadRequest,
  opt: Options,
  input: Scope & {
    goal: string
    eventID: string
    occurredAt: string
  },
) {
  const raw = opt.visitor(req)
  if (!raw || !opt.consent(req)) return 0
  if (!opt.goals.some((g) => g.value === input.goal && g.source === 'business'))
    fail('Unknown business goal')
  const time = Date.parse(input.occurredAt)
  if (
    !Number.isFinite(time) ||
    time > Date.now() + 1000 ||
    !input.eventID ||
    input.eventID.length > 128
  )
    fail('Invalid business event identity or time')
  const visitor = pseudonym(req.payload.secret, raw)
  const saved = await atomic(req, async () => {
    await opt.lock(req, visitor)
    const { db, ledger, experiments } = await store(req)
    const matches = await db.execute(sql`
      SELECT DISTINCT ON (o.experiment_id) o.experiment_id AS experiment, o.variant,o.page,o.occurrence,
        o.key, o.goal, o.tenant
      FROM ${ledger} o JOIN ${experiments} e ON e.id=o.experiment_id
      WHERE o.kind='exposure' AND o.visitor=${visitor} AND o.goal=${input.goal}
        AND o.tenant IS NOT DISTINCT FROM ${input.tenant ?? null} AND e.state='active'
        AND o.created_at <= ${input.occurredAt}::timestamptz
        AND o.created_at >= ${input.occurredAt}::timestamptz - coalesce(e.window_days,7) * interval '1 day'
        AND NOT EXISTS (SELECT 1 FROM ${ledger} c WHERE c.source_event_i_d=${input.eventID}
          AND c.experiment_id=o.experiment_id AND c.visitor=o.visitor)
      ORDER BY o.experiment_id,o.created_at DESC,o.id DESC`)
    const accepted: AnalyticsEvent[] = []
    for (const row of matches.rows) {
      const key = String(row.key).replace(/\.exposure$/, '.conversion')
      const existing = await req.payload.count({
        req,
        collection: events,
        where: { key: { equals: key } },
      })
      if (existing.totalDocs) continue
      accepted.push(
        await saveEvent(req, opt, {
          experiment: row.experiment as number | string,
          variant: String(row.variant),
          page: String(row.page),
          occurrence: String(row.occurrence),
          goal: input.goal,
          tenant: input.tenant,
          visitor,
          kind: 'conversion',
          sourceEventID: input.eventID,
        }),
      )
    }
    return accepted
  })
  for (const event of saved) await deliverInline(req, opt, event)
  return saved.length
}

export async function report(req: PayloadRequest, opt: ResolvedOptions, id: string) {
  if (!req.user) fail('Sign in to continue', 401)
  const exp = (await req.payload.findByID({
    ...asUser(req),
    collection,
    id,
  })) as unknown as Experiment
  const canManage = await opt.canManage(req, exp)
  const visiblePages = await usages(req, opt, id, false, false, undefined, true)
  const goalLabel =
    opt.goals.find((goal) => goal.value === exp.goal)?.label || exp.goal
  if (!canManage)
    return {
      goalLabel,
      canManage,
      usages: visiblePages,
      state: exp.state,
      winner: exp.winner,
      counts: exp.variants.map((v) => ({
        id: v.id,
        label: v.label,
        weight: v.weight,
        visitors: null,
        exposures: null,
        conversions: null,
      })),
    }
  const rows = await metrics(req, id)
  const totals = new Map(
    rows.filter((r) => r.page === null).map((r) => [r.variant, r]),
  )
  const counts = exp.variants.map((v) => {
    const r = totals.get(v.id)
    return {
      id: v.id,
      label: v.label,
      weight: v.weight,
      visitors: r?.visitors ?? 0,
      convertedVisitors: r?.convertedVisitors ?? 0,
      exposures: r?.exposures ?? 0,
      conversions: r?.conversions ?? 0,
    }
  })
  return {
    canManage,
    usages: visiblePages,
    goalLabel,
    counts,
    statistics: summarizeExperiment(counts),
    breakdown: rows.filter((r) => r.page !== null),
    state: exp.state,
    winner: exp.winner,
    servedVariant: exp.servedVariant || exp.winner,
    releases: exp.releases || [],
  }
}
