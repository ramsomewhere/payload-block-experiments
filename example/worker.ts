import { createLocalReq, getPayload } from 'payload'
import config from '../payload.config'
import { options } from './model'
import { flushAnalytics } from 'payload-block-experiments/analytics'
if (!options.analytics) {
  console.log('External analytics disabled; internal measurement remains available.')
} else {
  const payload = await getPayload({ config })
  try {
    const req = await createLocalReq({}, payload)
    console.log(await flushAnalytics(req, options.analytics))
  } finally {
    await payload.destroy()
  }
}
