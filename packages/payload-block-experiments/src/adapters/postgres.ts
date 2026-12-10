import { sql, type PostgresAdapter } from '@payloadcms/db-postgres'
import type { PayloadRequest } from 'payload'

// Serialize editorial changes while allowing independent visitors to record events concurrently.
export async function postgresExperimentLock(
  req: PayloadRequest,
  observationKey?: string,
) {
  const id = await req.transactionID
  const tx =
    id && (req.payload.db as unknown as PostgresAdapter).sessions[id]?.db
  if (!tx) throw Error('A PostgreSQL transaction is required')
  if (observationKey) {
    await tx.execute(sql`select pg_advisory_xact_lock_shared(42501, 301)`)
    await tx.execute(
      sql`select pg_advisory_xact_lock(42502, hashtext(${observationKey}))`,
    )
  } else await tx.execute(sql`select pg_advisory_xact_lock(42501, 301)`)
}
