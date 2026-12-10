import { randomUUID } from 'node:crypto'
import { sql, type PostgresAdapter } from '@payloadcms/db-postgres'
import type { CollectionConfig, CollectionSlug, PayloadRequest, Plugin, Where } from 'payload'
import { pseudonym, refID, verifyPageRunTicket } from './core.js'
import { summarizeExperiment } from './statistics.js'
import { asUser, atomic, fail } from './operations.js'
import { resolvePageAccess, type Options } from './options.js'
import { startPageRun, transitionPageRun, type PageRun, type PageRunTransition } from './page-run.js'

export const pageRunCollection = 'page-experiment-runs' as CollectionSlug
type Document = Record<string, any> & { id: string | number }
type StoredRun = { id: string | number; runID: string; root: string; state: PageRun['state']; revision: number; snapshot: PageRun }
export const pageRunEvents = 'page-run-observations' as CollectionSlug
type StoreOptions = Pick<Options, 'pages' | 'scopeOf' | 'canManagePage' | 'lock' | 'goals' | 'consent' | 'visitor' | 'analytics' | 'analyticsIdentity'> & {
  /** Invalidate the original route after the lifecycle transaction commits. */
  onRunChange?: (run: PageRun) => Promise<void> | void
}

const privateResponse = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })
const deny = () => false
const validID = (v: unknown): v is string | number =>
  (typeof v === 'string' && v.length > 0 && v.length <= 128) ||
  (typeof v === 'number' && Number.isSafeInteger(v) && v > 0)

