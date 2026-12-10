// Run after the browser suite with the demo's queued adapter enabled and a dedicated test database.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createLocalReq, getPayload } from 'payload'
import { sql, type PostgresAdapter } from '@payloadcms/db-postgres'
import config from '../payload.config'
import { flushAnalytics, segmentAnalytics } from 'payload-block-experiments/analytics'
import { store } from '../packages/payload-block-experiments/src/postgres'
if (!process.env.AB_DELIVERY_TEST)
  throw Error(
    'Set AB_DELIVERY_TEST only for an isolated integration-test database',
  )
const payload = await getPayload({ config })
try {
  const req = await createLocalReq({}, payload)
  const { db, ledger } = await store(req)
  const pageLedger = ((payload.db as unknown as PostgresAdapter).tables as any).page_run_observations
  const blockCount = Number((await db.execute(
    sql`SELECT count(*) AS n FROM ${ledger} WHERE delivery='pending'`,
  )).rows[0].n)
  const pageCount = pageLedger ? Number((await db.execute(
    sql`SELECT count(*) AS n FROM ${pageLedger} WHERE delivery='pending'`,
  )).rows[0].n) : 0
  const count = blockCount + pageCount
  assert.ok(count > 0, 'expected queued observations from the browser tests')
  const failed = new Set<string>()
  const failing = segmentAnalytics({
    track: async (message) => {
      failed.add(message.messageId)
      throw Error('Destination unavailable')
    },
  })
  const first = await flushAnalytics(req, failing, 500)
  assert.equal(first.delivered, 0)
  assert.equal((await flushAnalytics(req, failing)).claimed, 0)
  await db.execute(sql`UPDATE ${ledger} SET retry_at=now() WHERE delivery='pending'`)
  if (pageLedger) await db.execute(sql`UPDATE ${pageLedger} SET retry_at=now() WHERE delivery='pending'`)
  const ids = new Set<string>()
  const goals = new Set<string>()
  // Exercise a real HTTP receiver with the same track contract a host's existing Segment client accepts.
  const receipts: any[] = []
  const receiver = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    receipts.push(JSON.parse(body))
    response.writeHead(200).end()
  })
  receiver.listen(0, '127.0.0.1')
  await once(receiver, 'listening')
  const address = receiver.address()
  assert.ok(address && typeof address === 'object')
  const sink = segmentAnalytics({
    track: async (message) => {
      const ack = await fetch(
        'http://127.0.0.1:' + address.port + '/v1/track',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(message),
        },
      )
      assert.ok(ack.ok)
    },
  })
  try {
    await Promise.all([
      flushAnalytics(req, sink, 500),
      flushAnalytics(req, sink, 500),
    ])
  } finally {
    receiver.close()
  }
  for (const message of receipts) {
    assert.ok(!ids.has(message.messageId))
    ids.add(message.messageId)
    assert.ok(failed.has(message.messageId))
    goals.add(message.properties.goal)
    assert.ok(
      message.anonymousId &&
        message.timestamp &&
        message.properties.variant_id &&
        message.properties.experiment_id,
    )
    assert.ok(
      ['Experiment Exposed', 'Experiment Conversion Attributed'].includes(
        message.event,
      ),
    )
  }
  assert.ok(
    receipts.some(
      (m) =>
        m.anonymousId === 'segment-test-visitor' &&
        m.properties.source_event_id,
    ),
  )
  assert.equal(ids.size, count)
  assert.ok(goals.has('demo-requested'))
  assert.equal((await flushAnalytics(req, sink)).claimed, 0)
  console.log(
    'PASS: database outbox recovered from a failed destination and two concurrent workers delivered',
    count,
    'distinct Segment messages.',
  )
} finally {
  await payload.destroy()
}
