import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

export type ID = number | string
export type Row = { blockType: string; id?: string; [field: string]: any }
export type Variant = {
  id: string
  label: string
  weight: number
  content: Row[]
}
export type Audience = {
  device?: string | null
  locale?: string | null
  campaign?: string | null
  participation?: number | null
  exclusionGroup?: string | null
  groupHalf?: 'first' | 'second' | null
  avoidPageTest?: boolean | null
}
export type AudienceContext = Pick<
  Audience,
  'device' | 'locale' | 'campaign'
> & { pageExperiment?: boolean }
export type Release = {
  variant: string
  previous: string
  at: string
  actor: string
  reason: string
}
export type Experiment = {
  audience?: Audience | null
  windowDays?: number | null
  servedVariant?: string | null
  releases?: Release[] | null
  id: ID
  name: string
  state: 'draft' | 'active' | 'paused' | 'finished'
  tenant?: string | null
  goal: string
  variants: Variant[]
  winner?: string | null
  startedAt?: string | null
  endedAt?: string | null
  updatedAt: string
}
export const collection = 'block-experiments'
export const placement = 'abPlacement'
export const events = 'block-observations'
export const refID = (v: any): ID =>
  typeof v === 'object' && v !== null ? v.id : v

export function containsPlacement(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false
  return (
    ('blockType' in value && value.blockType === placement) ||
    Object.values(value).some(containsPlacement)
  )
}

export function validateExperiment(
  doc: Experiment,
  previous: Experiment | undefined,
  types: Set<string>,
  finish: boolean,
  rollback = false,
) {
  if (!['draft', 'active', 'paused', 'finished'].includes(doc.state))
    throw Error('Invalid experiment state')
  if (!previous && doc.state !== 'draft')
    throw Error('New experiments must start as drafts')
  if (
    previous &&
    doc.tenant !== previous.tenant
  )
    throw Error('The experiment scope cannot change after creation')
  const allowed: Record<Experiment['state'], string[]> = {
    draft: ['draft', 'active'],
    active: ['active', 'paused', 'finished'],
    paused: ['paused', 'active', 'finished'],
    finished: rollback ? ['finished'] : [],
  }
  if (previous && !allowed[previous.state].includes(doc.state))
    throw Error('This state transition is unavailable')
  if (doc.state === 'finished' && !finish && !rollback)
    throw Error('Use Finish and choose winner')
  if (
    !doc.variants?.length ||
    new Set(doc.variants.map((v) => v.id)).size !== doc.variants.length
  )
    throw Error('Each variant must have a unique ID')
  for (const v of doc.variants) {
    if (
      typeof v.id !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(v.id) ||
      !v.label?.trim() ||
      !Number.isInteger(v.weight) ||
      v.weight < 0 ||
      v.weight > 100
    )
      throw Error('Invalid variant or traffic allocation')
    if (
      v.content?.length !== 1 ||
      !types.has(v.content[0].blockType) ||
      containsPlacement(v.content)
    )
      throw Error(
        'Each variant must contain one registered block and cannot contain an experiment',
      )
  }
  const audience = doc.audience || {}
  const participation = audience.participation ?? 100
  const days = doc.windowDays ?? 7
  if (
    !Number.isInteger(participation) ||
    participation < 0 ||
    participation > 100 ||
    !Number.isInteger(days) ||
    days < 1 ||
    days > 90
  )
    throw Error(
      'Use whole percentages (0–100) and an attribution window of 1–90 days',
    )
  if (
    audience.exclusionGroup &&
    !['first', 'second'].includes(audience.groupHalf || '')
  )
    throw Error('Select one half of the mutual exclusion group')
  if (
    audience.exclusionGroup &&
    !/^[a-z0-9_-]{1,64}$/.test(audience.exclusionGroup)
  )
    throw Error(
      'Use a lowercase group key with letters, digits, dashes or underscores',
    )
  if (doc.variants.reduce((sum, v) => sum + v.weight, 0) !== 100)
    throw Error('Traffic allocations must add up to 100')
  if (doc.state !== 'draft' && doc.variants.length < 2)
    throw Error('At least two variants are required')
  if (
    previous &&
    previous.state !== 'draft' &&
    (previous.goal !== doc.goal ||
      canonical(previous.audience ?? {}) !== canonical(doc.audience ?? {}) ||
      (previous.windowDays ?? 7) !== days ||
      canonical(previous.variants) !== canonical(doc.variants))
  )
    throw Error(
      'Content, IDs, goal, audience, attribution window and traffic allocations are locked after activation',
    )
  if (
    doc.state === 'finished' &&
    !doc.variants.some((v) => v.id === doc.winner)
  )
    throw Error('Choose a variant from this experiment')
  if (doc.state !== 'finished' && doc.winner)
    throw Error('Choose a winner when finishing the experiment')
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .filter(([, v]) => v != null)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => JSON.stringify(k) + ':' + canonical(v))
        .join(',') +
      '}'
    )
  return JSON.stringify(value)
}

