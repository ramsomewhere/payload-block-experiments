import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildConfig,
  createLocalReq,
  type Payload,
  type PayloadRequest,
} from 'payload'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { MongoLockConflict } from '../packages/payload-block-experiments/src/adapters/mongodb'
import { resolveOptions } from '../packages/payload-block-experiments/src/options'
import {
  afterScheduleCommit,
  runExperimentSchedules,
  withExperimentScheduling,
} from '../packages/payload-block-experiments/src/scheduling'

const time = (minutes: number) => new Date(Date.now() + minutes * 60_000)
const dates = () => ({
  startAt: time(5).toISOString(),
  endAt: time(15).toISOString(),
})
const actor = { id: 3, collection: 'users', role: 'editor' }
const draft = () => ({
  id: 8,
  updatedAt: 'v1',
  state: 'draft',
  goal: 'book',
  name: 'Banner',
  variants: ['a', 'b'].map((id) => ({
    id,
    label: id,
    weight: 50,
    content: [{ blockType: 'copy' }],
  })),
})

async function setup() {
  const options = {
    ...resolveOptions({
      pages: 'pages',
      layout: 'layout',
      blocks: [{ slug: 'copy', fields: [] }],
      goals: [
        { value: 'book', label: 'Book' },
        { value: 'order', label: 'Order', source: 'business' },
      ],
      visitor: () => undefined,
      consent: () => false,
      canManage: (req) => (req.user as any)?.role === 'editor',
      canManagePage: (req) =>
        (req.user as any)?.role === 'editor' &&
        (req.user as any)?.canEditPages !== false,
      lock: async () => {
        if (state.lockConflicts > 0) {
          state.lockConflicts--
          throw new MongoLockConflict()
        }
      },
    }),
    scheduling: true,
  }
  const state: any = {
    actor: { ...actor },
    experiment: draft(),
    schedule: null,
    run: null,
    calls: [],
    commits: [],
  }
  const pages = [
    { id: 10, _status: 'published', updatedAt: 'v1', slug: 'home' },
    {
      id: 11,
      _status: 'published',
      updatedAt: 'v1',
      slug: 'new',
      _abVariantOf: 10,
      _abPassPercentage: 50,
    },
  ]
  const change = async (req: PayloadRequest) => {
    const input = await req.json!()
    assert.equal(req.user?.id, 3)
    assert.ok(req.transactionID)
    state.calls.push(input)
    if (state.failOnce) {
      state.failOnce = false
      throw Error('database unavailable')
    }
    if (input.state)
      Object.assign(state.experiment, {
        state: input.state,
        updatedAt: input.state + '-v',
      })
    else
      state.run = {
        runID: 'run-1',
        root: '10',
        revision: (state.run?.revision || 0) + 1,
        snapshot: {
          id: 'run-1',
          control: '10',
          state: input.type === 'pause' ? 'paused' : 'active',
        },
      }
    await afterScheduleCommit(req, () => {
      assert.equal(req.transactionID, undefined)
      state.commits.push(input)
    })
    return Response.json(
      input.state
        ? { id: 8, state: input.state }
        : { run: state.run.snapshot, revision: state.run.revision },
    )
  }
  const config = await buildConfig(
    withExperimentScheduling(
      {
        secret: 'schedule-fixture',
        db: postgresAdapter({
          pool: { connectionString: 'postgres://test.invalid/unit' },
        }),
        collections: [
          { slug: 'users', auth: true, fields: [] },
          { slug: 'pages', fields: [] },
          {
            slug: 'block-experiments',
            fields: [],
            endpoints: [
              { path: '/:id/transition', method: 'post', handler: change },
            ],
          },
          {
            slug: 'page-experiment-runs',
            fields: [],
            custom: { pageRunScheduling: options },
          },
        ],
        endpoints: [
          { path: '/page-runs/start', method: 'post', handler: change },
          {
            path: '/page-runs/:id/transition',
            method: 'post',
            handler: change,
          },
        ],
      },
      options,
    ),
  )
  const payload = {
    config,
    collections: Object.fromEntries(
      config.collections.map((config) => [config.slug, { config }]),
    ),
    logger: { warn() {}, error() {} },
    db: {
      beginTransaction: async () => 'test-tx',
      commitTransaction: async () => {},
      rollbackTransaction: async () => {},
    },
    findByID: async ({ collection, id }: any) => {
      if (collection === 'users') return state.actor
      if (collection === 'block-experiments') return state.experiment
      if (collection === 'pages')
        return pages.find((page) => String(page.id) === String(id))
      if (collection === 'experiment-schedules') return state.schedule
      throw Error('Unknown collection ' + collection)
    },
    find: async ({ collection, where }: any) => {
      if (collection === 'experiment-schedules') {
        const due = where?.dueAt?.less_than_equal
        const schedule = state.schedule
        return {
          docs:
            schedule && (!due || (schedule.dueAt && schedule.dueAt <= due))
              ? [structuredClone(schedule)]
              : [],
        }
      }
      if (collection === 'page-experiment-runs')
        return { docs: state.run ? [state.run] : [] }
      if (collection === 'pages')
        return { docs: where?.abUses ? [pages[0]] : [pages[1]] }
      throw Error('Unknown collection ' + collection)
    },
    create: async ({ data }: any) => (state.schedule = { id: 1, ...data }),
    update: async ({ data }: any) =>
      (state.schedule = { ...state.schedule, ...data }),
  } as unknown as Payload
  const request = async (
    kind: 'block' | 'page',
    input?: object,
    user: any = actor,
  ) => {
    const req = await createLocalReq({ user }, payload)
    req.routeParams = { kind, target: kind === 'block' ? '8' : '10' }
    req.json = async () => input
    const endpoint = (config.endpoints || []).find(
      (e) =>
        e.path === '/_ab/schedules/:kind/:target' &&
        e.method === (input ? 'post' : 'get'),
    )!
    const response = await endpoint.handler(req)
    return response.json()
  }
  return {
    request,
    state,
    pages,
    goals: options.goals,
    tick: (minutes: number) =>
      runExperimentSchedules(payload, { now: time(minutes) }),
  }
}

