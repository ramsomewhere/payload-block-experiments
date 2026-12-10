import { sql, type PostgresAdapter } from '@payloadcms/db-postgres'
import { unstable_cache } from 'next/cache'
import { getPayload } from 'payload'
import { projectPageRunRoute, refID, type PageRun } from 'payload-block-experiments/core'
import config from '@payload-config'
import { pagePath, routingTag, type ExperimentRouting } from './routing'

export const loadExperimentRouting = unstable_cache(
  async (): Promise<ExperimentRouting> => {
    const payload = await getPayload({ config })
    const db = payload.db as unknown as PostgresAdapter
    const { rows } = await db.drizzle.execute<{
      slug: string
      original: string | null
      bucket: string | null
      percentage: number | null
    }>(sql`
      select distinct page.slug, null::varchar as original,
        null::varchar as bucket, null::double precision as percentage
      from block_experiments experiment
      join pages_blocks_ab_placement placement on placement.experiment_id = experiment.id
      join pages page on page.id = placement._parent_id
      where experiment.state = 'active' and page._status = 'published' and page.slug is not null
        and experiment.tenant = page.tenant
      union
      select variant.slug, parent.slug as original, variant.id::varchar as bucket,
        variant._abpasspercentage::double precision as percentage
      from pages variant
      left join pages parent on parent.id = variant._abvariantof_id
        and parent._status = 'published' and parent.tenant = variant.tenant
        and parent._abvariantof_id is null
      where variant._status = 'published' and variant.slug is not null
        and variant._abvariantof_id is not null
    `)
    const privatePaths = new Set<string>()
    const pageTests: ExperimentRouting['pageTests'] = Object.create(null)
    for (const { slug, original, bucket, percentage } of rows) {
      const path = pagePath(slug)
      privatePaths.add(path)
      if (original && bucket && percentage !== null && percentage !== 0) {
        const originalPath = pagePath(original)
        ;(pageTests[originalPath] ??= []).push({
          bucket,
          rewritePath: path,
          passPercentage: percentage,
        })
      }
    }
    const pageRuns: NonNullable<ExperimentRouting['pageRuns']> = Object.create(null)
    if (process.env.ENABLE_PAGE_EXPERIMENT_RUNS === '1') {
      const runTable = (db.tables as any).page_experiment_runs
      const { rows: records } = await db.drizzle.execute<{ root: string; snapshot: PageRun }>(sql`
        select distinct on (root) root, snapshot
        from ${runTable}
        order by root, created_at desc, id desc
      `)
      // Newest run wins; never revive a superseded run when its winner disappears.
      const latest = new Map<string, PageRun>()
      for (const record of records) latest.set(record.root, record.snapshot)
      const ids = [...new Set([...latest.values()].flatMap(run => run.variants.map(v => v.pageID)))]
      if (ids.length) {
        const result = await payload.find({
          collection: 'pages', overrideAccess: false, depth: 0, pagination: false,
          draft: false, where: { and: [{ id: { in: ids.map(id => /^\d+$/.test(id) ? Number(id) : id) } }, { _status: { equals: 'published' } }] },
        })
        const published = result.docs.map(doc => ({
          id: String(doc.id), path: pagePath(doc.slug), tenant: doc.tenant,
          original: doc._abVariantOf ? String(refID(doc._abVariantOf)) : null,
        }))
        for (const run of latest.values()) {
          const route = projectPageRunRoute(run, published)
          if (!route) continue
          pageRuns[route.controlPath] = route
          privatePaths.add(route.controlPath)
          for (const variant of route.variants) privatePaths.add(variant.rewritePath)
          if (route.winnerPath) privatePaths.add(route.winnerPath)
        }
      }
    }
    return { privatePaths: [...privatePaths], pageTests, pageRuns }
  },
  [routingTag, 'native-page-routing-v2', process.env.ENABLE_PAGE_EXPERIMENT_RUNS ?? '0'],
  { tags: [routingTag], revalidate: 60 },
)
