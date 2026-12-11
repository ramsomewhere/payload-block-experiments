import { createHash, randomUUID } from 'node:crypto'
import type { AnalyticsAdapter, AnalyticsEvent } from './options.js'

type Transport = { fetch?: typeof fetch; region?: 'us' | 'eu' }
const eventName = (event: AnalyticsEvent) => 'experiment_' + event.kind
function properties(e: AnalyticsEvent) {
  return {
    experiment_id: String(e.experiment),
    variant_id: e.variant,
    page_id: String(e.page),
    placement_id: e.occurrence,
    goal: e.goal,
    event_id: e.eventID,
  }
}
async function send(
  client: typeof fetch,
  url: URL,
  body: object,
  headers: Record<string, string> = {},
) {
  let response: Response
  try {
    response = await client(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
  } catch {
    // Measurement Protocol embeds the secret in its URL. Never log transport errors.
    throw Error('Analytics request failed')
  }
  if (!response.ok)
    throw Error('Analytics destination returned HTTP ' + response.status)
  return response
}

export function ga4Analytics(
  options: Transport & { measurementId: string; apiSecret: string },
): AnalyticsAdapter {
  if (
    !/^G-[A-Z0-9]+$/i.test(options.measurementId) ||
    !options.apiSecret?.trim()
  )
    throw Error('GA4 requires a web measurement ID and API secret')
  const url = new URL(
    '/mp/collect',
    options.region === 'eu'
      ? 'https://region1.google-analytics.com'
      : 'https://www.google-analytics.com',
  )
  url.searchParams.set('measurement_id', options.measurementId)
  url.searchParams.set('api_secret', options.apiSecret)
  return {
    delivery: 'queued',
    async record(event) {
      const timestamp = event.timestamp
        ? Date.parse(event.timestamp)
        : Date.now()
      if (!Number.isFinite(timestamp) || timestamp < Date.now() - 72 * 3600000)
        throw Error('Event outside the GA4 timestamp window')
      await send(options.fetch ?? fetch, url, {
        client_id: event.anonymousId || event.visitor,
        timestamp_micros: timestamp * 1000,
        events: [{ name: eventName(event), params: properties(event) }],
      })
    },
  }
}

// Persisted event IDs are stable across worker retries. Encode the original
// event time and a deterministic 74-bit suffix into a version 7 UUID.
function uuid(event: AnalyticsEvent) {
  const bytes = createHash('sha256')
    .update(event.eventID)
    .digest()
    .subarray(0, 16)
  if (event.timestamp) bytes.writeUIntBE(Date.parse(event.timestamp), 0, 6)
  bytes[6] = (bytes[6] & 15) | (event.timestamp ? 0x70 : 0x40)
  bytes[8] = (bytes[8] & 63) | 128
  return bytes
    .toString('hex')
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.+)$/, '$1-$2-$3-$4-$5')
}

export function postHogAnalytics(
  options: Transport & { projectToken: string },
): AnalyticsAdapter {
  if (!options.projectToken?.trim() || options.projectToken.startsWith('phx_'))
    throw Error('PostHog requires a project token')
  const url = new URL(
    '/i/v1/analytics/events',
    options.region === 'eu'
      ? 'https://eu.i.posthog.com'
      : 'https://us.i.posthog.com',
  )
  return {
    delivery: 'queued',
    async record(event) {
      const id = uuid(event)
      const now = new Date().toISOString()
      const response = await send(
        options.fetch ?? fetch,
        url,
        {
          created_at: now,
          batch: [
            {
              event: eventName(event),
              uuid: id,
              distinct_id: event.anonymousId || event.visitor,
              timestamp: event.timestamp || now,
              options: { process_person_profile: false },
              properties: properties(event),
            },
          ],
        },
        {
          Authorization: 'Bearer ' + options.projectToken,
          'User-Agent': 'payload-block-experiments',
          'PostHog-Sdk-Info': 'payload-block-experiments/0.3.0',
          'PostHog-Request-Id': randomUUID(),
          'PostHog-Attempt': '1',
          'PostHog-Request-Timestamp': now,
        },
      )
      const result = (await response.json()).results?.[id]?.result
      if (result !== 'ok' && result !== 'warning')
        throw Error('PostHog did not acknowledge the event')
    },
  }
}

export type DeliveryReceipts = {
  has: (id: string) => Promise<boolean>
  save: (id: string) => Promise<void>
}
/** Supply a shared receipt store to skip successful destinations on retry. */
export function combineAnalytics(
  destinations: Record<string, AnalyticsAdapter>,
  receipts?: DeliveryReceipts,
): AnalyticsAdapter {
  const entries = Object.entries(destinations)
  if (!entries.length) throw Error('Configure at least one destination')
  return {
    delivery: 'queued',
    async record(event) {
      const results = await Promise.allSettled(
        entries.map(async ([key, adapter]) => {
          const id = JSON.stringify([key, event.eventID])
          if (await receipts?.has(id)) return
          await adapter.record(event)
          await receipts?.save(id)
        }),
      )
      if (results.some((result) => result.status === 'rejected'))
        throw Error('Analytics delivery incomplete')
    },
  }
}
