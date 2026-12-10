import { loadExperimentRouting } from '../../../../example/routing-data'

export const dynamic = 'force-dynamic'

export async function GET() {
  return Response.json(await loadExperimentRouting(), {
    headers: { 'Cache-Control': 'private, no-store' },
  })
}