const block = () => ({
  ...dates(),
  action: 'save',
  version: 'v1',
  pages: ['10'],
})
const page = () => ({
  ...dates(),
  action: 'save',
  goal: 'book',
  windowDays: 7,
  variants: [
    { pageID: 10, weight: 50 },
    { pageID: 11, weight: 50 },
  ],
})

test('block schedules start and pause exactly once and never choose a winner', async () => {
  const { request, state, tick } = await setup()
  const result = await request('block', block())
  assert.ok(result.schedule.revision)
  assert.doesNotMatch(JSON.stringify(result), /actor|editor|snapshot/)
  await tick(1)
  assert.equal(state.calls.length, 0)
  await tick(6)
  await tick(7)
  assert.deepEqual(state.calls, [
    { state: 'active', version: 'v1', pages: ['10'] },
  ])
  await tick(16)
  await tick(17)
  assert.deepEqual(state.calls[1], {
    state: 'paused',
    version: 'active-v',
    pages: ['10'],
  })
  assert.equal(state.calls.length, 2)
  assert.equal(state.commits.length, 2)
  assert.equal((await request('block')).schedule.status, 'completed')
})

test('page starts capture live allocation and automatic end pauses the same run', async () => {
  const { request, state, tick } = await setup()
  await request('page', page())
  await tick(6)
  await tick(16)
  assert.deepEqual(
    state.calls[0].variants.map((v: any) => [String(v.pageID), v.weight]),
    [
      ['10', 50],
      ['11', 50],
    ],
  )
  assert.equal(state.calls[0].goal, 'book')
  assert.deepEqual(state.calls[1], { type: 'pause', revision: 1 })
  assert.equal(state.run.snapshot.state, 'paused')
})

