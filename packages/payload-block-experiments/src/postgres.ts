import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { Scope } from './options.js'
import { isMongo, mongoMetrics } from './mongodb.js'
import type { PayloadRequest } from 'payload'

// Resolve table objects from the adapter to retain their configured PostgreSQL schema.
export async function store(req: PayloadRequest) {
  const adapter = req.payload.db as unknown as PostgresAdapter
  // Leave this optional peer to Node. Next must not resolve it in a Mongo-only host.
  const peer = '@payloadcms/db-postgres'
  const { sql }: typeof import('@payloadcms/db-postgres') = await import(
    /* webpackIgnore: true */ /* turbopackIgnore: true */ peer
  )
  const transaction = await req.transactionID
  const db = transaction ? adapter.sessions[transaction]?.db : adapter.drizzle
  if (!db) throw Error('Missing PostgreSQL transaction')
  return {
    db,
    sql,
    pageLedger: (adapter.tables as any).page_run_observations,
    ledger: adapter.tables.block_observations,
    experiments: adapter.tables.block_experiments,
  }
}

export type Metrics = {
  variant: string
  page: string | null
  occurrence: string | null
  exposures: number
  conversions: number
  visitors: number
  convertedVisitors: number
}
export async function metrics(
  req: PayloadRequest,
  experiment: string | number,
) {
  if (isMongo(req)) return mongoMetrics(req, experiment)
  const { db, ledger, sql } = await store(req)
  const result = await db.execute(sql`
    SELECT variant, page, occurrence,
      count(*) FILTER (WHERE kind='exposure')::int AS exposures,
      count(*) FILTER (WHERE kind='conversion')::int AS conversions,
      count(DISTINCT visitor) FILTER (WHERE kind='exposure')::int AS visitors,
      count(DISTINCT visitor) FILTER (WHERE kind='conversion')::int AS "convertedVisitors"
    FROM ${ledger} WHERE experiment_id=${experiment}
    GROUP BY GROUPING SETS ((variant), (variant,page), (variant,page,occurrence))
    ORDER BY variant, page NULLS FIRST, occurrence NULLS FIRST`)
  return result.rows as Metrics[]
}

export async function postgresBusinessMatches(
  req: PayloadRequest,
  visitor: string,
  input: Scope & { goal: string; eventID: string; occurredAt: string },
) {
  const { db, ledger, experiments, sql } = await store(req)
  const matches = await db.execute(sql`
    SELECT DISTINCT ON (o.experiment_id) o.experiment_id AS experiment, o.variant,o.page,o.occurrence,
      o.key, o.goal, o.tenant
    FROM ${ledger} o JOIN ${experiments} e ON e.id=o.experiment_id
    WHERE o.kind='exposure' AND o.visitor=${visitor} AND o.goal=${input.goal}
      AND o.tenant IS NOT DISTINCT FROM ${input.tenant ?? null} AND e.state='active'
      AND o.created_at <= ${input.occurredAt}::timestamptz
      AND o.created_at >= ${input.occurredAt}::timestamptz - coalesce(e.window_days,7) * interval '1 day'
      AND NOT EXISTS (SELECT 1 FROM ${ledger} c WHERE c.source_event_i_d=${input.eventID}
        AND c.experiment_id=o.experiment_id AND c.visitor=o.visitor)
    ORDER BY o.experiment_id,o.created_at DESC,o.id DESC`)
  return matches.rows
}

export async function pageRunMetrics(req: PayloadRequest, runID: string) {
  const { db, pageLedger: ledger, sql } = await store(req)
  if (!ledger) throw Error('Missing page-run observations table')
  const result = await db.execute(sql`
    select variant,
      count(*) filter (where kind='exposure')::int as exposures,
      count(*) filter (where kind='conversion')::int as conversions,
      count(distinct visitor) filter (where kind='exposure')::int as visitors,
      count(distinct visitor) filter (where kind='conversion')::int as "convertedVisitors"
    from ${ledger}
    where run_i_d=${runID}
    group by variant
  `)
  return result.rows
}
