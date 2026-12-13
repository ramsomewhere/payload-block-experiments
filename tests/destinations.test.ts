import test from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import {
  ga4Analytics,
  postHogAnalytics,
  combineAnalytics,
  type AnalyticsEvent,
} from '../packages/payload-block-experiments/src/analytics'
const event: AnalyticsEvent = {
  eventID: 'signed.occurrence.conversion',
  goal: 'checkout',
  experiment: 'run',
  page: '2',
  variant: 'B',
  kind: 'conversion',
  visitor: 'anonymous-pseudonym',
  anonymousId: '123.45',
  occurrence: 'page-run',
  sourceEventID: 'private-order',
  timestamp: new Date().toISOString(),
}

test('GA4 maps consented web traffic to Measurement Protocol and keeps the secret out of the body', async () => {
  let calls = 0
  const ga = ga4Analytics({
    measurementId: 'G-TEST',
    apiSecret: 'fixture-secret',
    fetch: async (url, init) => {
      calls++
      const dest = new URL(String(url))
      assert.equal(dest.hostname, 'www.google-analytics.com')
      assert.equal(dest.searchParams.get('measurement_id'), 'G-TEST')
      assert.equal(dest.searchParams.get('api_secret'), 'fixture-secret')
      const body = JSON.parse(String(init?.body))
      assert.equal(body.client_id, '123.45')
      assert.equal(body.events[0].name, 'experiment_conversion')
      assert.equal(body.events[0].params.variant_id, 'B')
      assert.equal(body.timestamp_micros, Date.parse(event.timestamp!) * 1000)
      assert.doesNotMatch(String(init?.body), /private-order|fixture-secret/)
      return new Response(null, { status: 204 })
    },
  })
  assert.equal(ga.delivery, 'queued')
  await ga.record(event)
  assert.equal(calls, 1)
  assert.throws(() => ga4Analytics({ measurementId: '', apiSecret: 'a' }))
})
test('PostHog uses stable UUIDs, an explicit region and checks the individual result', async () => {
  const ids = new Set<string>()
  let retry = true
  const ph = postHogAnalytics({
    projectToken: 'test-token',
    region: 'eu',
    fetch: async (url, init) => {
      assert.equal(
        String(url),
        'https://eu.i.posthog.com/i/v1/analytics/events',
      )
      const headers = new Headers(init?.headers)
      assert.equal(headers.get('Authorization'), 'Bearer test-token')
      const manifest = new URL('../packages/payload-block-experiments/package.json', import.meta.url)
      const { name, version } = JSON.parse(readFileSync(manifest, 'utf8'))
      assert.equal(headers.get('PostHog-Sdk-Info'), name + '/' + version)
      const item = JSON.parse(String(init?.body)).batch[0]
      assert.match(item.uuid, /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab]/)
      ids.add(item.uuid)
      assert.equal(item.options.process_person_profile, false)
      assert.equal(item.distinct_id, '123.45')
      assert.equal(item.properties.goal, 'checkout')
      return Response.json({
        results: { [item.uuid]: { result: retry ? 'retry' : 'ok' } },
      })
    },
  })
  await assert.rejects(ph.record(event))
  retry = false
  await ph.record(event)
  assert.equal(ids.size, 1)
})
test('one failed destination leaves the others delivered and retries only the failed one with persisted receipts', async () => {
  let a = 0,
    b = 0
  const seen = new Set<string>()
  const adapter = combineAnalytics(
    {
      ga4: {
        async record() {
          a++
        },
      },
      ph: {
        async record() {
          if (++b === 1) throw Error('failure')
        },
      },
    },
    {
      has: async (id) => seen.has(id),
      save: async (id) => {
        seen.add(id)
      },
    },
  )
  await assert.rejects(adapter.record(event))
  await adapter.record(event)
  assert.deepEqual([a, b], [1, 2])
})
test('network errors never expose credentials and non-2xx responses fail delivery', async () => {
  const ga = ga4Analytics({
    measurementId: 'G-TEST',
    apiSecret: 'secret-test',
    fetch: async (url) => {
      throw Error(String(url))
    },
  })
  await assert.rejects(
    ga.record(event),
    (e) => !String(e).includes('secret-test'),
  )
  await assert.rejects(
    postHogAnalytics({
      projectToken: 'test-token',
      fetch: async () => new Response(null, { status: 403 }),
    }).record(event),
  )
})
