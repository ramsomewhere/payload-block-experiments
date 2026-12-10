import { randomUUID } from 'node:crypto'
import type { CollectionConfig, CollectionSlug, Field, Plugin, Where } from 'payload'
import { refID } from './core.js'
import { asUser, atomic, fail } from './operations.js'
import { resolvePageAccess, type Options } from './options.js'

/** Native document authoring. Legacy field names preserve existing page IDs and data. */
export function pageExperiments(opt: Pick<Options, 'pages' | 'scopeOf' | 'canManagePage' | 'lock'>): Plugin {
  const canManagePage = resolvePageAccess(opt)
  return config => {
    const page = config.collections?.find(c => c.slug === opt.pages)
    if (!page || !page.versions || typeof page.versions !== 'object' || !page.versions.drafts)
      throw Error('Page experiments require a draft-enabled page collection')
    // The configured collection was resolved above; its slug belongs to the host's generated union.
    const slug = page.slug as CollectionSlug
    if (page.fields.some(f => 'name' in f && ['_abVariantOf', '_abPassPercentage', 'abPageVariants'].includes(f.name)))
      throw Error('Remove the previous page experimentation plugin before registering pageExperiments')
    const fields: Field[] = [
      { name: '_abVariantOf', type: 'relationship', relationTo: slug, index: true,
        admin: { readOnly: true, description: 'Original page (empty for the control)' } },
      { name: '_abPassPercentage', type: 'number', min: 0, max: 100,
        admin: { condition: data => Boolean(data?._abVariantOf), description: 'Variant traffic percentage; unused traffic remains on the original.' } },
      { name: 'abPageVariants', type: 'ui', admin: { components: {
        Field: { path: 'payload-block-experiments/admin#PageVariants', clientProps: { collection: slug } },
      } } },
    ]
    const updated: CollectionConfig = {
      ...page,
      fields: [...page.fields, ...fields],
      hooks: {
        ...page.hooks,
        beforeOperation: [
          async ({ operation, req }) => {
            if (['create', 'update', 'delete', 'restoreVersion'].includes(operation)) await opt.lock(req)
          },
          ...(page.hooks?.beforeOperation || []),
        ],
        beforeChange: [
          ...(page.hooks?.beforeChange || []),
          async ({ req, data, originalDoc, operation }) => {
            const merged = { ...originalDoc, ...data }
            if (!req.user || !(await canManagePage(req, merged))) fail('Page permission denied', 403)
            const parentID = refID(merged._abVariantOf)
            const previousParent = refID(originalDoc?._abVariantOf)
            if (operation === 'update' && originalDoc?.id && String(parentID ?? '') !== String(previousParent ?? ''))
              fail('A page cannot change its original after creation', 409)
            // Legacy controls can contain a stored weight. The native router
            // always computes the control as the unallocated remainder.
            if (!parentID) return { ...data, _abPassPercentage: null }
            const weight = merged._abPassPercentage ?? 0
            if (!Number.isFinite(weight) || weight < 0 || weight > 100) fail('Invalid traffic percentage')
            const original = await req.payload.findByID({
              ...asUser(req), collection: slug, id: parentID, draft: true,
            }) as Record<string, any>
            const parentScope = opt.scopeOf?.(original) ?? {}
            const scope = opt.scopeOf?.(merged) ?? {}
            if (String(parentID) === String(originalDoc?.id) || refID(original._abVariantOf) ||
                parentScope.tenant !== scope.tenant ||
                !(await canManagePage(req, original)))
              fail('Choose a root original within the same authorized scope', 403)
            if (merged._status === 'published') {
              const published = await req.payload.findByID({
                ...asUser(req), collection: slug, id: parentID, draft: false,
              }) as Record<string, any>
              if (published._status !== 'published') fail('Publish the original first', 409)
              const where: Where = { and: [
                { _abVariantOf: { equals: parentID } },
                { _status: { equals: 'published' } },
                ...(originalDoc?.id ? [{ id: { not_equals: originalDoc.id } }] : []),
              ] }
              // Read all sibling allocations while holding the shared editorial lock.
              const siblings = await req.payload.find({
                req, collection: slug, overrideAccess: true, depth: 0,
                draft: false, pagination: false, where,
              })
              const total = siblings.docs.reduce((sum, d) => sum + Number((d as Record<string, any>)._abPassPercentage ?? 0), weight)
              if (!Number.isFinite(total) || total > 100 + 1e-9) fail('Published variant traffic exceeds 100%', 409)
            }
            return { ...data, _abPassPercentage: weight }
          },
        ],
        beforeDelete: [
          ...(page.hooks?.beforeDelete || []),
          async ({ req, id }) => {
            for (const draft of [false, true]) {
              const children = await req.payload.find({
                req, collection: slug, overrideAccess: true, draft,
                depth: 0, limit: 1, where: { _abVariantOf: { equals: id } },
              })
              if (children.totalDocs) fail('Delete all variants before deleting their original', 409)
            }
          },
        ],
      },
    }
    return {
      ...config,
      collections: config.collections!.map(c => c === page ? updated : c),
      endpoints: [...(config.endpoints || []),
        {
          path: '/_ab/duplicate', method: 'post', handler: async req => {
            if (!req.user) fail('Sign in to continue', 401)
            const input = await req.json!()
            if (input?.collectionSlug !== slug || !input.docId ||
                (input.slugField && input.slugField !== 'slug')) fail('Unsupported collection or document')
            const variant = await atomic(req, async () => {
              await opt.lock(req)
              const original = await req.payload.findByID({
                ...asUser(req), collection: slug, id: input.docId, draft: true,
              }) as Record<string, any> & { id: string | number }
              if (refID(original._abVariantOf) || !original.slug || !(await canManagePage(req, original)))
                fail('Only an authorized original page can be duplicated', 403)
              return req.payload.duplicate({
                ...asUser(req), collection: slug, id: original.id, draft: true,
                data: { slug: original.slug + '--' + randomUUID().slice(0, 12),
                  _abVariantOf: original.id, _abPassPercentage: 0, _status: 'draft' } as any,
              })
            })
            return Response.json({ id: variant.id, slug: (variant as Record<string, any>).slug, passPercentage: 0 }, { status: 201 })
          },
        },
        {
          path: '/_ab/variants/:id', method: 'get', handler: async req => {
            if (!req.user) fail('Sign in to continue', 401)
            const doc = await req.payload.findByID({
              ...asUser(req), collection: slug, id: String(req.routeParams?.id), draft: true,
            }) as Record<string, any> & { id: string | number }
            if (!(await canManagePage(req, doc))) fail('Permission denied', 403)
            const root = refID(doc._abVariantOf) || doc.id
            const original = root === doc.id ? doc : await req.payload.findByID({
              ...asUser(req), collection: slug, id: root, draft: true,
            }) as Record<string, any> & { id: string | number }
            if (!(await canManagePage(req, original))) fail('Permission denied', 403)
            const where: Where = { _abVariantOf: { equals: root } }
            const [drafts, published] = await Promise.all([true, false].map(draft =>
              req.payload.find({ ...asUser(req), collection: slug, draft,
                pagination: false, where })))
            const live = new Map((published.docs as (Record<string, any> & { id: string | number })[]).filter(d => d._status === 'published').map(d => [String(d.id), d]))
            const variants = (drafts.docs as (Record<string, any> & { id: string | number })[]).map(d => ({
              id: d.id, title: d.title || String(d.id), slug: d.slug,
              status: d._status, weight: d._abPassPercentage ?? 0,
              liveWeight: live.get(String(d.id))?._abPassPercentage ?? 0,
            }))
            return Response.json({ original: { id: original.id, title: original.title },
              variants, controlWeight: Math.max(0, 100 - variants.reduce((n, v) => n + Number(v.liveWeight), 0)) },
              { headers: { 'Cache-Control': 'private, no-store' } })
          },
        },
      ],
    }
  }
}
