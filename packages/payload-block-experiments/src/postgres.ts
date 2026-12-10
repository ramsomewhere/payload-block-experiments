import { sql, type PostgresAdapter } from '@payloadcms/db-postgres'
import type { PayloadRequest } from 'payload'

// Resolve table objects from the adapter to retain their configured PostgreSQL schema.
export async function store(req: PayloadRequest) {
  const adapter = req.payload.db as unknown as PostgresAdapter
  const transaction = await req.transactionID
  const db = transaction ? adapter.sessions[transaction]?.db : adapter.drizzle
  if (!db) throw Error('Missing PostgreSQL transaction')
  return {
    db,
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
  const { db, ledger } = await store(req)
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
