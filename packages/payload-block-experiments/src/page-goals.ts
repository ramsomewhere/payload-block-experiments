import type { CollectionSlug, PayloadRequest } from 'payload'
import { pseudonym } from './core.js'
import { atomic, fail } from './operations.js'
import type { AnalyticsEvent, Options, Scope } from './options.js'
import type { PageRun } from './page-run.js'

export const pageRunCollection = 'page-experiment-runs' as CollectionSlug
export const pageRunEvents = 'page-run-observations' as CollectionSlug

type GoalOptions = Pick<
  Options,
  'goals' | 'visitor' | 'consent' | 'lock' | 'analytics' | 'analyticsIdentity'
>
type PageObservation = Scope & {
  runID: string
  visitor: string
  goal: string
  variant: string
  page: string
  kind: 'exposure' | 'conversion'
  sourceEventID?: string
}
type StoredObservation = PageObservation & { key: string; createdAt: string }

export function pageEventKey(
  req: PayloadRequest,
  runID: string,
  visitor: string,
) {
  return pseudonym(req.payload.secret, JSON.stringify([runID, visitor]))
}

// Supply individual properties at both call sites. Client requests may supply
// a signed ticket, never a source event ID or arbitrary ledger fields.
export async function savePageEvent(
  req: PayloadRequest,
  opt: GoalOptions,
  data: PageObservation,
): Promise<AnalyticsEvent> {
  const { runID, ...event } = data
  const key = pageEventKey(req, runID, data.visitor) + '.' + data.kind
  const timestamp = new Date().toISOString()
  const anonymousId = opt.analytics ? opt.analyticsIdentity?.(req) : undefined
  await req.payload.create({
    req,
    collection: pageRunEvents,
    overrideAccess: true,
    data: {
      ...data,
      key,
      destinationIdentity: anonymousId,
      delivery: opt.analytics ? 'pending' : null,
      retryAt: opt.analytics ? timestamp : null,
    } as any,
  })
  return {
    ...event,
    eventID: key,
    experiment: runID,
    occurrence: 'page-run',
    anonymousId,
    timestamp,
  }
}

export async function deliverPageEvent(
  req: PayloadRequest,
  opt: GoalOptions,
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
      collection: pageRunEvents,
      overrideAccess: true,
      where: { key: { equals: event.eventID } },
      data: { delivery: 'sent', retryAt: null } as any,
    })
  } catch {
    req.payload.logger.warn({
      msg: 'Page-run analytics delivery pending retry',
      eventID: event.eventID,
    })
  }
}

/** Call from a trusted server success path. Each visitor can convert once per active run. */
export async function recordPageBusinessGoal(
  req: PayloadRequest,
  opt: GoalOptions,
  input: Scope & { goal: string; eventID: string; occurredAt: string },
) {
  const raw = opt.visitor(req)
  if (!raw || !opt.consent(req)) return 0
  if (!opt.goals.some((g) => g.value === input.goal && g.source === 'business'))
    fail('Unknown business goal')
  const time = Date.parse(input.occurredAt)
  if (
    typeof input.occurredAt !== 'string' ||
    !Number.isFinite(time) ||
    time > Date.now() + 1000 ||
    typeof input.eventID !== 'string' ||
    !input.eventID.trim() ||
    input.eventID.length > 128 ||
    (input.tenant != null &&
      (typeof input.tenant !== 'string' || !input.tenant.trim()))
  )
    fail('Invalid business event identity, scope or time')
  const visitor = pseudonym(req.payload.secret, raw)
  const saved = await atomic(req, async () => {
    // This is also the lock used by the exposure endpoint. A conversion cannot
    // race a lifecycle change, a duplicate callback or another observation.
    await opt.lock(req, visitor)
    const found = await req.payload.find({
      req,
      collection: pageRunEvents,
      depth: 0,
      overrideAccess: true,
      pagination: false,
      where: {
        and: [
          { visitor: { equals: visitor } },
          { goal: { equals: input.goal } },
          // Include later conversions so a replay with its original timestamp cannot earn a second credit.
          {
            createdAt: {
              greater_than_equal: new Date(
                time - 90 * 86_400_000,
              ).toISOString(),
            },
          },
        ],
      },
    })
    const rows = found.docs as unknown as StoredObservation[]
    const credited = new Set(
      rows.filter((row) => row.kind === 'conversion').map((row) => row.runID),
    )
    const exposures = rows.filter(
      (row) =>
        row.kind === 'exposure' &&
        !credited.has(row.runID) &&
        row.visitor === visitor &&
        row.goal === input.goal &&
        (row.tenant ?? null) === (input.tenant ?? null) &&
        row.key === pageEventKey(req, row.runID, visitor) + '.exposure',
    )
    if (!exposures.length) return []
    const runs = await req.payload.find({
      req,
      collection: pageRunCollection,
      depth: 0,
      overrideAccess: true,
      pagination: false,
      where: {
        and: [
          { state: { equals: 'active' } },
          { runID: { in: exposures.map((row) => row.runID) } },
        ],
      },
    })
    const active = new Map<string, PageRun>()
    for (const stored of runs.docs as unknown as {
      runID: string
      state: string
      snapshot: PageRun
    }[]) {
      const run = stored.snapshot
      if (
        stored.state === 'active' &&
        run.state === 'active' &&
        stored.runID === run.id &&
        run.goalSource === 'business' &&
        run.goal === input.goal &&
        (run.tenant ?? null) === (input.tenant ?? null)
      )
        active.set(run.id, run)
    }
    const accepted: AnalyticsEvent[] = []
    for (const row of exposures) {
      const run = active.get(row.runID)
      const exposedAt = Date.parse(row.createdAt)
      if (
        !run ||
        !Number.isFinite(exposedAt) ||
        exposedAt > time ||
        time - exposedAt > (run.windowDays ?? 7) * 86_400_000 ||
        !run.variants.some((v) => v.id === row.variant && v.pageID === row.page)
      )
        continue
      accepted.push(
        await savePageEvent(req, opt, {
          kind: 'conversion',
          runID: run.id,
          visitor,
          tenant: run.tenant,
          goal: run.goal,
          variant: row.variant,
          page: row.page,
          sourceEventID: input.eventID,
        }),
      )
    }
    return accepted
  })
  for (const event of saved) await deliverPageEvent(req, opt, event)
  return saved.length
}
