import type { PayloadRequest } from 'payload'
import { collection, events } from './core.js'
import type { Metrics } from './postgres.js'
import type { AnalyticsAdapter, AnalyticsEvent, Scope } from './options.js'

// Only the already connected Payload adapter is used. Neither driver is loaded
// by the plugin, and the registered models respect Payload's collection names.
type Session = { inTransaction(): boolean }
type Query = Record<string, unknown>
type Observation = Omit<AnalyticsEvent, 'eventID'> & {
  _id: unknown
  key: string
  runID?: string
  destinationIdentity?: string
  createdAt: Date
}
type Model = {
  collection: { name: string }
  schema: { path(name: string): { cast(value: unknown): unknown } }
  aggregate<T>(pipeline: Query[], options: { session?: Session }): Promise<T[]>
  findOneAndUpdate(
    filter: Query,
    update: Query,
    options: Query,
  ): { lean(): Promise<Observation | null> }
  updateOne(filter: Query, update: Query): Promise<unknown>
}
type MongoDB = {
  collections: Record<string, Model>
  sessions: Record<string, Session>
  connection: {
    db: {
      collection(name: string): {
        bulkWrite(
          operations: Query[],
          options: { session: Session },
        ): Promise<unknown>
      }
    }
  }
}

export const isMongo = (req: PayloadRequest) =>
  req.payload.db.name === 'mongoose'

export function mongoDB(req: PayloadRequest) {
  if (!isMongo(req))
    throw Error('mongoExperimentLock requires @payloadcms/db-mongodb')
  return req.payload.db as unknown as MongoDB
}

export async function mongoSession(
  req: PayloadRequest,
  required: true,
): Promise<Session>
export async function mongoSession(
  req: PayloadRequest,
  required?: boolean,
): Promise<Session | undefined>
export async function mongoSession(req: PayloadRequest, required = false) {
  const id = await req.transactionID
  if (!id && !required) return
  const session = id && mongoDB(req).sessions[id]
  if (!session || !session.inTransaction())
    throw Error(
      'Experiments require MongoDB transactions. Use a replica set, include ?replicaSet=<name> in the connection URI and enable Payload transactions.',
    )
  return session
}

// Group by visitor first so distinct counts do not require an unbounded array
// of visitor IDs in a single BSON document.
export async function mongoMetrics(
  req: PayloadRequest,
  id: string | number,
  pageLedger?: string,
) {
  const model = mongoDB(req).collections[pageLedger ?? events]
  const match = pageLedger
    ? { runID: id }
    : { experiment: model.schema.path('experiment').cast(id) }
  const groups: Query[] = [
    { variant: '$variant', page: null, occurrence: null },
  ]
  if (!pageLedger)
    groups.push(
      { variant: '$variant', page: '$page', occurrence: null },
      { variant: '$variant', page: '$page', occurrence: '$occurrence' },
    )
  const count = (kind: string) => ({
    $sum: { $cond: [{ $eq: ['$kind', kind] }, 1, 0] },
  })
  const distinct = (total: string) => ({
    $sum: { $cond: [{ $gt: [total, 0] }, 1, 0] },
  })
  return model.aggregate<Metrics>(
    [
      { $match: match },
      { $project: { groups, visitor: 1, kind: 1 } },
      { $unwind: '$groups' },
      {
        $group: {
          _id: { group: '$groups', visitor: '$visitor' },
          exposures: count('exposure'),
          conversions: count('conversion'),
        },
      },
      {
        $group: {
          _id: '$_id.group',
          exposures: { $sum: '$exposures' },
          conversions: { $sum: '$conversions' },
          visitors: distinct('$exposures'),
          convertedVisitors: distinct('$conversions'),
        },
      },
      {
        $project: {
          _id: 0,
          variant: '$_id.variant',
          page: '$_id.page',
          occurrence: '$_id.occurrence',
          exposures: 1,
          conversions: 1,
          visitors: 1,
          convertedVisitors: 1,
        },
      },
      { $sort: { variant: 1, page: 1, occurrence: 1 } },
    ],
    { session: await mongoSession(req) },
  )
}

