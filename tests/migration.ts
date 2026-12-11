import assert from 'node:assert/strict'
import {
  sql,
  type MigrateUpArgs,
  type MigrateDownArgs,
} from '@payloadcms/db-postgres'
import { createLocalReq, getPayload } from 'payload'
import { migrations } from '../migrations'
if (!process.env.MIGRATION_TEST_DATABASE_URL)
  throw Error(
    'Set MIGRATION_TEST_DATABASE_URL to an empty test database',
  )
process.env.DATABASE_URL = process.env.MIGRATION_TEST_DATABASE_URL
const { default: config } = await import('../payload.config')
const payload = await getPayload({ config })
try {
  const db = payload.db.drizzle
  const tables = await db.execute(
    sql`select tablename from pg_tables where schemaname='public' and tablename not in ('payload_migrations')`,
  )
  assert.equal(tables.rows.length, 0, 'The test database must be empty')
  const steps = migrations.map((m) => ({
    name: m.name,
    up: (args: unknown) => m.up(args as MigrateUpArgs),
    down: (args: unknown) => m.down(args as MigrateDownArgs),
  }))
  await payload.db.migrate({ migrations: [steps[0]] })
  await db.execute(sql`with p as (
    insert into pages (title,slug,tenant,location,_status) values ('Legacy','legacy','north','east','published') returning id
  ) insert into pages_blocks_copy (_order,_parent_id,_path,id,body)
     select 1,id,'layout','legacy-row','Previous content' from p`)
  const generic = steps.find((m) => m.name === '20261210_000001_generic_scopes_and_goals')!
  const legacySteps = steps.slice(0, steps.indexOf(generic))
  const current = steps.slice(steps.indexOf(generic)+1)
  await payload.db.migrate({ migrations: legacySteps })
  // Rehearse the reversible incremental migrations before applying the intentionally irreversible cleanup.
  const args = { db, payload, req: await createLocalReq({}, payload) }
  const incremental = legacySteps.filter(m => m.name.startsWith('20261202_') || m.name === '20261209_000001_page_experiment_runs')
  for (const step of [...incremental].reverse()) await step.down(args)
  for (const step of incremental) await step.up(args)
  await generic.up(args)
  for (const step of current) await step.up(args)
  for (const step of [...current].reverse()) await step.down(args)
  for (const step of current) await step.up(args)
  await db.execute(sql`SELECT key, variant, campaign FROM experiment_assignments LIMIT 0`)
  await db.execute(sql`SELECT key, due_at, details FROM experiment_schedules LIMIT 0`)
  await db.execute(sql`SELECT source_event_i_d FROM page_run_observations LIMIT 0`)
  const page = (
    await payload.find({
      collection: 'pages',
      overrideAccess: false,
      where: { slug: { equals: 'legacy' } },
    })
  ).docs[0]
  assert.equal(page.layout?.[0].blockType, 'copy')
  assert.equal(page.layout?.[0].id, 'legacy-row')
  assert.ok(
    page.layout?.[0].blockType === 'copy' &&
      page.layout[0].body === 'Previous content',
  )
  const schema = await db.execute(sql`
    SELECT table_name, column_name, is_nullable, data_type
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name IN ('users', 'pages', 'block_experiments', 'block_observations', 'page_run_observations')
  `)
  const columns = schema.rows as { table_name: string; column_name: string; is_nullable: string; data_type: string }[]
  assert.equal(columns.some((c) => c.column_name === 'location'), false)
  for (const table of ['block_experiments', 'block_observations', 'page_run_observations']) {
    assert.equal(columns.find((c) => c.table_name === table && c.column_name === 'tenant')?.is_nullable, 'YES')
  }
  assert.equal(columns.find((c) => c.table_name === 'block_experiments' && c.column_name === 'goal')?.data_type, 'character varying')
  console.log(
    'PASS: the pre-migration published page retains its content, order and row ID.',
  )
} finally {
  await payload.destroy()
}
