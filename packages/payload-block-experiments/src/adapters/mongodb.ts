import { createHash } from 'node:crypto'
import { APIError, type PayloadRequest } from 'payload'
import { mongoDB, mongoSession } from '../mongodb.js'

const stripes = Array.from({ length: 64 }, (_, i) => i)
const editorialLocks = new WeakSet<object>()

export class MongoLockConflict extends APIError {
  constructor() {
    super('Another experiment write is in progress. Retry the operation.', 409)
  }
}

/**
 * Write a bounded set of fence documents in the Payload session. Editors write
 * every stripe, observers only their visitor's stripe. Conflicting transactions
 * cannot both commit, including when the writers run on different servers.
 */
export async function mongoExperimentLock(
  req: PayloadRequest,
  observationKey?: string,
) {
  const db = mongoDB(req)
  const session = await mongoSession(req, true)
  if (editorialLocks.has(session)) return
  const keys = observationKey
    ? [createHash('sha256').update(observationKey).digest()[0] % stripes.length]
    : stripes
  try {
    await db.connection.db
      .collection('payload_block_experiment_locks')
      .bulkWrite(
        keys.map((_id) => ({
          updateOne: {
            filter: { _id },
            update: { $inc: { revision: 1 } },
            upsert: true,
          },
        })),
        { session },
      )
    if (!observationKey) editorialLocks.add(session)
  } catch (error) {
    const cause = error as {
      code?: number
      hasErrorLabel?(label: string): boolean
    }
    // An initial concurrent upsert may fail with duplicate key instead of WriteConflict.
    if (
      cause.code === 11000 ||
      cause.code === 112 ||
      cause.hasErrorLabel?.('TransientTransactionError')
    )
      throw new MongoLockConflict()
    throw error
  }
}
