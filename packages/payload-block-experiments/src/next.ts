import type { CollectionSlug, Payload, TypedLocale } from 'payload'
import type { ReactNode } from 'react'
import {
  collection,
  type AudienceContext,
  type Experiment,
  type ID,
  type Row,
} from './core.js'
import { discoverLayout, readLayout } from './layout.js'
import { collectAssignments } from './advanced-report.js'
export { collectAssignments } from './advanced-report.js'
import { renderLayout } from './render.js'

export type PayloadBlockRenderOptions = {
  payload: Payload
  headers: Headers
  page: ID
  blocks: readonly unknown[]
  render: (block: Row, index: number) => ReactNode
  pages?: string
  layout?: string
  locale?: TypedLocale
  draft?: boolean
  consentCookie?: string
  audience?: AudienceContext
}

/** Server-only helper for Next.js App Router. Leave authorization to Payload. */
export async function renderPayloadBlocks(options: PayloadBlockRenderOptions) {
  const { payload, headers, page, render, draft, locale } = options
  const experiment = headers.get('x-ab-preview-experiment')
  const variant = headers.get('x-ab-preview-variant')
  const preview =
    experiment && variant ? { experiment, variant } : draft ? {} : undefined
  const user = preview ? (await payload.auth({ headers })).user : null
  if (preview && !user)
    throw Error('Sign in to Payload to preview experiments.')
  const access = {
    user,
    overrideAccess: false,
    depth: 2,
    ...(locale ? { locale } : {}),
  } as const
  let rows = options.blocks as Row[]
  if (experiment && variant && user) {
    const target = discoverLayout(payload.config, {
      pages: options.pages,
      layout: options.layout,
    })
    const document = await payload.findByID({
      ...access,
      collection: target.pages as CollectionSlug,
      id: page,
      draft: true,
    })
    rows = readLayout(document, target.layout)
  }
  return renderLayout({
    rows,
    page,
    context: null,
    assignments: payload.collections?.[
      'experiment-assignments' as CollectionSlug
    ]
      ? (rows, audience) => collectAssignments(payload, headers, rows, audience)
      : undefined,
    preview,
    visitor: headers.get('x-ab-visitor') || '',
    audience: {
      locale:
        locale ??
        (payload.config.localization
          ? payload.config.localization.defaultLocale
          : 'en'),
      device: /Mobile|Android|iPhone/i.test(headers.get('user-agent') || '')
        ? 'mobile'
        : 'desktop',
      campaign: headers.get('x-ab-campaign') || undefined,
      pageExperiment: headers.get('x-ab-page-test') === '1',
      ...options.audience,
    },
    secret: payload.secret,
    consentCookie: options.consentCookie ?? 'ab-consent=yes',
    endpoint: payload.config.routes.api + '/' + collection + '/observe',
    render: (block, _ctx, index) => render(block, index),
    loadMany: async (ids) => {
      const { docs } = await payload.find({
        ...access,
        collection,
        where: { id: { in: ids } },
        pagination: false,
      })
      return docs as unknown as Experiment[]
    },
  })
}
