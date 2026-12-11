import type { CollectionConfig } from 'payload'
import { recordBusinessGoal, recordPageBusinessGoal } from 'payload-block-experiments/goals'
import { options } from './model'

// Resolve the tenant from trusted server-side form/page context in a real multi-tenant host.
export const demoRequests: CollectionConfig = {
  slug: 'demo-requests',
  admin: { hidden: true },
  access: {
    create: () => true,
    read: () => false,
    update: () => false,
    delete: () => false,
  },
  fields: [
    {
      name: 'topic',
      type: 'select',
      options: ['product', 'pricing'],
      required: true,
    },
  ],
  hooks: {
    afterChange: [
      async ({ req, doc, operation }) => {
        if (operation !== 'create') return
        const confirmed = {
          tenant: 'north',
          goal: 'demo-requested',
          eventID: 'demo-request-' + doc.id,
          occurredAt: doc.createdAt,
        }
        await recordBusinessGoal(req, options, confirmed)
        if (process.env.ENABLE_PAGE_EXPERIMENT_RUNS === '1')
          await recordPageBusinessGoal(req, options, confirmed)
      },
    ],
  },
}
