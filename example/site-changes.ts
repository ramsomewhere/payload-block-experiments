import { AsyncLocalStorage } from 'node:async_hooks'
import type { Experiment } from 'payload-block-experiments/core'

type SiteChanges = {
  slugs: Set<string>
  experiments: Map<string, Experiment>
  articles: boolean
}

const mutations = new AsyncLocalStorage<SiteChanges>()

export function collectSiteChanges<T>(operation: (changes: SiteChanges) => Promise<T>) {
  const changes: SiteChanges = { slugs: new Set(), experiments: new Map(), articles: false }
  return mutations.run(changes, () => operation(changes))
}

export function pageChanged(...slugs: (string | undefined)[]) {
  const changes = mutations.getStore()
  for (const slug of slugs) if (slug) changes?.slugs.add(slug)
}

export async function experimentChanged(experiment: Experiment) {
  mutations.getStore()?.experiments.set(String(experiment.id), experiment)
}

export function articleChanged() {
  const changes = mutations.getStore()
  if (changes) changes.articles = true
}