export function choose(
  doc: Experiment | null,
  visitor: string,
  preview?: string,
) {
  if (!doc) return undefined
  if (preview) return doc.variants.find((v) => v.id === preview)
  if (doc.state === 'finished')
    return doc.variants.find((v) => v.id === (doc.servedVariant || doc.winner))
  if (doc.state === 'paused') return doc.variants[0]
  if (doc.state !== 'active') return undefined
  const bucket =
    (createHash('sha256')
      .update(JSON.stringify([doc.id, visitor]))
      .digest()
      .readUInt32BE(0) /
      2 ** 32) *
    100
  let edge = 0
  return doc.variants.find((v) => (edge += v.weight) > bucket)
}

export type Ticket = {
  experiment: ID
  variant: string
  occurrence: string
  page: ID
  tenant?: string | null
  goal: string
  visitor: string
  expires: number
}
export function pseudonym(secret: string, value: string) {
  return createHmac('sha256', secret).update(value).digest('base64url')
}
export function sign(ticket: Ticket, secret: string) {
  const body = Buffer.from(JSON.stringify(ticket)).toString('base64url')
  return body + '.' + pseudonym(secret, body)
}
export function verify(
  token: string,
  visitor: string,
  secret: string,
  now = Date.now(),
): Ticket | null {
  if (typeof token !== 'string' || token.length > 4096) return null
  const [body, sig, extra] = token.split('.')
  const expected = Buffer.from(pseudonym(secret, body))
  if (
    extra !== undefined ||
    !sig ||
    Buffer.byteLength(sig) !== expected.length ||
    !timingSafeEqual(Buffer.from(sig), expected)
  )
    return null
  try {
    const t: Ticket = JSON.parse(Buffer.from(body, 'base64url').toString())
    return t.visitor === pseudonym(secret, visitor) && t.expires > now
      ? t
      : null
  } catch {
    return null
  }
}

export function eligible(
  doc: Experiment,
  visitor: string,
  context: AudienceContext = {},
) {
  const rule = doc.audience
  if (!rule) return true
  if (rule.avoidPageTest && context.pageExperiment) return false
  for (const key of ['device', 'locale', 'campaign'] as const) {
    if (rule[key] && rule[key] !== 'any' && rule[key] !== context[key])
      return false
  }
  const bucket = (key: unknown[]) =>
    createHash('sha256')
      .update(JSON.stringify([...key, visitor]))
      .digest()
      .readUInt32BE(0) /
    2 ** 32
  if (rule.exclusionGroup) {
    const half =
      bucket(['group', doc.tenant, rule.exclusionGroup]) < 0.5
        ? 'first'
        : 'second'
    if (half !== (rule.groupHalf || 'first')) return false
  }
  const participation = rule.participation ?? 100
  return (
    participation === 100 ||
    bucket(['participation', doc.id]) * 100 < participation
  )
}

export { summarizeExperiment } from './statistics.js'
export type { ExperimentStatistics, VariantSample, Interval } from './statistics.js'
export { planFactorial } from './factorial.js'
export type { Factor, FactorialCombination } from './factorial.js'

export { startPageRun, transitionPageRun, resolvePageRun } from './page-run.js'
export type { PageRun, PageRunDefinition, PageRunVariant, PageRunTransition } from './page-run.js'

export { projectPageRunRoute, selectPageRunRoute } from './page-run.js'
export type { PageRunRoute, PublishedRunPage } from './page-run.js'

export type PageRunTicket = {
  runID: string
  variant: string
  page: string
  tenant?: string
  goal: string
  visitor: string
  expires: number
}
export function signPageRunTicket(ticket: PageRunTicket, secret: string) {
  const body = Buffer.from(JSON.stringify(ticket)).toString('base64url')
  return body + '.' + pseudonym(secret, body)
}
export function verifyPageRunTicket(
  token: string,
  visitor: string,
  secret: string,
  now = Date.now(),
): PageRunTicket | null {
  if (typeof token !== 'string' || token.length > 4096 || !visitor) return null
  const [body, signature, extra] = token.split('.')
  if (!body || !signature || extra !== undefined) return null
  const expected = Buffer.from(pseudonym(secret, body))
  const supplied = Buffer.from(signature)
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null
  try {
    const ticket = JSON.parse(Buffer.from(body, 'base64url').toString()) as PageRunTicket
    if (!ticket || typeof ticket !== 'object' ||
        ticket.visitor !== pseudonym(secret, visitor) ||
        ![ticket.runID, ticket.variant, ticket.page, ticket.goal].every(v => typeof v === 'string' && v.length > 0) ||
        (ticket.tenant !== undefined && typeof ticket.tenant !== 'string') ||
        !Number.isSafeInteger(ticket.expires) || ticket.expires <= now || ticket.expires > now + 90 * 24 * 60 * 60_000)
      return null
    return ticket
  } catch {
    return null
  }
}
