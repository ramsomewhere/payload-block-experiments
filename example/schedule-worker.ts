import { getPayload } from 'payload'
import { runExperimentSchedules } from 'payload-block-experiments'
import config from '../payload.config'

const payload = await getPayload({ config })
try {
  const result = await runExperimentSchedules(payload)
  console.log(result)
  if (result.blocked || result.retried || result.callbackErrors)
    process.exitCode = 1
} finally {
  await payload.destroy()
}