export async function mongoBusinessMatches(
  req: PayloadRequest,
  visitor: string,
  input: Scope & { goal: string; eventID: string; occurredAt: string },
) {
  const db = mongoDB(req)
  const ledger = db.collections[events]
  const time = new Date(input.occurredAt)
  const session = await mongoSession(req, true)
  // Look up the latest exposure per experiment first. If it is outside the
  // attribution window, earlier exposures are also ineligible.
  const matches = await ledger.aggregate<
    Pick<Observation, 'experiment' | 'variant' | 'page' | 'occurrence' | 'key'>
  >(
    [
      {
        $match: {
          visitor,
          goal: input.goal,
          tenant: input.tenant ?? null,
          kind: 'exposure',
          createdAt: { $lte: time, $gte: new Date(+time - 90 * 86_400_000) },
        },
      },
      { $sort: { createdAt: -1, _id: -1 } },
      { $group: { _id: '$experiment', latest: { $first: '$$ROOT' } } },
      {
        $lookup: {
          from: db.collections[collection].collection.name,
          localField: '_id',
          foreignField: '_id',
          as: 'experiment',
        },
      },
      { $unwind: '$experiment' },
      {
        $match: {
          'experiment.state': 'active',
          $expr: {
            $lte: [
              { $subtract: [time, '$latest.createdAt'] },
              {
                $multiply: [
                  { $ifNull: ['$experiment.windowDays', 7] },
                  86_400_000,
                ],
              },
            ],
          },
        },
      },
      {
        $project: {
          _id: 0,
          experiment: { $toString: '$_id' },
          key: '$latest.key',
          variant: '$latest.variant',
          page: '$latest.page',
          occurrence: '$latest.occurrence',
        },
      },
    ],
    { session },
  )
  if (!matches.length) return []
  const replay = await ledger.aggregate<{ _id: string }>(
    [
      { $match: { visitor, sourceEventID: input.eventID } },
      { $group: { _id: { $toString: '$experiment' } } },
    ],
    { session },
  )
  const credited = new Set(replay.map((row) => row._id))
  return matches.filter((row) => !credited.has(String(row.experiment)))
}

export async function flushMongoAnalytics(
  req: PayloadRequest,
  adapter: AnalyticsAdapter,
  limit: number,
) {
  const db = mongoDB(req)
  let claimed = 0
  let delivered = 0
  for (const slug of [events, 'page-run-observations']) {
    const model = db.collections[slug]
    if (!model) continue
    for (let i = 0; i < limit; i++) {
      const now = new Date()
      const lease = new Date(+now + 10 * 60_000)
      const row = await model
        .findOneAndUpdate(
          { delivery: 'pending', retryAt: { $lte: now } },
          { $set: { retryAt: lease } },
          { sort: { retryAt: 1, _id: 1 }, new: true },
        )
        .lean()
      if (!row) break
      claimed++
      const owned = { _id: row._id, delivery: 'pending', retryAt: lease }
      try {
        await adapter.record({
          eventID: row.key,
          experiment: row.runID ?? String(row.experiment),
          variant: row.variant,
          page: row.page,
          occurrence: row.runID ? 'page-run' : row.occurrence,
          kind: row.kind,
          goal: row.goal,
          visitor: row.visitor,
          tenant: row.tenant,
          sourceEventID: row.sourceEventID,
          anonymousId: row.destinationIdentity,
          timestamp: row.createdAt.toISOString(),
        })
      } catch {
        await model.updateOne(owned, {
          $set: { retryAt: new Date(Date.now() + 60_000) },
        })
        continue
      }
      await model.updateOne(owned, {
        $set: { delivery: 'sent', retryAt: null },
      })
      delivered++
    }
  }
  return { claimed, delivered }
}
