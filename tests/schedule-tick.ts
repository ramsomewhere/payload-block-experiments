// Only execute the fixture's queue row, even when several tests share a database.
import { getPayload } from 'payload'
import { runExperimentSchedules } from 'payload-block-experiments'
import config from '../payload.config'

const [kind, target, timestamp] = process.argv.slice(2)
if (
  (kind !== 'block' && kind !== 'page') ||
  !target ||
  !timestamp ||
  process.env.ENABLE_EXPERIMENT_SCHEDULING !== '1'
)
  throw Error('Expected a scheduled test fixture')
const payload = await getPayload({ config })
try {
  const result = await runExperimentSchedules(payload, {
    now: new Date(timestamp),
    only: { kind, target },
  })
  if (result.blocked || result.retried || result.callbackErrors)
    throw Error(
      'Worker could not apply the scheduled action ' + JSON.stringify(result),
    )
} finally {
  await payload.destroy()
}
