export { ga4Analytics, postHogAnalytics, combineAnalytics, type DeliveryReceipts } from './destinations.js'
import { flushMongoAnalytics, isMongo } from './mongodb.js'
import type { PayloadRequest } from 'payload'
import type { AnalyticsEvent, Options } from './options.js'
export type { AnalyticsAdapter, AnalyticsEvent } from './options.js'
import { store } from './postgres.js'

type SegmentTrack = {
  event: string
  messageId: string
  anonymousId: string
  timestamp?: string
  properties: Record<string, string | number>
}
export function segmentAnalytics(options: {
  track: (message: SegmentTrack) => Promise<void>
  exposureEvent?: string
  conversionEvent?: string
}) {
  return {
    delivery: 'queued' as const,
    async record(e: AnalyticsEvent) {
      const properties: SegmentTrack['properties'] = {
        experiment_id: String(e.experiment),
        variant_id: e.variant,
        page_id: e.page,
        placement_id: e.occurrence,
        goal: e.goal,

      }
      if (e.tenant) properties.tenant = e.tenant
      if (e.sourceEventID) properties.source_event_id = e.sourceEventID
      await options.track({
        event:
          e.kind === 'exposure'
            ? options.exposureEvent || 'Experiment Exposed'
            : options.conversionEvent || 'Experiment Conversion Attributed',
        messageId: e.eventID,
        anonymousId: e.anonymousId || e.visitor,
        timestamp: e.timestamp,
        properties,
      })
    },
  }
}
export function segmentHTTP(writeKey: string, region: 'us' | 'eu' = 'us') {
  if (!writeKey) throw Error('A Segment source write key is required')
  return segmentAnalytics({
    async track(message) {
      const host =
        region === 'eu' ? 'events.eu1.segmentapis.com' : 'api.segment.io'
      const response = await fetch('https://' + host + '/v1/track', {
        method: 'POST',
        signal: AbortSignal.timeout(5000),
        headers: {
          'Content-Type': 'application/json',
          Authorization:
            'Basic ' + Buffer.from(writeKey + ':').toString('base64'),
        },
        body: JSON.stringify(message),
      })
      if (!response.ok) throw Error('Segment returned HTTP ' + response.status)
    },
  })
}

// Run from a scheduled server job. The short database lease expires after a worker crash.
// At-least-once delivery: destinations must use eventID as their idempotency key.
export async function flushAnalytics(
  req: PayloadRequest,
  adapter: NonNullable<Options['analytics']>,
  limit = 50,
) {
  if (await req.transactionID)
    throw Error('Run the delivery worker outside a transaction')
  if (!Number.isInteger(limit) || limit < 1 || limit > 500)
    throw Error('Invalid batch size')
  if (isMongo(req)) return flushMongoAnalytics(req, adapter, limit)
  const { db, ledger, pageLedger, sql } = await store(req)
  const claimed = await db.execute(sql`
    UPDATE ${ledger} SET retry_at=date_trunc('milliseconds', now()) + interval '10 minutes'
    WHERE id IN (SELECT id FROM ${ledger} WHERE delivery='pending' AND retry_at <= now()
      ORDER BY retry_at,id LIMIT ${limit} FOR UPDATE SKIP LOCKED)
    RETURNING id,key AS "eventID",experiment_id AS experiment,variant,page,occurrence,tenant,
      kind,goal,visitor,destination_identity AS "anonymousId",source_event_i_d AS "sourceEventID",
      created_at AS timestamp, retry_at AS lease`)
  let delivered = 0
  let totalClaimed = claimed.rows.length
  for (const row of claimed.rows) {
    const { id, lease, ...event } = row
    try {
      await adapter.record({
        ...event,
        timestamp: new Date(String(event.timestamp)).toISOString(),
      } as unknown as AnalyticsEvent)
    } catch {
      await db.execute(sql`UPDATE ${ledger} SET retry_at=now()+interval '1 minute'
        WHERE id=${id} AND retry_at=${lease} AND delivery='pending'`)
      continue
    }
    await db.execute(sql`UPDATE ${ledger} SET delivery='sent',retry_at=NULL
      WHERE id=${id} AND retry_at=${lease} AND delivery='pending'`)
    delivered++
  }
  if (pageLedger) {
    const pageClaimed = await db.execute(sql`
      UPDATE ${pageLedger} SET retry_at=date_trunc('milliseconds', now()) + interval '10 minutes'
      WHERE id IN (SELECT id FROM ${pageLedger} WHERE delivery='pending' AND retry_at <= now()
        ORDER BY retry_at,id LIMIT ${limit} FOR UPDATE SKIP LOCKED)
      RETURNING id,key AS "eventID",run_i_d AS experiment,variant,page,
        'page-run'::varchar AS occurrence,tenant,kind,goal,visitor,
        destination_identity AS "anonymousId",source_event_i_d AS "sourceEventID",created_at AS timestamp,retry_at AS lease
    `)
    totalClaimed += pageClaimed.rows.length
    for (const row of pageClaimed.rows) {
      const { id, lease, ...event } = row
      try {
        await adapter.record({
          ...event,
          timestamp: new Date(String(event.timestamp)).toISOString(),
        } as unknown as AnalyticsEvent)
      } catch {
        await db.execute(sql`UPDATE ${pageLedger} SET retry_at=now()+interval '1 minute'
          WHERE id=${id} AND retry_at=${lease} AND delivery='pending'`)
        continue
      }
      await db.execute(sql`UPDATE ${pageLedger} SET delivery='sent',retry_at=NULL
        WHERE id=${id} AND retry_at=${lease} AND delivery='pending'`)
      delivered++
    }
  }
  return { claimed: totalClaimed, delivered }
}
