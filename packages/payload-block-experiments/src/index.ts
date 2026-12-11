import { randomBytes } from 'node:crypto'
import type {
  Block,
  CollectionBeforeOperationHook,
  CollectionConfig,
  Field,
  Plugin,
  Where,
} from 'payload'
import {
  collection,
  containsPlacement,
  events,
  placement,
  refID,
  validateExperiment,
  type Experiment,
} from './core.js'
import {
  asUser,
  atomic,
  changePlacement,
  fail,
  observe,
  report,
  usages,
} from './operations.js'
import { copyRow } from './copy.js'
import { withAdvancedStatistics } from './advanced-report.js'
import { withExperimentScheduling, afterScheduleCommit } from './scheduling.js'
export { runExperimentSchedules } from './scheduling.js'
import { withExperimentsDashboard } from './dashboard.js'
import {
  discoverLayout,
  layoutPatch,
  mapLayouts,
  mergeLayoutPage,
  readLayout,
} from './layout.js'
import { resolveOptions, type Options } from './options.js'
export { discoverLayout, readLayout } from './layout.js'
export type { AnalyticsAdapter, AnalyticsEvent, ConversionGoal, Options, Scope } from './options.js'

const deny = () => false
const textField = (name: string): Field => ({
  name,
  type: 'text',
  required: true,
})
const optionalTextField = (name: string): Field => ({
  name,
  type: 'text',
  required: false,
  admin: {
    description: 'Optional tenant scope. Leave empty for an explicitly global experiment; host access and placement rules still apply.',
  },
})
type DiscoveryKeys = 'pages' | 'layout' | 'blocks'
export type BlockExperimentsOptions = Omit<Options, DiscoveryKeys> & Partial<Pick<Options, DiscoveryKeys>>

