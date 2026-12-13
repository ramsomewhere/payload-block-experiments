import { notFound } from 'next/navigation'
import Link from 'next/link'
import { cache } from 'react'
import { getPayload, type TypedUser } from 'payload'
import config from '@payload-config'
import { collection, type Experiment, type Row } from 'payload-block-experiments/core'
import { PageRunObservation, renderLayout } from 'payload-block-experiments/render'
import { pseudonym, signPageRunTicket } from 'payload-block-experiments/core'
import { collectAssignments } from 'payload-block-experiments/next'
import { Booking, Consent, DemoRequest } from './components'

export type SiteParams = Promise<{ slug?: string[] }>
export type SiteSearch = Promise<Record<string, string | string[] | undefined>>

export async function siteSlug(params: SiteParams) {
  return (await params).slug?.join('/') || 'demo'
}

async function findPage(slug: string, user: TypedUser | null = null) {
  const payload = await getPayload({ config })
  const { docs } = await payload.find({
    collection: 'pages',
    where: { slug: { equals: slug } },
    depth: 2,
    populate: { 'block-experiments': { name: true } },
    limit: 1,
    pagination: false,
    user,
    overrideAccess: false,
    draft: Boolean(user),
  })
  return docs[0]
}

const publishedPage = cache((slug: string) => findPage(slug))

export async function siteMetadata(params: SiteParams) {
  const slug = await siteSlug(params)
  const original = (await publishedPage(slug))?._abVariantOf
  const canonical =
    typeof original === 'object' && original?.slug ? original.slug : slug
  const url = new URL(process.env.NEXT_PUBLIC_SERVER_URL!)
  url.pathname = '/' + canonical
  return { alternates: { canonical: url.href } }
}
export async function SitePage({
  slug,
  request,
}: {
  slug: string
  request?: {
    headers: Headers
    preview?: { experiment?: string; variant?: string }
  }
}) {
  if (slug === 'request-demo')
    return (
      <main>
        <h1>Request a demo</h1>
        <DemoRequest />
      </main>
    )
  if (slug === 'bookings')
    return (
      <main>
        <h1>Bookings</h1>
      </main>
    )
  const payload = await getPayload({ config })
  const h = request?.headers
  const preview = request?.preview
  const user = preview && h ? (await payload.auth({ headers: h })).user : null
  if (preview && !user) notFound()
  const page = user ? await findPage(slug, user) : await publishedPage(slug)
  const pageExperiment = h?.get('x-ab-page-test') === '1'
  if (!page || (page._abVariantOf && h?.get('x-ab-page-variant') !== '1' && !preview)) notFound()
  const context = { ...page }
  const renderer = (b: Row, ctx: typeof context) => {
    switch (b.blockType) {
      case 'copy':
        return <header><h2>{b.body}</h2></header>
      case 'feature':
        return <article>{b.article?.title}</article>
      case 'booking':
        return (
          <Booking page={ctx.title} label={b.label} />
        )
      default:
        throw Error('Register a renderer for ' + b.blockType)
    }
  }
  const original = page._abVariantOf
  const canonicalSlug = typeof original === 'object' && original?.slug ? original.slug : page.slug || slug
  const root = '/' + canonicalSlug.split('/')[0]
  const runID = h?.get('x-ab-page-run') || ''
  const runVariant = h?.get('x-ab-page-run-variant') || ''
  const runGoal = h?.get('x-ab-page-run-goal') || ''
  const runWindowDays = Math.min(90, Math.max(1, Number(h?.get('x-ab-page-run-window') || 7)))
  const visitor = h?.get('x-ab-visitor') || ''
  const runTicket = runID && runVariant && runGoal &&
    h?.get('x-ab-page-run-measure') === '1' && visitor
    ? signPageRunTicket({
        runID, variant: runVariant, page: String(page.id),
        tenant: page.tenant,
        goal: runGoal, visitor: pseudonym(payload.secret, visitor),
        expires: Date.now() + runWindowDays * 24 * 60 * 60_000,
      }, payload.secret)
    : null
  const audience = h && {
    device: /Mobile|Android|iPhone/i.test(h.get('user-agent') || '') ? 'mobile' : 'desktop',
    locale: 'en', campaign: h.get('x-ab-campaign'), pageExperiment,
  }
  if (!preview && h && runTicket && process.env.ENABLE_ADVANCED_STATS === '1')
    await collectAssignments(payload,h,[{kind:'page',id:runID,variant:runVariant,tenant:page.tenant}],audience)
  const content = (
    <main>
      <h1>{page.title}</h1>
      {!preview && <Consent />}
      {!preview && (
        <nav>
          <Link prefetch={false} href={root}>
            Page
          </Link>{' '}
          ·{' '}
          <Link prefetch={false} href={root + '/sub'}>
            Child page
          </Link>
          ·{' '}
          <Link prefetch={false} href="/request-demo">
            Request a demo
          </Link>
        </nav>
      )}
      {await renderLayout({
        rows: (page.layout || []) as Row[],
        context,
        render: renderer,
        page: page.id,
        visitor: h?.get('x-ab-visitor') || '',
        audience,
        assignments: h && process.env.ENABLE_ADVANCED_STATS === '1'
          ? (rows, context) => collectAssignments(payload,h,rows,context)
          : undefined,
        secret: payload.secret,
        preview,
        endpoint: '/api/block-experiments/observe',
        consentCookie: 'ab-consent=yes',
        loadMany: async (ids) => {
          const result = await payload.find({
            collection,
            where: {
              and: [
                { id: { in: ids } },
                { tenant: { equals: page.tenant } },
              ],
            },
            user,
            overrideAccess: false,
            depth: 2,
            pagination: false,
          })
          return result.docs as unknown as Experiment[]
        },
      })}
    </main>
  )
  return runTicket ? (
    <PageRunObservation ticket={runTicket} endpoint="/api/page-runs/observe"
      goal={runGoal} consentCookie="ab-consent=yes">
      {content}
    </PageRunObservation>
  ) : content
}