test('rejects stale edits and revoked access, and skips a missed window', async () => {
  for (const reason of ['access', 'version', 'expired', 'published page']) {
    const { request, state, tick, pages } = await setup()
    if (reason === 'published page') {
      await request('page', page())
      pages[1].updatedAt = 'v2'
    } else await request('block', block())
    if (reason === 'access') state.actor.role = 'reader'
    if (reason === 'version') state.experiment.updatedAt = 'v2'
    await tick(reason === 'expired' ? 16 : 6)
    assert.equal(state.calls.length, 0, reason)
    assert.equal(
      state.schedule.details.status,
      reason === 'expired' ? 'expired' : 'blocked',
      reason,
    )
  }
})

test('only signed-in managers can save or cancel, and stale clients cannot overwrite schedules', async () => {
  const { request, state, tick } = await setup()
  await assert.rejects(request('block', block(), null), /sign in/i)
  await assert.rejects(
    request('block', block(), { ...actor, role: 'reader' }),
    /permission/i,
  )
  await assert.rejects(
    request('block', { ...block(), endAt: time(2).toISOString() }),
    /end/i,
  )
  await assert.rejects(
    request('block', { ...block(), startAt: '2030-02-03T05:00' }),
    /time zone/i,
  )
  await assert.rejects(request('block', { ...block(), pages: [] }), /changed/i)
  const { schedule } = await request('block', block())
  await assert.rejects(request('block', block()), /changed/i)
  await request('block', { action: 'cancel', revision: schedule.revision })
  await tick(9)
  assert.equal(state.calls.length, 0)
  assert.equal(state.schedule.details.status, 'cancelled')
})

test('an active experiment can schedule only a pause and failed infrastructure retries safely', async () => {
  const { state, request, tick } = await setup()
  state.experiment.state = 'active'
  await request('block', { ...block(), startAt: null })
  state.failOnce = true
  await tick(16)
  assert.equal(state.commits.length, 0)
  await tick(21)
  assert.equal(state.commits.length, 1)
  assert.equal(state.commits[0].state, 'paused')
})

test('page scheduling accepts business goals and blocks a changed source before launch', async () => {
  const delivery = await setup()
  await delivery.request('page', { ...page(), goal: 'order' })
  await delivery.tick(6)
  assert.equal(delivery.state.calls[0].goal, 'order')
  const changed = await setup()
  await changed.request('page', { ...page(), goal: 'order' })
  changed.goals[1].source = 'click'
  await changed.tick(6)
  assert.equal(changed.state.calls.length, 0)
  assert.equal(changed.state.schedule.details.status, 'blocked')
})

test('manual transitions supersede a scheduled pause and paused runs resume without creating a second run', async () => {
  const { state, request, tick } = await setup()
  state.run = {
    runID: 'run-1',
    revision: 3,
    root: '10',
    snapshot: { state: 'paused', goal: 'book', goalSource: 'click' },
  }
  await request('page', {
    action: 'save',
    ...dates(),
    runID: 'run-1',
    runRevision: 3,
  })
  await tick(6)
  assert.deepEqual(state.calls, [{ type: 'resume', revision: 3 }])
  state.run.revision += 2
  await tick(16)
  assert.equal(state.calls.length, 1)
  assert.equal(state.schedule.details.status, 'blocked')
})

test('a later cancellation must still authorize all pages using the block', async () => {
  const { request, state } = await setup()
  const { schedule } = await request('block', block())
  await assert.rejects(
    request(
      'block',
      { action: 'cancel', revision: schedule.revision },
      { ...actor, canEditPages: false },
    ),
    /cannot edit/i,
  )
  assert.equal(state.schedule.details.status, 'waiting')
})

test('a busy editor lock is retried on the next tick without blocking a valid start', async () => {
  const { state, request, tick } = await setup()
  await request('block', block())
  state.lockConflicts = 8
  const first = await tick(6)
  assert.equal(first.blocked, 0)
  assert.equal(first.retried, 1)
  assert.equal(state.calls.length, 0)
  await tick(8)
  assert.equal(state.experiment.state, 'active')
})