export const blockExperiments =
  (options: BlockExperimentsOptions): Plugin =>
  (config) => {
    if (config.collections?.some(c => c.slug === collection || c.slug === events))
      throw Error('Block experiments collections already registered')
    const opt = resolveOptions({ ...options, ...discoverLayout(config, options) })
    const page = config.collections?.find((c) => c.slug === opt.pages)
    if (
      !page ||
      !page.versions ||
      typeof page.versions !== 'object' ||
      !page.versions.drafts
    )
      throw Error('Enable drafts on the page collection')
    if (!Array.isArray(opt.goals) || !opt.goals.length)
      throw Error('Register at least one conversion goal in options.goals')
    const goalKeys = new Set<string>()
    for (const goal of opt.goals) {
      if (!goal || typeof goal.value !== 'string' || !goal.value.trim() ||
          typeof goal.label !== 'string' || !goal.label.trim() ||
          goalKeys.has(goal.value) ||
          (goal.source !== undefined && !['click', 'business'].includes(goal.source)))
        throw Error('Conversion goals need unique non-empty values and labels, and a valid click or business source')
      goalKeys.add(goal.value)
    }
    const types = new Set(opt.blocks.map((b) => b.slug))
    const action: Field = {
      type: 'ui',
      name: 'abRowAction',
      admin: {
        components: {
          Field: {
            path:
              opt.components?.row ??
              'payload-block-experiments/admin#RowAction',
            clientProps: { layout: opt.layout },
          },
        },
      },
    }
    const reference: Block = {
      slug: placement,
      labels: { singular: 'A/B Experiment', plural: 'A/B Experiments' },
      fields: [
        {
          type: 'relationship',
          name: 'experiment',
          relationTo: collection,
          required: true,
          filterOptions: ({
            data,
            req,
          }): Where | boolean | Promise<Where | boolean> => {
            if (opt.selectionFilter) return opt.selectionFilter(req, data)
            if (!opt.scopeOf) return true
            const { tenant } = opt.scopeOf(data)
            return tenant
              ? { or: [{ tenant: { equals: tenant } }, { tenant: { exists: false } }] }
              : { tenant: { exists: false } }
          },
        },
        { name: 'origin', type: 'text', admin: { hidden: true } },
        {
          name: 'fallback',
          type: 'blocks',
          blocks: opt.blocks,
          maxRows: 1,
          admin: { hidden: true },
        },
        action,
      ],
    }
    const lock: CollectionBeforeOperationHook = async ({ operation, req }) => {
      if (['create', 'update', 'delete', 'restoreVersion'].includes(operation))
        await opt.lock(req)
    }
    const experiment: CollectionConfig = {
      slug: collection,
      labels: {
        singular: 'Block experiment',
        plural: 'Block experiments',
      },
      admin: {
        useAsTitle: 'displayTitle',
        listSearchableFields: ['name'],
        defaultColumns: ['name', 'state', ...(opt.scopeOf ? ['tenant'] : [])],
        group: 'Experiments',
        enableListViewSelectAPI: false,
      },
      defaultPopulate: { name: true, state: true, displayTitle: true },
      access: {
        read: opt.readAccess,
        create: ({ req }) => Boolean(req.user),
        update: opt.manageAccess,
        delete: opt.manageAccess,
      },
      fields: [
        { name: 'displayTitle', type: 'text', admin: { hidden: true } },
        textField('name'),
        {
          name: 'results',
          type: 'ui',
          admin: {
            components: {
              Field: opt.components?.panel ?? {
                path: 'payload-block-experiments/admin#Panel',
                clientProps: {
                  advancedStatistics: Boolean(opt.advancedStatistics),
                  scheduling: Boolean(opt.scheduling),
                },
              },
            },
          },
        },
        ...(opt.scopeOf ? [optionalTextField('tenant')] : []),
        {
          name: 'state',
          type: 'select',
          options: ['draft', 'active', 'paused', 'finished'],
          defaultValue: 'draft',
          required: true,
          admin: { readOnly: true },
        },
        {
          name: 'goal',
          type: 'text',
          required: true,
          defaultValue: opt.goals[0].value,
          admin: {
            components: {
              Field: {
                path: 'payload-block-experiments/admin#GoalField',
                clientProps: { goals: opt.goals },
              },
            },
            description: 'Register click or business goals in the plugin options. Click goals are measured from data-ab-goal; business goals must be confirmed by your server.',
          },
        },
        { name: 'servedVariant', type: 'text', admin: { hidden: true } },
        {
          name: 'releases',
          type: 'json',
          admin: { hidden: true },
          access: { read: ({ req }) => Boolean(req.user) },
        },
        {
          name: 'variants',
          type: 'array',
          required: true,
          minRows: 1,
          fields: [
            textField('label'),
            {
              name: 'weight',
              type: 'number',
              min: 0,
              max: 100,
              required: true,
            },
            {
              name: 'content',
              type: 'blocks',
              required: true,
              minRows: 1,
              maxRows: 1,
              blocks: opt.blocks,
            },
          ],
        },
        {
          type: 'collapsible',
          label: 'Audience and attribution',
          admin: { initCollapsed: true },
          fields: [
            {
              name: 'windowDays',
              label: 'Attribution window (days)',
              type: 'number',
              min: 1,
              max: 90,
              defaultValue: 7,
            },
            {
              name: 'audience',
              type: 'group',
              fields: [
                {
                  name: 'participation',
                  label: 'Eligible traffic (%)',
                  type: 'number',
                  min: 0,
                  max: 100,
                  defaultValue: 100,
                },
                {
                  name: 'device',
                  type: 'select',
                  options: ['any', 'mobile', 'desktop'],
                  defaultValue: 'any',
                },
                {
                  name: 'locale',
                  label: 'Locale (exact match)',
                  type: 'text',
                  maxLength: 40,
                },
                {
                  name: 'campaign',
                  label: 'Campaign (exact match)',
                  type: 'text',
                  maxLength: 128,
                },
                {
                  name: 'avoidPageTest',
                  label: 'Exclude traffic in page experiments',
                  type: 'checkbox',
                  defaultValue: false,
                },
                {
                  name: 'exclusionGroup',
                  label: 'Mutual exclusion group',
                  type: 'text',
                  index: true,
                },
                {
                  name: 'groupHalf',
                  label: 'Share of the exclusion group',
                  type: 'select',
                  options: ['first', 'second'],
                  defaultValue: 'first',
                },
              ],
            },
          ],
        },
        { name: 'startedAt', type: 'date', admin: { readOnly: true } },
        { name: 'endedAt', type: 'date', admin: { readOnly: true } },
        { name: 'winner', type: 'text', admin: { readOnly: true } },
      ],
      hooks: {
        beforeOperation: [
          lock,
          async ({ operation, args, req }) => {
            if (
              operation === 'create' &&
              'duplicateFromID' in args &&
              args.duplicateFromID != null
            ) {
              const source = (await req.payload.findByID({
                ...asUser(req),
                collection,
                id: args.duplicateFromID,
              })) as unknown as Experiment
              if (!(await opt.canManage(req, source)))
                fail(
                  'You do not have permission to duplicate this experiment',
                  403,
                )
              await usages(req, opt, source.id, true, true)
              Object.assign(args.data, {
                tenant: source.tenant,
                state: 'draft',
                winner: null,
                servedVariant: null,
                releases: [],
                startedAt: null,
                endedAt: null,
              })
            }
          },
        ],
        beforeChange: [
          async ({ req, data, originalDoc, operation }) => {
            const prev =
              operation === 'update' ? (originalDoc as Experiment) : undefined
            const doc = { ...prev, ...data } as Experiment
            if (!req.user || !(await opt.canManage(req, doc)))
              fail('You do not have access to this scope', 403)
            if (prev) await usages(req, opt, prev.id, true, true, doc)
            if (prev && doc.state !== prev.state && !req.context.abTransition)
              fail('Use the experiment controls to change its state', 409)
            if (!opt.goals.some((g) => g.value === doc.goal))
              fail('Unknown conversion goal')
            if (doc.variants)
              for (const v of doc.variants)
                v.id ||= randomBytes(12).toString('hex')
            const rollback = req.context.abTransition === 'rollback'
            // Derive the live release and its audit trail exclusively on the server.
            data.servedVariant = prev?.servedVariant || prev?.winner || null
            data.releases = prev?.releases || []
            if (doc.state === 'finished' && prev?.state !== 'finished')
              data.servedVariant = doc.winner
            if (rollback) {
              const { variant, reason } = req.context.abRelease as {
                variant: string
                reason: string
              }
              if (
                prev?.state !== 'finished' ||
                !doc.variants.some((v) => v.id === variant)
              )
                fail('Choose a variant of this finished experiment', 409)
              data.releases = [
                ...data.releases,
                {
                  previous: data.servedVariant,
                  variant,
                  reason,
                  at: new Date().toISOString(),
                  actor: String(req.user.id),
                },
              ]
              data.servedVariant = variant
            }
            if (doc.state === 'active' && doc.audience?.exclusionGroup) {
              const peers = await req.payload.count({
                req,
                collection,
                overrideAccess: true,
                where: {
                  and: [
                    doc.tenant
                      ? { tenant: { equals: doc.tenant } }
                      : { tenant: { exists: false } },
                    {
                      'audience.exclusionGroup': {
                        equals: doc.audience.exclusionGroup,
                      },
                    },
                    {
                      'audience.groupHalf': {
                        equals: doc.audience.groupHalf || 'first',
                      },
                    },
                    { state: { in: ['active', 'paused'] } },
                    ...(prev ? [{ id: { not_equals: prev.id } }] : []),
                  ],
                },
              })
              if (peers.totalDocs)
                fail(
                  'Another experiment already reserves this half of the exclusion group',
                  409,
                )
            }
            try {
              validateExperiment(
                doc,
                prev,
                types,
                req.context.abTransition === 'finished',
                rollback,
              )
            } catch (e) {
              fail((e as Error).message)
            }
            data.startedAt =
              prev?.startedAt ||
              (doc.state === 'active' ? new Date().toISOString() : null)
            data.endedAt =
              doc.state === 'finished'
                ? prev?.endedAt || new Date().toISOString()
                : null
            data.displayTitle = doc.name + ' · ' + doc.state
            data.variants = doc.variants
            return data
          },
        ],
        beforeDelete: [
          async ({ id, req }) => {
            const e = await req.payload.findByID({
              ...asUser(req),
              collection,
              id,
            })
            if (
              e.state !== 'draft' ||
              (await usages(req, opt, id, true)).length
            )
              fail('Only a draft with no placements can be deleted', 409)
          },
        ],
        afterChange: [
          async ({ doc, req }) => {
            if (!req.context.abTransition)
              await opt.invalidate?.(doc as Experiment)
          },
        ],
      },
      endpoints: [
        {
          path: '/placement',
          method: 'post',
          handler: async (req) =>
            Response.json(await changePlacement(req, opt, await req.json!())),
        },
        {
          path: '/observe',
          method: 'post',
          handler: async (req) => observe(req, opt, await req.json!()),
        },
        {
          path: '/:id/results',
          method: 'get',
          handler: async (req) =>
            Response.json(await report(req, opt, String(req.routeParams?.id)), {
              headers: { 'Cache-Control': 'private, no-store' },
            }),
        },
        {
          path: '/:id/transition',
          method: 'post',
          handler: async (req) => {
            if (!req.user) fail('Sign in to continue', 401)
            const input = await req.json!()
            const result = await atomic(req, async () => {
              await opt.lock(req)
              const id = String(req.routeParams?.id)
              const exp = (await req.payload.findByID({
                ...asUser(req),
                collection,
                id,
              })) as unknown as Experiment
              if (!(await opt.canManage(req, exp)))
                fail('Permission denied', 403)
              if (
                exp.state === 'finished' &&
                input.state === 'finished' &&
                input.winner === exp.winner
              )
                return exp
              if (
                input.state === 'rollback' &&
                exp.state === 'finished' &&
                input.winner === (exp.servedVariant || exp.winner)
              )
                return exp
              if (exp.updatedAt !== input.version)
                fail('The experiment has changed. Refresh the results.', 409)
              const ids = (await usages(req, opt, id, true, true))
                .map((p) => String(p.id))
                .sort()
              if (JSON.stringify(ids) !== JSON.stringify(input.pages))
                fail(
                  'The affected pages have changed. Review the placements.',
                  409,
                )
              if (
                !['active', 'paused', 'finished', 'rollback'].includes(
                  input.state,
                )
              )
                fail('Invalid experiment state')
              const rollback = input.state === 'rollback'
              if (rollback) {
                if (
                  typeof input.reason !== 'string' ||
                  !input.reason.trim() ||
                  input.reason.length > 500
                )
                  fail('Enter a reason (up to 500 characters)')
                req.context.abRelease = {
                  variant: input.winner,
                  reason: input.reason.trim(),
                }
              }
              req.context.abTransition = input.state
              const result = await req.payload.update({
                ...asUser(req),
                collection,
                id,
                overrideLock: false,
                data: {
                  state: rollback ? 'finished' : input.state,
                  winner: rollback
                    ? exp.winner
                    : input.state === 'finished'
                      ? input.winner
                      : null,
                },
              })
              return result as unknown as Experiment
            })
            await afterScheduleCommit(req, () => opt.invalidate?.(result))
            return Response.json({ id: result.id, state: result.state })
          },
        },
      ],
    }
    const ledger: CollectionConfig = {
      slug: events,
      indexes: [
        { fields: ['visitor', 'tenant', 'goal', 'kind', 'createdAt'] },
        { fields: ['delivery', 'retryAt'] },
      ],
      admin: { hidden: true },
      access: { read: deny, create: deny, update: deny, delete: deny },
      fields: [
        { type: 'text', name: 'key', required: true, unique: true },
        {
          type: 'relationship',
          name: 'experiment',
          relationTo: collection,
          required: true,
          index: true,
        },
        { name: 'delivery', type: 'text', admin: { hidden: true } },
        { name: 'retryAt', type: 'date' },
        { name: 'destinationIdentity', type: 'text' },
        { name: 'sourceEventID', type: 'text', index: true },
        ...['kind', 'variant', 'page', 'occurrence', 'goal', 'visitor'].map(textField),
        optionalTextField('tenant'),
      ],
    }
    // Decorate only page rows. Variants and fallbacks use the original block schemas.
    const updatedPage: CollectionConfig = {
      ...page,
      fields: [
        ...mapLayouts(page.fields, (field, path) => path !== opt.layout ? field : {
          ...field,
          blockReferences: undefined,
          blocks: [
            ...opt.blocks.map((b) => ({ ...b, fields: [...b.fields, action] })),
            reference,
          ],
        }),
        {
          name: 'abUses',
          type: 'relationship',
          relationTo: collection,
          hasMany: true,
          index: true,
          admin: { hidden: true },
        },
      ],
      hooks: {
        ...page.hooks,
        beforeOperation: [lock, ...(page.hooks?.beforeOperation || [])],
        beforeChange: [
          ...(page.hooks?.beforeChange || []),
          async ({ req, data, originalDoc }) => {
            const merged = mergeLayoutPage(originalDoc, data, opt.layout)
            const rows = readLayout(merged, opt.layout).map(row => ({ ...row }))
            let addedFallback = false
            const ids = new Set<string | number>()
            const rowIDs = new Set<string>()
            for (const row of rows) {
              if (row.id && rowIDs.has(row.id)) fail('Duplicate placement ID')
              if (row.id) rowIDs.add(row.id)
              if (row.blockType !== placement) continue
              const id = refID(row.experiment)
              if (!id) fail('Select an experiment')
              const exp = (await req.payload.findByID({
                ...asUser(req),
                collection,
                id,
              })) as unknown as Experiment
              if (!(await opt.canPlace(req, merged, exp)))
                fail('The experiment is outside this page’s scope', 403)
              if (!row.fallback?.length) {
                if (exp.state === 'draft')
                  fail('Activate the experiment before reusing it')
                const baseline = exp.variants[0].content[0]
                addedFallback = true
                row.fallback = [
                  opt.copyBlock
                    ? await opt.copyBlock(baseline, req)
                    : await copyRow(
                        baseline,
                        [...opt.blocks, ...(req.payload.config?.blocks ?? [])],
                        undefined,
                        false,
                      ),
                ]
              }
              if (containsPlacement(row.fallback))
                fail('Recursive experiment reference')
              ids.add(id)
            }
            return {
              ...data,
              ...(addedFallback ? layoutPatch(data, opt.layout, rows) : {}),
              abUses: [...ids],
            }
          },
        ],
      },
    }
    const registered = withExperimentsDashboard({
      ...config,
      collections: [
        ...config.collections!.map((c) => (c === page ? updatedPage : c)),
        experiment,
        ledger,
      ],
    }, opt)
    return withExperimentScheduling(withAdvancedStatistics(registered,opt),opt)
  }

export { pageExperiments } from './page-experiments.js'

export { pageExperimentRuns, pageRunCollection, pageRunEvents } from './page-run-store.js'
