import type {
  Access,
  Block,
  CollectionConfig,
  PayloadRequest,
  Where,
} from 'payload'
import { APIError } from 'payload'
import { postgresExperimentLock } from 'payload-block-experiments/adapters/postgres'
import type { Options } from 'payload-block-experiments'
import { refID } from 'payload-block-experiments/core'
import { segmentHTTP } from 'payload-block-experiments/analytics'
import { articleChanged, experimentChanged, pageChanged } from './site-changes'
export const blocks: Block[] = [
  // Keep the storage slugs used by the original demo and its migrations.
  {
    slug: 'copy',
    labels: { singular: 'Hero', plural: 'Heroes' },
    fields: [{ name: 'body', label: 'Headline', type: 'text', required: true }],
  },
  {
    slug: 'feature',
    fields: [
      {
        name: 'article',
        type: 'relationship',
        relationTo: 'articles',
        required: true,
      },
    ],
  },
  {
    slug: 'booking',
    labels: { singular: 'CTA', plural: 'CTAs' },
    fields: [{ name: 'label', type: 'text', required: true }],
  },
]
const select = (name: string, options: string[]) => ({
  name,
  type: 'select' as const,
  options,
  required: true,
  defaultValue: options[0],
})
const userFields = [
  select('role', ['editor', 'tenant-admin', 'admin']),
  { name: 'tenant', type: 'text' as const, required: true },
]
function user(req: PayloadRequest) {
  return req.user as { role: string; tenant: string } | null
}
export function inScope(req: PayloadRequest, doc: Record<string, any>) {
  const u = user(req)
  return Boolean(
    u &&
    (u.role === 'admin' ||
      u.tenant === doc.tenant),
  )
}
function scopeWhere(req: PayloadRequest): boolean | Where {
  const u = user(req)
  if (!u) return false
  if (u.role === 'admin') return true
  return { tenant: { equals: u.tenant } }
}
const manage: Access = ({ req }) => scopeWhere(req)
export const users: CollectionConfig = {
  slug: 'users',
  auth: true,
  admin: { useAsTitle: 'email' },
  access: {
    create: ({ req }) => user(req)?.role === 'admin',
    update: ({ req }) => user(req)?.role === 'admin',
    delete: ({ req }) => user(req)?.role === 'admin',
    read: ({ req }) =>
      user(req)?.role === 'admin' ||
      (req.user ? { id: { equals: req.user.id } } : false),
  },
  fields: userFields,
}
export const articles: CollectionConfig = {
  slug: 'articles',
  admin: { useAsTitle: 'title' },
  access: {
    read: () => true,
    create: ({ req }) => user(req)?.role === 'admin',
    update: ({ req }) => user(req)?.role === 'admin',
    delete: ({ req }) => user(req)?.role === 'admin',
  },
  hooks: { afterChange: [articleChanged], afterDelete: [articleChanged] },
  fields: [{ name: 'title', type: 'text', required: true }],
}
async function invalidatePageAndOriginal(req: PayloadRequest, doc: Record<string, any>, previous?: Record<string, any>) {
  pageChanged(doc.slug, previous?.slug)
  const parent = refID(doc._abVariantOf) || refID(previous?._abVariantOf)
  if (parent) {
    const result = await req.payload.find({
      req, collection: 'pages', overrideAccess: true, draft: false, depth: 0,
      limit: 1, where: { id: { equals: parent } },
    })
    if (result.docs[0]?.slug) pageChanged(result.docs[0].slug)
  }
}
export const pages: CollectionConfig = {
  slug: 'pages',
  admin: { useAsTitle: 'title' },
  versions: { drafts: true },
  access: {
    read: ({ req }) =>
      req.user ? scopeWhere(req) : { _status: { equals: 'published' } },
    create: ({ req }) => !!req.user,
    update: manage,
    delete: manage,
    readVersions: manage,
  },
  hooks: {
    afterChange: [({ req, doc, previousDoc }) => invalidatePageAndOriginal(req, doc, previousDoc)],
    afterDelete: [({ req, doc }) => invalidatePageAndOriginal(req, doc)],
    beforeChange: [
      ({ req, data, originalDoc }) => {
        if (!inScope(req, { ...originalDoc, ...data }))
          throw new APIError('Page is outside your scope', 403)
        if (
          !req.user ||
          (originalDoc?.id &&
            (data.tenant && data.tenant !== originalDoc.tenant))
        )
          throw new APIError('The page scope cannot change', 403)
        return data
      },
    ],
  },
  fields: [
    { name: 'title', type: 'text', required: true },
    { name: 'slug', type: 'text', required: true, unique: true },
    { name: 'tenant', type: 'text', required: true },
    { name: 'layout', type: 'blocks', blocks },
  ],
}
export const options: Options = {
  pages: 'pages',
  layout: 'layout',
  blocks,
  invalidate: experimentChanged,
  scheduling: process.env.ENABLE_EXPERIMENT_SCHEDULING === '1',
  advancedStatistics: process.env.ENABLE_ADVANCED_STATS === '1',
  statisticsCampaigns: ['summer', 'winter'],
  goals: [
    { value: 'booking-click', label: 'Booking link click', source: 'click', description: 'Counts a consenting visitor who clicks the booking link after seeing the experiment.' },
    {
      value: 'demo-requested',
      label: 'Demo request submitted',
      source: 'business',
      description: 'Counts only after the demo request is successfully saved by the server.',
    },
  ],
  analytics: process.env.SEGMENT_WRITE_KEY
    ? segmentHTTP(
        process.env.SEGMENT_WRITE_KEY,
        process.env.SEGMENT_REGION === 'eu' ? 'eu' : 'us',
      )
    : undefined,
  analyticsIdentity: (req) =>
    req.headers
      .get('cookie')
      ?.match(/(?:^|; )ajs_anonymous_id=([a-zA-Z0-9_-]{1,128})(?:;|$)/)?.[1],
  pageTestPages: async (req, docs) => {
    if (!docs.length) return new Set()
    const ids = docs.map((d) => d.id)
    const variants = await req.payload.find({
      req,
      collection: 'pages',
      depth: 0,
      overrideAccess: false,
      select: { _abVariantOf: true },
      pagination: false,
      where: {
        and: [
          { _abVariantOf: { in: ids } },
          { _status: { equals: 'published' } },
          { _abPassPercentage: { greater_than: 0 } },
        ],
      },
    })
    return new Set([
      ...docs.filter((d) => d._abVariantOf).map((d) => String(d.id)),
      ...variants.docs.map((d) => String(d._abVariantOf)),
    ])
  },
  previewURL: (p, id) =>
    '/' + encodeURI(p.slug) + '?preview=1&experiment=' + encodeURIComponent(id),
  scopeOf: (p) => ({ tenant: p.tenant }),
  manageAccess: manage,
  readAccess: ({ req }) =>
    req.user
      ? scopeWhere(req)
      : { state: { in: ['active', 'paused', 'finished'] } },
  canManage: inScope,
  canManagePage: inScope,
  canPlace: (req, p, e) =>
    inScope(req, p) &&
    p.tenant === e.tenant,
  lock: postgresExperimentLock,
  consent: (req) =>
    req.headers.get('cookie')?.split('; ').includes('ab-consent=yes') || false,
  visitor: (req) =>
    req.headers
      .get('cookie')
      ?.match(/(?:^|; )ab-visitor=([a-f0-9-]{36})(?:;|$)/)?.[1],
}
