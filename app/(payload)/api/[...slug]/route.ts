import config from '@payload-config'
import { sql, type PostgresAdapter } from '@payloadcms/db-postgres'
import { revalidatePath, revalidateTag } from 'next/cache'
import { getPayload } from 'payload'
import {
  REST_GET,
  REST_POST,
  REST_DELETE,
  REST_PATCH,
  REST_OPTIONS,
  REST_PUT,
} from '@payloadcms/next/routes'
import { pagePath, routingTag } from '../../../../example/routing'
import { collectSiteChanges } from '../../../../example/site-changes'

type WriteHandler = ReturnType<typeof REST_POST>

function revalidateAfterWrite(handler: WriteHandler): WriteHandler {
  return (req, args) => collectSiteChanges(async (changes) => {
    const response = await handler(req, args)
    if (!response.ok) return response

    if (changes.slugs.size || changes.experiments.size)
      revalidateTag(routingTag)

    if (changes.experiments.size) {
      try {
        const { db } = await getPayload({ config })
        const matches = [...changes.experiments.values()].map(
          (experiment) => sql`(placement.experiment_id = ${experiment.id} and page.tenant = ${experiment.tenant})`,
        )
        const postgres = db as unknown as PostgresAdapter
        const { rows } = await postgres.drizzle.execute<{ slug: string }>(sql`
          select distinct page.slug
          from pages_blocks_ab_placement placement
          join pages page on page.id = placement._parent_id
          where page._status = 'published' and (${sql.join(matches, sql` or `)})
        `)
        for (const { slug } of rows) changes.slugs.add(slug)
      } catch (error) {
        console.error('Could not revalidate the affected experiment pages', error)
        revalidatePath('/(site)/[[...slug]]', 'page')
      }
    }
    if (changes.articles) revalidatePath('/(site)/[[...slug]]', 'page')
    for (const slug of changes.slugs) {
      revalidatePath(pagePath(slug))
      if (slug === 'demo') revalidatePath('/')
    }
    return response
  })
}

export const GET = REST_GET(config),
  POST = revalidateAfterWrite(REST_POST(config)),
  DELETE = revalidateAfterWrite(REST_DELETE(config)),
  PATCH = revalidateAfterWrite(REST_PATCH(config)),
  OPTIONS = REST_OPTIONS(config),
  PUT = revalidateAfterWrite(REST_PUT(config))
