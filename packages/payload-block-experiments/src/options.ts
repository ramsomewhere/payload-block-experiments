import type { Access, Block, PayloadRequest, Where } from 'payload'
import type { Experiment, Row } from './core.js'
export type Scope = { tenant?: string | null }
export type ConversionGoal = {
  /** Stable event key used by data-ab-goal and recordBusinessGoal. */
  value: string
  /** Human-readable label shown to editors. */
  label: string
  /** Clicks are observed in the browser; business events must be confirmed server-side. */
  source?: 'click' | 'business'
  /** Optional implementation hint shown in the Payload Admin field. */
  description?: string
}
export type Options = {
  pages: string
  layout: string
  blocks: Block[]
  /** Register the schedule queue and editor controls. Run the scheduler from a trusted job. */
  scheduling?: boolean
  /** Collect consented assignments and enable optional admin reports. Defaults to off. */
  advancedStatistics?: boolean
  /** Only explicitly registered campaign values are retained for segmentation. */
  statisticsCampaigns?: string[]
  components?: { row: string; panel: string }
  goals: ConversionGoal[]
  scopeOf?(page: Record<string, any>): Scope
  // A manager of a scope must be entitled to edit shared content throughout it.
  selectionFilter?: (
    req: PayloadRequest,
    page: Record<string, any>,
  ) => Where | boolean | Promise<Where | boolean>
  manageAccess?: Access
  readAccess?: Access
  canManage?(req: PayloadRequest, scope: Scope): boolean | Promise<boolean>
  canManagePage?(
    req: PayloadRequest,
    page: Record<string, any>,
  ): boolean | Promise<boolean>
  canPlace?(
    req: PayloadRequest,
    page: Record<string, any>,
    exp: Experiment,
  ): boolean | Promise<boolean>
  // Must acquire a transaction-scoped database lock shared by all app replicas.
  lock(req: PayloadRequest, observationKey?: string): Promise<void>
  consent(req: PayloadRequest): boolean
  visitor(req: PayloadRequest): string | undefined
  pageTestPages?: (
    req: PayloadRequest,
    pages: Record<string, any>[],
  ) => Promise<Set<string>>
  analyticsIdentity?: (req: PayloadRequest) => string | undefined
  previewURL?: (
    page: Record<string, any>,
    experiment: string | number,
  ) => string | undefined
  copyBlock?: (row: Row, req: PayloadRequest) => Promise<Row>
  invalidate?: (experiment: Experiment) => Promise<void>
  /** Optional external delivery only. Internal measurement and reports do not depend on it. */
  analytics?: AnalyticsAdapter
}
type AccessKeys = 'manageAccess' | 'readAccess' | 'canManage' | 'canManagePage' | 'canPlace'
export type ResolvedOptions = Omit<Options, AccessKeys> & Required<Pick<Options, AccessKeys>>

const authenticated = (req: PayloadRequest) => Boolean(req.user)

export function resolveOptions(options: Options): ResolvedOptions {
  if (options.scopeOf && (!options.manageAccess || !options.readAccess ||
    !options.canManage || !options.canManagePage || !options.canPlace))
    throw Error('Scoped hosts must supply all experiment access callbacks')
  return {
    ...options,
    manageAccess: options.manageAccess ?? (({ req }) => authenticated(req)),
    readAccess: options.readAccess ?? (({ req }) => req.user
      ? true
      : { state: { in: ['active', 'paused', 'finished'] } }),
    canManage: options.canManage ?? authenticated,
    canManagePage: options.canManagePage ?? authenticated,
    canPlace: options.canPlace ?? authenticated,
  }
}

export function resolvePageAccess(options: Pick<Options, 'scopeOf' | 'canManagePage'>) {
  if (options.scopeOf && !options.canManagePage)
    throw Error('Scoped hosts must supply canManagePage')
  return options.canManagePage ?? authenticated
}

/** Provider-neutral destination contract. Reject on failed delivery; deduplicate by eventID. */
export type AnalyticsAdapter = {
  record(event: AnalyticsEvent): Promise<void>
  delivery?: 'inline' | 'queued'
}
export type AnalyticsEvent = {
  eventID: string
  kind: 'exposure' | 'conversion'
  experiment: string | number
  variant: string
  page: string | number
  occurrence: string
  tenant?: string | null
  goal: string
  visitor: string
  anonymousId?: string
  timestamp?: string
  sourceEventID?: string
}
