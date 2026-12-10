import type { PageRunRoute } from 'payload-block-experiments/middleware'

export type PageVariant = {
  bucket: string
  rewritePath: string
  passPercentage: number
}

export type ExperimentRouting = {
  privatePaths: string[]
  pageTests: Record<string, PageVariant[]>
  pageRuns?: Record<string, PageRunRoute>
}

export const routingTag = 'example:experiment-routing'
export const personalizedPrefix = '/ab-personalized'

export function pagePath(slug: string) {
  return '/' + slug.split('/').map(encodeURIComponent).join('/')
}
