// Integration fixture for the seeded example. Restrict writes to an isolated test database.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createLocalReq, getPayload } from 'payload'
import { sql } from '@payloadcms/db-postgres'
import config from '../payload.config'
import { options } from '../example/model'
import { pseudonym, sign } from 'payload-block-experiments/core'
import { observe, recordBusinessGoal } from '../packages/payload-block-experiments/src/operations'
import { store } from '../packages/payload-block-experiments/src/postgres'
if (!process.env.AB_DELIVERY_TEST)
  throw Error('An isolated integration database is required')
const payload = await getPayload({ config })
try {
  const visitor = randomUUID()
  const req = await createLocalReq(
    {
      req: {
        headers: new Headers({
          cookie: 'ab-visitor=' + visitor + '; ab-consent=yes',
        }),
      },
    },
    payload,
  )
  const exp = (
    await payload.find({
      collection: 'block-experiments',
      where: {
        and: [
          { state: { equals: 'active' } },
          { goal: { equals: 'demo-requested' } },
        ],
      },
      depth: 0,
      limit: 1,
    })
  ).docs[0]
  assert.ok(exp)
  const { db, ledger } = await store(req)
  const identity = pseudonym(payload.secret, visitor)
  const ticket = (occurrence: string) =>
    sign(
      {
        experiment: exp.id,
        variant: exp.variants[0].id!,
        occurrence,
        page: 1,
        tenant: exp.tenant,
        goal: exp.goal,
        visitor: identity,
        expires: Date.now() + 60000,
      },
      payload.secret,
    )
  await observe(req, options, { kind: 'exposure', ticket: ticket('old') })
  await db.execute(
    sql`UPDATE ${ledger} SET created_at=now()-interval '91 days' WHERE visitor=${identity}`,
  )
  const goal = {
    tenant: exp.tenant,
    goal: exp.goal,
    eventID: randomUUID(),
    occurredAt: new Date().toISOString(),
  }
  assert.equal(await recordBusinessGoal(req, options, goal), 0)
  await observe(req, options, { kind: 'exposure', ticket: ticket('first') })
  await observe(req, options, { kind: 'exposure', ticket: ticket('latest') })
  goal.occurredAt = new Date().toISOString()
  assert.equal(
    await recordBusinessGoal(req, options, { ...goal, tenant: 'different' }),
    0,
  )
  assert.equal(
    await recordBusinessGoal(req, { ...options, consent: () => false }, goal),
    0,
  )
  await assert.rejects(
    observe(req, options, { kind: 'conversion', ticket: ticket('latest') }),
  )
  assert.equal(await recordBusinessGoal(req, options, goal), 1)
  assert.equal(await recordBusinessGoal(req, options, goal), 0)
  const credits = await db.execute(
    sql`SELECT occurrence FROM ${ledger} WHERE visitor=${identity} AND kind='conversion'`,
  )
  assert.deepEqual(
    credits.rows.map((r) => r.occurrence),
    ['latest'],
  )
  console.log(
    'PASS: attribution window, source replay, latest placement, scope, trusted goal and consent.',
  )
} finally {
  await payload.destroy()
}