function pathOf(doc: Document) {
  if (typeof doc.slug !== 'string' || !doc.slug.trim()) fail('A published page needs a slug')
  const parts = doc.slug.split('/')
  if (parts.some((s: string) => !s || s === '.' || s === '..' || /[\\?#]/.test(s)))
    fail('Invalid page slug')
  return '/' + parts.map(encodeURIComponent).join('/')
}

const liveState = { state: { in: ['active', 'paused'] } }
async function liveRuns(req: PayloadRequest, where: Where) {
  return req.payload.find({ req, collection: pageRunCollection, overrideAccess: true,
    depth: 0, limit: 1, where: { and: [liveState, where] } })
}

/** Optional persistence layer. The host must explicitly connect its delivery router. */
export function pageExperimentRuns(opt: StoreOptions): Plugin {
  const canManagePage = resolvePageAccess(opt)
  if (!opt.goals.some(goal => goal.source !== 'business'))
    throw Error('Page experiment runs require at least one click goal')
  return config => {
    const pages = config.collections?.find(c => c.slug === opt.pages)
    if (!pages || !pages.fields.some(f => 'name' in f && f.name === '_abVariantOf'))
      throw Error('Register pageExperiments before pageExperimentRuns')
    if (config.collections?.some(c => c.slug === pageRunCollection))
      throw Error('Page run collection already registered')
    const slug = pages.slug as CollectionSlug
    const getPage = async (req: PayloadRequest, id: string | number) => {
      const doc = await req.payload.findByID({ ...asUser(req), collection: slug, id, draft: false }) as Document
      if (!req.user || doc._status !== 'published' || !(await canManagePage(req, doc)))
        fail('A published, authorized page is required', 403)
      return doc
    }
    const authorizeRun = async (req: PayloadRequest, stored: StoredRun) => {
      const root = await getPage(req, stored.root)
      const scope = opt.scopeOf?.(root) ?? {}
      if ((scope.tenant || '') !== (stored.snapshot.tenant || ''))
        fail('Run is outside the current page scope', 403)
      return root
    }
    const guard = async (req: PayloadRequest, id: string | number) => {
      if ((await liveRuns(req, { enrolledPages: { equals: id } })).totalDocs)
        fail('Finish the active or paused page experiment before changing an enrolled page', 409)
    }
    const collection: CollectionConfig = {
      slug: pageRunCollection,
      admin: { hidden: true },
      access: { read: deny, create: deny, update: deny, delete: deny },
      fields: [
        { name: 'runID', type: 'text', required: true, unique: true },
        { name: 'root', type: 'text', required: true, index: true },
        { name: 'state', type: 'select', options: ['active', 'paused', 'finished'], required: true, index: true },
        { name: 'revision', type: 'number', required: true },
        { name: 'enrolledPages', type: 'relationship', relationTo: slug, hasMany: true, required: true, index: true },
        { name: 'snapshot', type: 'json', required: true },
      ],
    }
    const observations: CollectionConfig = {
      slug: pageRunEvents,
      admin: { hidden: true },
      access: { read: deny, create: deny, update: deny, delete: deny },
      indexes: [
        { fields: ['runID', 'variant', 'kind'] },
        { fields: ['visitor', 'runID', 'kind'] },
        { fields: ['delivery', 'retryAt'] },
      ],
      fields: [
        { name: 'key', type: 'text', required: true, unique: true },
        { name: 'runID', type: 'text', required: true, index: true },
        { name: 'variant', type: 'text', required: true },
        { name: 'page', type: 'text', required: true },
        { name: 'visitor', type: 'text', required: true },
        { name: 'kind', type: 'select', options: ['exposure', 'conversion'], required: true },
        { name: 'goal', type: 'text', required: true },
        { name: 'tenant', type: 'text' },
        { name: 'delivery', type: 'text', admin: { hidden: true } },
        { name: 'retryAt', type: 'date' },
        { name: 'destinationIdentity', type: 'text' },
      ],
    }
    if (pages.fields.some(f => 'name' in f && f.name === 'abPageRunPanel'))
      throw Error('Page run admin panel already registered')
    const updated: CollectionConfig = {
      ...pages,
      fields: [...pages.fields, {
        name: 'abPageRunPanel', type: 'ui', admin: { components: {
          Field: { path: 'payload-block-experiments/admin#PageRunPanel', clientProps: {
            collection: slug,
            goals: opt.goals.filter(g => g.source !== 'business').map(g => ({ label: g.label, value: g.value })),
          } },
        } },
      }],
      hooks: {
        ...pages.hooks,
        beforeChange: [...(pages.hooks?.beforeChange || []), async ({ req, originalDoc, data, operation }) => {
          if (['update', 'restoreVersion'].includes(operation) && originalDoc?.id) {
            await opt.lock(req)
            await guard(req, originalDoc.id)
          }
          return data
        }],
        beforeDelete: [...(pages.hooks?.beforeDelete || []), async ({ req, id }) => {
          await opt.lock(req)
          await guard(req, id)
        }],
      },
    }
    return {
      ...config,
      collections: [...config.collections!.map(c => c === pages ? updated : c), collection, observations],
      endpoints: [...(config.endpoints || []),
        { path: '/page-runs/start', method: 'post', handler: async req => {
          if (!req.user) fail('Sign in to continue', 401)
          const body = await req.json!()
          if (!validID(body?.root) || !Array.isArray(body.variants) ||
              body.variants.length < 2 || body.variants.length > 100 ||
              !opt.goals.some(g => g.value === body.goal && g.source !== 'business') ||
              body.variants.some((v: any) => !validID(v?.pageID) || !Number.isFinite(v?.weight) || v.weight < 0 || v.weight > 100))
            fail('Invalid experiment definition. Page runs currently support click goals only; business goals need a trusted server-side adapter.')
          const result = await atomic(req, async () => {
            await opt.lock(req)
            const root = await getPage(req, body.root)
            if (refID(root._abVariantOf)) fail('Start a run from the original page')
            const scope = opt.scopeOf?.(root) ?? {}
            if ((await liveRuns(req, { root: { equals: String(root.id) } })).totalDocs)
              fail('An active or paused run already exists for this original', 409)
            const variants = []
            const enrolledPages = []
            for (const input of body.variants) {
              const doc = await getPage(req, input.pageID)
              const current = opt.scopeOf?.(doc) ?? {}
              if (current.tenant !== scope.tenant ||
                  (String(doc.id) !== String(root.id) && String(refID(doc._abVariantOf)) !== String(root.id)))
                fail('Every variant must belong to the same authorized original', 403)
              if ((await liveRuns(req, { enrolledPages: { equals: doc.id } })).totalDocs)
                fail('A page is already enrolled in another live run', 409)
              enrolledPages.push(doc.id)
              variants.push({ id: String(doc.id), pageID: String(doc.id), path: pathOf(doc), weight: input.weight })
            }
            let snapshot: PageRun
            try {
              snapshot = startPageRun({ id: randomUUID(), tenant: scope.tenant || undefined, goal: body.goal, windowDays: body.windowDays,
                control: String(root.id), variants }, Date.now())
            } catch (e) { fail((e as Error).message) }
            await req.payload.create({ req, collection: pageRunCollection, overrideAccess: true,
              data: { runID: snapshot.id, root: String(root.id), state: snapshot.state,
                revision: 1, enrolledPages, snapshot } as any })
            return { run: snapshot, revision: 1 }
          })
          await opt.onRunChange?.(result.run)
          return privateResponse(result, 201)
        }},
        { path: '/page-runs/by-page/:id', method: 'get', handler: async req => {
          if (!req.user) fail('Sign in to continue', 401)
          const current = await req.payload.findByID({
            ...asUser(req), collection: slug, id: String(req.routeParams?.id), draft: true,
          }) as Document
          if (!(await canManagePage(req, current))) fail('Permission denied', 403)
          const rootID = refID(current._abVariantOf) || current.id
          const root = rootID === current.id ? current : await req.payload.findByID({
            ...asUser(req), collection: slug, id: rootID, draft: true,
          }) as Document
          if (!(await canManagePage(req, root))) fail('Permission denied', 403)
          const found = await req.payload.find({
            req, collection: pageRunCollection, overrideAccess: true, depth: 0,
            limit: 1, sort: ['-createdAt', '-id'], where: { root: { equals: String(root.id) } },
          })
          const stored = found.docs[0] as unknown as StoredRun | undefined
          if (stored) await authorizeRun(req, stored)
          const publishedRoot = await req.payload.find({
            req, collection: slug, overrideAccess: false, user: req.user,
            draft: false, depth: 0, limit: 1,
            where: { and: [{ id: { equals: root.id } }, { _status: { equals: 'published' } }] },
          })
          return privateResponse({
            isOriginal: !refID(current._abVariantOf),
            published: publishedRoot.docs.length > 0,
            root: { id: root.id, title: root.title },
            run: stored?.snapshot ?? null,
            revision: stored?.revision ?? null,
          })
        }},
        { path: '/page-runs/:id', method: 'get', handler: async req => {
          if (!req.user) fail('Sign in to continue', 401)
          const result = await req.payload.find({ req, collection: pageRunCollection,
            overrideAccess: true, depth: 0, limit: 1, where: { runID: { equals: String(req.routeParams?.id) } } })
          const stored = result.docs[0] as unknown as StoredRun | undefined
          if (!stored) fail('Run not found', 404)
          await authorizeRun(req, stored)
          return privateResponse({ run: stored.snapshot, revision: stored.revision })
        }},
        { path: '/page-runs/observe', method: 'post', handler: async req => {
          const rawVisitor = opt.visitor(req)
          if (!rawVisitor || !opt.consent(req)) return new Response(null, { status: 204 })
          const input = await req.json!()
          if (!['exposure', 'conversion'].includes(input?.kind)) fail('Invalid page-run event')
          const ticket = verifyPageRunTicket(input.ticket, rawVisitor, req.payload.secret)
          if (!ticket) fail('Invalid page-run ticket')
          const visitor = ticket.visitor
          const lockKey = pseudonym(req.payload.secret, JSON.stringify([ticket.runID, visitor]))
          const event = await atomic(req, async () => {
            await opt.lock(req, lockKey)
            const found = await req.payload.find({
              req, collection: pageRunCollection, overrideAccess: true, depth: 0,
              limit: 1, where: { runID: { equals: ticket.runID } },
            })
            const stored = found.docs[0] as unknown as StoredRun | undefined
            if (!stored || stored.state !== 'active' || stored.snapshot.state !== 'active') return null
            const run = stored.snapshot
            const variant = run.variants.find(v => v.id === ticket.variant)
            if (!variant || String(variant.pageID) !== ticket.page ||
                (run.tenant || '') !== (ticket.tenant || '') ||
                run.goal !== ticket.goal) fail('Page-run ticket does not match the active run')
            const key = lockKey + '.' + input.kind
            const existing = await req.payload.find({
              req, collection: pageRunEvents, overrideAccess: true, depth: 0,
              limit: 1, where: { key: { equals: key } },
            })
            if (existing.docs.length) return null
            if (input.kind === 'conversion') {
              const exposure = await req.payload.find({
                req, collection: pageRunEvents, overrideAccess: true, depth: 0,
                limit: 1, where: { key: { equals: lockKey + '.exposure' } },
              })
              const createdAt = (exposure.docs[0] as Record<string, any> | undefined)?.createdAt
              if (!createdAt || Date.now() - Date.parse(createdAt) >
                  Number(run.windowDays ?? 7) * 86400000) return null
            }
            const timestamp = new Date().toISOString()
            const anonymousId = opt.analytics ? opt.analyticsIdentity?.(req) : undefined
            await req.payload.create({
              req, collection: pageRunEvents, overrideAccess: true,
              data: {
                key, runID: ticket.runID, variant: ticket.variant, page: ticket.page,
                visitor, kind: input.kind, goal: ticket.goal,
                tenant: ticket.tenant,
                delivery: opt.analytics ? 'pending' : null,
                retryAt: opt.analytics ? timestamp : null,
                destinationIdentity: anonymousId,
              } as any,
            })
            return {
              eventID: key, kind: input.kind, experiment: ticket.runID,
              variant: ticket.variant, page: ticket.page, occurrence: 'page-run',
              tenant: ticket.tenant, goal: ticket.goal,
              visitor, anonymousId, timestamp,
            }
          })
          if (event && opt.analytics && opt.analytics.delivery !== 'queued' && !(await req.transactionID)) {
            try {
              await opt.analytics.record(event)
              await req.payload.update({
                req, collection: pageRunEvents, overrideAccess: true,
                where: { key: { equals: event.eventID } },
                data: { delivery: 'sent', retryAt: null } as any,
              })
            } catch {
              req.payload.logger.warn({ msg: 'Page-run analytics delivery pending retry', eventID: event.eventID })
            }
          }
          return new Response(null, { status: 204 })
        }},
        { path: '/page-runs/:id/results', method: 'get', handler: async req => {
          if (!req.user) fail('Sign in to continue', 401)
          const found = await req.payload.find({
            req, collection: pageRunCollection, overrideAccess: true, depth: 0,
            limit: 1, where: { runID: { equals: String(req.routeParams?.id) } },
          })
          const stored = found.docs[0] as unknown as StoredRun | undefined
          if (!stored) fail('Run not found', 404)
          await authorizeRun(req, stored)
          const adapter = req.payload.db as unknown as PostgresAdapter
          const ledger = (adapter.tables as any).page_run_observations
          if (!ledger) throw Error('Missing page-run observations table')
          const result = await adapter.drizzle.execute(sql`
            select variant,
              count(*) filter (where kind='exposure')::int as exposures,
              count(*) filter (where kind='conversion')::int as conversions,
              count(distinct visitor) filter (where kind='exposure')::int as visitors,
              count(distinct visitor) filter (where kind='conversion')::int as "convertedVisitors"
            from ${ledger}
            where run_i_d=${stored.runID}
            group by variant
          `)
          const byVariant = new Map(result.rows.map((row: any) => [String(row.variant), row]))
          const counts = stored.snapshot.variants.map(v => {
            const row = byVariant.get(v.id) as any
            return {
              id: v.id, label: v.id === stored.snapshot.control ? 'Control' : 'Variant',
              weight: v.weight, exposures: Number(row?.exposures ?? 0),
              conversions: Number(row?.conversions ?? 0),
              visitors: Number(row?.visitors ?? 0),
              convertedVisitors: Number(row?.convertedVisitors ?? 0),
            }
          })
          return privateResponse({
            run: stored.snapshot, revision: stored.revision, counts,
            statistics: summarizeExperiment(counts),
          })
        }},
        { path: '/page-runs/:id/transition', method: 'post', handler: async req => {
          if (!req.user) fail('Sign in to continue', 401)
          const body = await req.json!()
          if (!Number.isSafeInteger(body?.revision) || !['pause', 'resume', 'finish'].includes(body?.type))
            fail('Invalid transition')
          const result = await atomic(req, async () => {
            await opt.lock(req)
            const found = await req.payload.find({ req, collection: pageRunCollection,
              overrideAccess: true, depth: 0, limit: 1, where: { runID: { equals: String(req.routeParams?.id) } } })
            const stored = found.docs[0] as unknown as StoredRun | undefined
            if (!stored) fail('Run not found', 404)
            await authorizeRun(req, stored)
            if (stored.revision !== body.revision) fail('Run changed; refresh before retrying', 409)
            const action: PageRunTransition = body.type === 'finish'
              ? { type: 'finish', winner: body.winner }
              : { type: body.type }
            let snapshot: PageRun
            try {
              snapshot = transitionPageRun(stored.snapshot, action, Math.max(Date.now(), stored.snapshot.updatedAt))
            } catch (e) { fail((e as Error).message, 409) }
            const revision = stored.revision + 1
            await req.payload.update({ req, collection: pageRunCollection, overrideAccess: true,
              id: stored.id, data: { state: snapshot.state, revision, snapshot } as any })
            return { run: snapshot, revision }
          })
          await opt.onRunChange?.(result.run)
          return privateResponse(result)
        }},
      ],
    }
  }
}
