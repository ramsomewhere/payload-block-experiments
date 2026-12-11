import assert from 'node:assert/strict'
import test from 'node:test'
import type { Endpoint, PayloadRequest } from 'payload'
import { pageExperimentRuns } from '../packages/payload-block-experiments/src/page-run-store'
import {
  signPageRunTicket,
  pseudonym,
} from '../packages/payload-block-experiments/src/core'
import { startPageRun } from '../packages/payload-block-experiments/src/page-run'

const goals = [
  { value: 'purchase', label: 'Payment received', source: 'business' as const },
]
const options = {
  pages: 'pages',
  goals,
  visitor: () => 'visitor',
  consent: () => true,
  lock: async () => {},
}
const definition = {
  id: 'run',
  control: 'A',
  goal: 'purchase',
  goalSource: 'business' as const,
  tenant: 'north',
  windowDays: 1,
  variants: [
    { id: 'A', pageID: '1', weight: 50, path: '/a' },
    { id: 'B', pageID: '2', weight: 50, path: '/b' },
  ],
}
const secret = 'test-secret'
const visitor = pseudonym(secret, 'visitor')
const ticket = signPageRunTicket(
  {
    goal: 'purchase',
    visitor,
    variant: 'B',
    page: '2',
    runID: 'run',
    tenant: 'north',
    expires: Date.now() + 60_000,
  },
  secret,
)

test('page runs accept business-only catalogs and expose server-confirmed goals to editors', async () => {
  const config = await pageExperimentRuns(options)({
    collections: [
      { slug: 'pages', fields: [{ name: '_abVariantOf', type: 'text' }] },
    ],
  } as any)
  const panel = config.collections![0].fields.find(
    (field) => 'name' in field && field.name === 'abPageRunPanel',
  ) as any
  assert.deepEqual(panel.admin.components.Field.clientProps.goals, [
    { ...goals[0], description: undefined },
  ])
})

test('page runs reject ambiguous goal sources and invalid snapshot source values', () => {
  assert.throws(() =>
    pageExperimentRuns({
      ...options,
      goals: [...goals, { value: 'purchase', label: 'Click' }],
    }),
  )
  assert.throws(() =>
    startPageRun({ ...definition, goalSource: 'client' as any }, 100),
  )
})

test('a signed business exposure ticket cannot authorize a browser conversion after the catalog changes', async () => {
  const config = await pageExperimentRuns({
    ...options,
    goals: [{ value: 'purchase', label: 'Click' }],
  })({
    collections: [
      { slug: 'pages', fields: [{ name: '_abVariantOf', type: 'text' }] },
    ],
  } as any)
  const observe = (config.endpoints as Endpoint[]).find(
    (e) => e.path === '/page-runs/observe',
  )!
  const snapshot = startPageRun(definition, Date.now())
  const req = {
    transactionID: 'outer',
    json: async () => ({
      ticket,
      kind: 'conversion',
      sourceEventID: 'fake',
      goalSource: 'click',
    }),
    payload: {
      secret,
      db: {},
      find: async ({ collection }: any) => {
        if (collection === 'page-experiment-runs')
          return { docs: [{ state: 'active', snapshot }] }
        return { docs: [] }
      },
    },
  } as unknown as PayloadRequest
  await assert.rejects(async () => observe.handler(req), /server|business/i)
})

test('only an eligible exposure can earn page credit, with the captured visitor and variant', async () => {
  const { recordPageBusinessGoal } =
    await import('../packages/payload-block-experiments/src/goals')
  const occurredAt = new Date().toISOString()
  const goal = {
    occurredAt,
    eventID: 'order-17',
    goal: 'purchase',
    tenant: 'north',
  }
  const run = startPageRun(definition, Date.now() - 2 * 86_400_000)
  const prefix = pseudonym(secret, JSON.stringify([run.id, visitor]))
  const exposure = {
    key: prefix + '.exposure',
    kind: 'exposure',
    visitor,
    runID: run.id,
    tenant: run.tenant,
    variant: 'B',
    page: '2',
    goal: run.goal,
    createdAt: occurredAt,
  }
  let snapshot = run
  const records = [exposure]
  const sent: any[] = []
  const req = {
    payload: {
      secret,
      db: {
        beginTransaction: async () => 'tx',
        commitTransaction: async () => {},
        rollbackTransaction: async () => {},
      },
      find: async ({ collection }: any) =>
        collection === 'page-experiment-runs'
          ? { docs: [{ runID: run.id, state: snapshot.state, snapshot }] }
          : { docs: records },
      create: async ({ data }: any) => {
        records.push(data)
      },
      update: async () => {},
    },
  } as unknown as PayloadRequest
  const opt = {
    ...options,
    analytics: {
      async record(event: unknown) {
        sent.push(event)
      },
    },
  }
  assert.equal(
    await recordPageBusinessGoal(req, { ...opt, consent: () => false }, goal),
    0,
  )
  assert.equal(
    await recordPageBusinessGoal(
      req,
      { ...opt, visitor: () => undefined },
      goal,
    ),
    0,
  )
  await assert.rejects(
    recordPageBusinessGoal(req, opt, { ...goal, eventID: '  ' }),
  )
  await assert.rejects(
    recordPageBusinessGoal(req, opt, { ...goal, goal: 'unknown' }),
  )
  await assert.rejects(
    recordPageBusinessGoal(req, opt, { ...goal, occurredAt: 'invalid' }),
  )
  assert.equal(
    await recordPageBusinessGoal(req, opt, { ...goal, tenant: 'south' }),
    0,
  )
  assert.equal(
    await recordPageBusinessGoal(
      req,
      { ...opt, visitor: () => 'other-visitor' },
      goal,
    ),
    0,
  )
  snapshot = { ...run, tenant: 'south' }
  assert.equal(await recordPageBusinessGoal(req, opt, goal), 0)
  snapshot = { ...run, state: 'finished' }
  assert.equal(await recordPageBusinessGoal(req, opt, goal), 0)
  snapshot = { ...run, state: 'paused' }
  assert.equal(await recordPageBusinessGoal(req, opt, goal), 0)
  snapshot = { ...run, goalSource: 'click' }
  assert.equal(await recordPageBusinessGoal(req, opt, goal), 0)
  snapshot = run
  exposure.createdAt = new Date(Date.parse(occurredAt) + 1).toISOString()
  assert.equal(await recordPageBusinessGoal(req, opt, goal), 0)
  exposure.createdAt = new Date(
    Date.parse(occurredAt) - 86_400_001,
  ).toISOString()
  assert.equal(await recordPageBusinessGoal(req, opt, goal), 0)
  exposure.createdAt = new Date(
    Date.parse(occurredAt) - 86_400_000,
  ).toISOString()
  assert.equal(await recordPageBusinessGoal(req, opt, goal), 1)
  assert.equal(await recordPageBusinessGoal(req, opt, goal), 0)
  assert.equal(records.length, 2)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].experiment, 'run')
  assert.equal(sent[0].page, '2')
  assert.equal(sent[0].variant, 'B')
  assert.equal(sent[0].sourceEventID, 'order-17')
  assert.equal(sent[0].eventID, prefix + '.conversion')
  assert.equal(sent[0].visitor, visitor)

  // An afterChange hook owns the surrounding transaction. The outbox worker
  // must be the first component that can deliver the new conversion.
  records.pop()
  req.transactionID = 'outer'
  assert.equal(await recordPageBusinessGoal(req, opt, goal), 1)
  assert.equal(sent.length, 1)
  assert.equal((records[1] as any).delivery, 'pending')
  assert.equal((records[1] as any).sourceEventID, 'order-17')
})
