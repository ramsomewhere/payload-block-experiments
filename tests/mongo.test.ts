import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import type { PayloadRequest } from 'payload'
import {
  blockExperiments,
  pageExperiments,
  pageExperimentRuns,
} from '../packages/payload-block-experiments/src/index'
import { mongoExperimentLock } from '../packages/payload-block-experiments/src/adapters/mongodb'
import { flushAnalytics } from '../packages/payload-block-experiments/src/analytics'
import {
  observe,
  recordBusinessGoal,
  report,
  changePlacement,
} from '../packages/payload-block-experiments/src/operations'
import {
  pseudonym,
  sign,
  signPageRunTicket,
} from '../packages/payload-block-experiments/src/core'
import {
  resolveOptions,
  type AnalyticsEvent,
} from '../packages/payload-block-experiments/src/options'

test('MongoDB refuses writes without a live Payload transaction', async () => {
  const req = {
    payload: { db: { name: 'mongoose', sessions: {} } },
  } as PayloadRequest
  await assert.rejects(mongoExperimentLock(req), /replicaSet/)
  req.transactionID = 'expired'
  await assert.rejects(mongoExperimentLock(req, 'visitor'), /replicaSet/)
})

// An opt-in replica set. Only the randomly named database created here is dropped.
const uri = process.env.AB_MONGO_TEST_URI
test(
  'MongoDB persists placements, unique events, goals, page results and outbox leases',
  {
    skip: !uri && 'Set AB_MONGO_TEST_URI to a MongoDB replica set URI',
  },
  async () => {
    const fromHost = createRequire(
      resolve(process.env.AB_MONGO_TEST_ROOT || '.', 'package.json'),
    )
    const load = (name: string) =>
      import(pathToFileURL(fromHost.resolve(name)).href)
    const [
      {
        buildConfig,
        getPayload,
        createLocalReq,
        initTransaction,
        killTransaction,
      },
      { mongooseAdapter },
    ] = await Promise.all([load('payload'), load('@payloadcms/db-mongodb')])
    const dbName = 'pbe_test_' + randomUUID().replaceAll('-', '')
    const url = new URL(uri!)
    url.pathname = '/' + dbName
    const secret = randomUUID()
    const rawVisitor = randomUUID()
    const received: AnalyticsEvent[] = []
    const options = resolveOptions({
      pages: 'pages',
      layout: 'layout',
      blocks: [{ slug: 'banner', fields: [{ type: 'text', name: 'heading' }] }],
      goals: [
        { value: 'ordered', label: 'Order', source: 'business' },
        { value: 'click', label: 'Click' },
      ],
      lock: mongoExperimentLock,
      consent: () => true,
      visitor: () => rawVisitor,
      analytics: {
        delivery: 'queued',
        async record(event) {
          received.push(event)
        },
      },
    })
    const config = await buildConfig({
      secret,
      typescript: { autoGenerate: false },
      db: mongooseAdapter({ url: url.href, ensureIndexes: true }),
      collections: [
        {
          slug: 'pages',
          versions: { drafts: true },
          fields: [
            { type: 'text', name: 'title' },
            { type: 'text', name: 'slug' },
            { type: 'blocks', name: 'layout', blocks: options.blocks },
          ],
        },
      ],
      plugins: [
        blockExperiments(options),
        pageExperiments(options),
        pageExperimentRuns(options),
      ],
    })
    const payload = await getPayload({ config })
    const visitor = pseudonym(payload.secret, rawVisitor)
    const user = { id: '678012345678901234567890', collection: 'users' }
    const request = () => createLocalReq({ user }, payload)
    const endpoint = async (path: string, data: unknown, id?: string) => {
      const handler = config.endpoints.find((e: any) => e.path === path).handler
      const req = await request()
      req.json = async () => data
      req.routeParams = { id }
      return (await handler(req)).json()
    }
    try {
      const page = await payload.create({
        user,
        collection: 'pages',
        depth: 0,
        data: {
          title: 'Root',
          slug: 'root',
          _status: 'published',
          layout: [{ blockType: 'banner', heading: 'A' }],
        },
      })
      const placement = await changePlacement(await request(), options, {
        page: page.id,
        row: page.layout[0].id,
        version: page.updatedAt,
        action: 'create',
      })
      assert.match(String(placement.experiment), /^[a-f0-9]{24}$/)
      const experiment = await payload.update({
        collection: 'block-experiments',
        user,
        id: placement.experiment,
        data: { state: 'active' },
        context: { abTransition: 'active' },
      })
      const variant = experiment.variants[0].id
      const exposure = async (occurrence: string, req?: PayloadRequest) =>
        observe(req ?? (await request()), options, {
          kind: 'exposure',
          ticket: sign(
            {
              experiment: experiment.id,
              page: page.id,
              variant,
              visitor,
              occurrence,
              goal: 'ordered',
              expires: Date.now() + 60_000,
            },
            payload.secret,
          ),
        })
      const tx = await request()
      assert.equal(await initTransaction(tx), true)
      await exposure('rolled-back', tx)
      await killTransaction(tx)
      assert.equal(
        (await report(await request(), options, experiment.id)).counts[0]
          .visitors,
        0,
      )

      await Promise.all([
        exposure('first'),
        exposure('first'),
        exposure('first'),
      ])
      const blockLedger = payload.db.collections['block-observations']
      await blockLedger.collection.updateMany(
        {},
        { $set: { createdAt: new Date(Date.now() - 8 * 86_400_000) } },
      )
      assert.equal(
        await recordBusinessGoal(await request(), options, {
          eventID: randomUUID(),
          goal: 'ordered',
          occurredAt: new Date().toISOString(),
        }),
        0,
      )
      await exposure('latest')
      const goal = {
        eventID: randomUUID(),
        goal: 'ordered',
        occurredAt: new Date().toISOString(),
      }
      assert.equal(
        await recordBusinessGoal(await request(), options, {
          ...goal,
          tenant: 'other',
        }),
        0,
      )
      const credit = async () =>
        recordBusinessGoal(await request(), options, goal)
      assert.deepEqual((await Promise.all([credit(), credit()])).sort(), [0, 1])
      const result = await report(await request(), options, experiment.id)
      assert.equal(result.counts[0].visitors, 1)
      assert.equal(result.counts[0].exposures, 2)
      assert.equal(result.counts[0].conversions, 1)
      assert.deepEqual(
        result.breakdown?.map((r) => [r.page, r.occurrence, r.conversions]),
        [
          [page.id, null, 1],
          [page.id, 'first', 0],
          [page.id, 'latest', 1],
        ],
      )

      // Replay after another eligible placement must not credit the same sale twice.
      await exposure('after-credit')
      assert.equal(
        await recordBusinessGoal(await request(), options, {
          ...goal,
          occurredAt: new Date().toISOString(),
        }),
        0,
      )

      const other = await payload.create({
        user,
        collection: 'pages',
        data: {
          title: 'Variant',
          slug: 'other',
          _status: 'published',
          _abVariantOf: page.id,
          _abPassPercentage: 50,
        },
      })
      const { run } = await endpoint('/page-runs/start', {
        root: page.id,
        goal: 'click',
        variants: [page.id, other.id].map((pageID) => ({ pageID, weight: 50 })),
      })
      const ticket = signPageRunTicket(
        {
          runID: run.id,
          page: page.id,
          variant: page.id,
          goal: 'click',
          visitor,
          expires: Date.now() + 60_000,
        },
        payload.secret,
      )
      for (const kind of ['exposure', 'exposure', 'conversion']) {
        const req = await request()
        req.json = async () => ({ ticket, kind })
        const response = await config.endpoints
          .find((e: any) => e.path === '/page-runs/observe')
          .handler(req)
        assert.equal(response.status, 204)
      }
      const results = await endpoint('/page-runs/:id/results', {}, run.id)
      assert.equal(results.counts[0].visitors, 1)
      assert.equal(results.counts[0].convertedVisitors, 1)
      const flush = async () =>
        flushAnalytics(await request(), options.analytics!)
      const failed = await flushAnalytics(await request(), {
        async record() {
          throw Error('Destination unavailable')
        },
      })
      assert.deepEqual(failed, { claimed: 6, delivered: 0 })
      assert.deepEqual(await flush(), { claimed: 0, delivered: 0 })
      for (const model of [
        blockLedger,
        payload.db.collections['page-run-observations'],
      ]) {
        await model.collection.updateMany(
          { delivery: 'pending' },
          { $set: { retryAt: new Date() } },
        )
      }
      await Promise.all([flush(), flush()])
      assert.equal(received.length, 6)
      assert.equal(new Set(received.map((e) => e.eventID)).size, 6)
      assert.ok(
        received.some(
          (e) =>
            e.experiment === experiment.id && e.sourceEventID === goal.eventID,
        ),
      )
      assert.ok(
        received.some(
          (e) => e.experiment === run.id && e.occurrence === 'page-run',
        ),
      )
      assert.deepEqual(await flush(), { claimed: 0, delivered: 0 })
    } finally {
      try {
        assert.equal(payload.db.connection.name, dbName)
        await payload.db.connection.dropDatabase()
      } finally {
        await payload.destroy()
      }
    }
  },
)
