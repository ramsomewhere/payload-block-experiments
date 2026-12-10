import type { CollectionConfig } from 'payload'
import { recordBusinessGoal } from 'payload-block-experiments/goals'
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
        if (operation === 'create')
          await recordBusinessGoal(req, options, {
            tenant: 'north',
            goal: 'demo-requested',
            eventID: 'demo-request-' + doc.id,
            occurredAt: doc.createdAt,
          })
      },
    ],
  },
}
