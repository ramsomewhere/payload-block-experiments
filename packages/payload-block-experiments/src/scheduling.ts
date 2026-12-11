import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  createLocalReq,
  type CollectionConfig,
  type CollectionSlug,
  type Config,
  type Payload,
  type PayloadRequest,
} from 'payload'
import {
  collection,
  refID,
  validateExperiment,
  type Experiment,
  type ID,
} from './core.js'
import { MongoLockConflict } from './adapters/mongodb.js'
import { asUser, atomic, fail, usages } from './operations.js'
import type { ResolvedOptions } from './options.js'
import { startPageRun } from './page-run.js'

const jobs = 'experiment-schedules' as CollectionSlug
const runs = 'page-experiment-runs' as CollectionSlug
type Kind = 'block' | 'page'
type Status =
  'waiting' | 'running' | 'completed' | 'cancelled' | 'expired' | 'blocked'
type Schedule = {
  revision: string
  status: Status
  kind: Kind
  target: string
  actor: { id: ID; collection: CollectionSlug }
  locale?: string
  startAt: string | null
  endAt: string | null
  expected: Snapshot
  goal?: string
  windowDays?: number
}
type Job = { id: ID; key: string; dueAt: string | null; details: Schedule }
type Snapshot = {
  state: string
  version?: string
  goalSource?: 'click' | 'business'
  pages?: string[]
  runID?: string
  runRevision?: number
  variants?: { pageID: string; weight: number; version: string }[]
}
type PageOptions = Pick<
  ResolvedOptions,
  'pages' | 'lock' | 'canManagePage' | 'scopeOf' | 'goals'
>
type Callback = () => void | Promise<void>
const pendingCallbacks = new WeakMap<PayloadRequest, Callback[]>()

// Existing HTTP handlers normally own their transaction. Scheduled calls participate
// in the worker transaction, so invalidate only after the job and state both commit.
export async function afterScheduleCommit(
  req: PayloadRequest,
  callback: Callback,
) {
  const queue = pendingCallbacks.get(req)
  if (queue) queue.push(callback)
  else await callback()
}

function pageOptions(payload: Payload): PageOptions {
  const options = payload.collections[runs]?.config.custom?.pageRunScheduling
  if (!options) fail('Page scheduling is not enabled', 404)
  return options as PageOptions
}

function parseDate(value: unknown): string | null {
  if (value == null || value === '') return null
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)$/.test(
      value,
    ) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value.slice(0, 10)).toISOString().slice(0, 10) !==
      value.slice(0, 10)
  )
    fail('Use an ISO date with a time zone offset or Z')
  return new Date(value).toISOString()
}

function dates(body: any, active: boolean) {
  const startAt = parseDate(body.startAt)
  const endAt = parseDate(body.endAt)
  const now = Date.now()
  if (active && startAt) fail('An active experiment only needs an end date')
  if (!active && (!startAt || Date.parse(startAt) <= now))
    fail('Select a future start date')
  if (
    (active && !endAt) ||
    (endAt && Date.parse(endAt) <= (startAt ? Date.parse(startAt) : now))
  )
    fail('Select an end date after the start and in the future')
  return { startAt, endAt }
}

function publicSchedule(job?: Job) {
  if (!job) return null
  const { revision, status, startAt, endAt } = job.details
  return { revision, status, startAt, endAt }
}

async function lookup(
  req: PayloadRequest,
  key: string,
): Promise<Job | undefined> {
  const found = await req.payload.find({
    req,
    collection: jobs,
    overrideAccess: true,
    depth: 0,
    where: { key: { equals: key } },
    limit: 1,
  })
  return found.docs[0] as unknown as Job | undefined
}

async function store(
  req: PayloadRequest,
  job: Job | undefined,
  details: Schedule,
  dueAt: string | null,
) {
  const key = details.kind + ':' + details.target
  const data = { key, dueAt, details: { ...details, revision: randomUUID() } }
  const common = {
    req,
    collection: jobs,
    overrideAccess: true,
    depth: 0,
    data: data as any,
  }
  const record = job
    ? await req.payload.update({ ...common, id: job.id })
    : await req.payload.create(common)
  return record as unknown as Job
}

// Access is checked both when an editor schedules work and again as that editor
// when the worker executes. Private storage is never returned directly to a client.
async function subject(
  req: PayloadRequest,
  opt: ResolvedOptions,
  kind: Kind,
  target: string,
) {
  if (!req.user) fail('Sign in to continue', 401)
  if (kind === 'block') {
    const experiment = (await req.payload.findByID({
      ...asUser(req),
      collection,
      id: target,
    })) as unknown as Experiment
    if (!(await opt.canManage(req, experiment))) fail('Permission denied', 403)
    return { target: String(experiment.id), experiment }
  }
  const options = pageOptions(req.payload)
  const root = (await req.payload.findByID({
    ...asUser(req),
    collection: options.pages as CollectionSlug,
    id: target,
    draft: false,
  })) as Record<string, any>
  if (
    root._status !== 'published' ||
    refID(root._abVariantOf) ||
    !(await options.canManagePage(req, root))
  )
    fail('Permission denied or original page is not published', 403)
  return { target: String(root.id), root, options }
}

type Subject = Awaited<ReturnType<typeof subject>>
async function inspect(
  req: PayloadRequest,
  opt: ResolvedOptions,
  current: Subject,
  goal?: string,
  windowDays?: number,
): Promise<Snapshot> {
  if (current.experiment) {
    const exp = current.experiment
    if (exp.state === 'finished')
      fail('This experiment is already finished', 409)
    if (exp.state === 'draft') {
      try {
        validateExperiment(
          { ...exp, state: 'active' },
          exp,
          new Set(opt.blocks.map((b) => b.slug)),
          false,
        )
      } catch (error) {
        fail((error as Error).message)
      }
    }
    const pages = (await usages(req, opt, exp.id, true, true, exp))
      .map((page) => String(page.id))
      .sort()
    if (exp.state === 'active')
      return { state: exp.state, version: exp.updatedAt, pages }
    const configured = opt.goals.find((g) => g.value === exp.goal)
    if (!configured) fail('The goal is no longer registered', 409)
    return {
      state: exp.state,
      version: exp.updatedAt,
      pages,
      goalSource: configured.source ?? 'click',
    }
  }
  const { root, options } = current
  const result = await req.payload.find({
    req,
    collection: runs,
    overrideAccess: true,
    depth: 0,
    where: { root: { equals: current.target } },
    limit: 1,
    sort: ['-createdAt', '-id'],
  })
  const run = result.docs[0] as Record<string, any> | undefined
  const tenant = options.scopeOf?.(root)?.tenant || ''
  if (run && (run.snapshot.tenant || '') !== tenant)
    fail('Run is outside the current scope', 403)
  const snapshot: Snapshot = run
    ? { state: run.snapshot.state, runID: run.runID, runRevision: run.revision }
    : { state: 'new' }
  if (snapshot.state === 'active') return snapshot
  const configured = options.goals.find(
    (g) =>
      g.value === (snapshot.state === 'paused' ? run?.snapshot.goal : goal),
  )
  if (!configured) fail('Choose a registered page conversion goal')
  snapshot.goalSource = configured.source ?? 'click'
  if (snapshot.state === 'paused') {
    if (snapshot.goalSource !== (run?.snapshot.goalSource ?? 'click'))
      fail('The goal source changed', 409)
    return snapshot
  }
  const published = await req.payload.find({
    ...asUser(req),
    collection: options.pages as CollectionSlug,
    draft: false,
    pagination: false,
    where: {
      and: [
        { _abVariantOf: { equals: root.id } },
        { _status: { equals: 'published' } },
        { _abPassPercentage: { greater_than: 0 } },
      ],
    },
  })
  const variants = (published.docs as Record<string, any>[])
    .filter((d) => Number(d._abPassPercentage) > 0)
    .sort((a, b) => String(a.id).localeCompare(String(b.id)))
  for (const variant of variants) {
    if (
      variant._status !== 'published' ||
      String(refID(variant._abVariantOf)) !== current.target ||
      (options.scopeOf?.(variant)?.tenant || '') !== tenant ||
      !(await options.canManagePage(req, variant))
    )
      fail('A variant is outside the current scope', 403)
  }
  const control = Math.max(
    0,
    100 - variants.reduce((n, v) => n + Number(v._abPassPercentage), 0),
  )
  const allocation = [root, ...variants].map((page, i) => ({
    pageID: String(page.id),
    weight: i ? Number(page._abPassPercentage) : control,
    version: page.updatedAt,
  }))
  try {
    startPageRun(
      {
        id: 'review',
        goal: configured.value,
        goalSource: snapshot.goalSource,
        windowDays,
        control: current.target,
        variants: allocation.map((v) => ({
          ...v,
          id: v.pageID,
          path: '/' + encodeURIComponent(v.pageID),
        })),
      },
      Date.now(),
    )
  } catch {
    fail('Publish at least one variant and allocate exactly 100% of traffic')
  }
  return { ...snapshot, variants: allocation }
}

function verifyReview(expected: Snapshot, body: any, kind: Kind) {
  if (kind === 'block') {
    if (
      body.version !== expected.version ||
      !isDeepStrictEqual(body.pages, expected.pages)
    )
      fail(
        'The experiment or affected pages changed. Refresh and review again.',
        409,
      )
    return
  }
  if (
    (body.runID ?? undefined) !== expected.runID ||
    (body.runRevision ?? undefined) !== expected.runRevision
  )
    fail('The page run changed. Refresh and review again.', 409)
  if (!expected.variants) return
  const reviewed = body.variants
  if (
    !Array.isArray(reviewed) ||
    reviewed.length !== expected.variants.length ||
    expected.variants.some(
      (v) =>
        !reviewed.some(
          (input) =>
            String(input?.pageID) === v.pageID && input?.weight === v.weight,
        ),
    )
  )
    fail('The published allocation changed. Refresh and review again.', 409)
}

export function withExperimentScheduling(
  config: Config,
  opt: ResolvedOptions & { scheduling?: boolean },
): Config {
  if (!opt.scheduling) return config
  const deny = () => false
  const queue: CollectionConfig = {
    slug: jobs,
    admin: { hidden: true },
    custom: { scheduleOptions: opt },
    access: { read: deny, create: deny, update: deny, delete: deny },
    fields: [
      { name: 'key', type: 'text', required: true, unique: true },
      { name: 'dueAt', type: 'date', index: true },
      { name: 'details', type: 'json', required: true },
    ],
  }
  const path = '/_ab/schedules/:kind/:target'
  const handler = async (req: PayloadRequest, write: boolean) => {
    if (!req.user) fail('Sign in to continue', 401)
    const { kind, target } = req.routeParams ?? {}
    if (
      (kind !== 'block' && kind !== 'page') ||
      typeof target !== 'string' ||
      !target ||
      target.length > 128
    )
      fail('Invalid schedule target')
    const editor = req.user
    const body = write ? await req.json!() : null
    const run = async () => {
      if (write)
        await (kind === 'page' ? pageOptions(req.payload) : opt).lock(req)
      const current = await subject(req, opt, kind, target)
      const job = await lookup(req, kind + ':' + current.target)
      if (!write) return job
      if (!body || (body.revision ?? undefined) !== job?.details.revision)
        fail('The schedule changed. Refresh and review again.', 409)
      if (body.action === 'cancel' && job?.dueAt) {
        if (current.experiment)
          await usages(req, opt, current.experiment.id, true, true)
        return store(req, job, { ...job.details, status: 'cancelled' }, null)
      }
      if (body.action !== 'save') fail('Invalid schedule action')
      const expected = await inspect(
        req,
        opt,
        current,
        body.goal,
        body.windowDays,
      )
      verifyReview(expected, body, kind)
      const active = expected.state === 'active'
      const { startAt, endAt } = dates(body, active)
      const details: Schedule = {
        revision: '',
        kind,
        target: current.target,
        status: active ? 'running' : 'waiting',
        startAt,
        endAt,
        expected,
        actor: { id: editor.id, collection: editor.collection },
        locale: req.locale ?? undefined,
        ...(expected.variants
          ? { goal: body.goal, windowDays: body.windowDays ?? 7 }
          : {}),
      }
      return store(req, job, details, startAt ?? endAt)
    }
    const job = write ? await atomic(req, run) : await run()
    return Response.json(
      { schedule: publicSchedule(job) },
      { headers: { 'Cache-Control': 'private, no-store' } },
    )
  }
  return {
    ...config,
    collections: [...(config.collections ?? []), queue],
    endpoints: [
      ...(config.endpoints || []),
      { path, method: 'get', handler: (req) => handler(req, false) },
      { path, method: 'post', handler: (req) => handler(req, true) },
    ],
  }
}

async function transition(
  req: PayloadRequest,
  schedule: Schedule,
  starting: boolean,
) {
  const { kind, expected: snapshot, target, goal, windowDays } = schedule
  const block = kind === 'block'
  const creating = starting && !!snapshot.variants
  const endpoints = block
    ? req.payload.collections[collection].config.endpoints
    : req.payload.config.endpoints
  const path = block
    ? '/:id/transition'
    : creating
      ? '/page-runs/start'
      : '/page-runs/:id/transition'
  const endpoint = (endpoints || []).find(
    (item) => item.method === 'post' && item.path === path,
  )
  if (!endpoint) fail('The required experiment module is unavailable', 409)
  req.routeParams = { id: block ? target : (snapshot.runID ?? '') }
  req.json = async () =>
    block
      ? {
          state: starting ? 'active' : 'paused',
          version: snapshot.version,
          pages: snapshot.pages,
        }
      : creating
        ? {
            root: target,
            goal,
            windowDays,
            variants: snapshot.variants!.map(({ pageID, weight }) => ({
              pageID,
              weight,
            })),
          }
        : {
            type: starting ? 'resume' : 'pause',
            revision: snapshot.runRevision,
          }
  const response = await endpoint.handler(req)
  if (!response.ok) fail('Scheduled transition was rejected', response.status)
}

async function execute(
  req: PayloadRequest,
  opt: ResolvedOptions,
  job: Job,
  now: number,
) {
  const schedule = job.details
  const starting = schedule.status === 'waiting'
  if (starting && schedule.endAt && Date.parse(schedule.endAt) <= now)
    return store(req, job, { ...schedule, status: 'expired' }, null)
  const { actor, kind, target } = schedule
  if (!req.payload.collections[actor.collection]?.config.auth)
    fail('Actor unavailable', 403)
  const user = (await req.payload.findByID({
    req,
    collection: actor.collection,
    id: actor.id,
    overrideAccess: true,
    depth: 0,
    disableErrors: true,
  })) as Record<string, any> | null
  if (
    !user ||
    user._verified === false ||
    user.deletedAt ||
    Date.parse(user.lockUntil) > now
  )
    fail('Actor unavailable', 403)
  req.user = { ...user, collection: actor.collection } as PayloadRequest['user']
  const current = await subject(req, opt, kind, target)
  const snapshot = await inspect(
    req,
    opt,
    current,
    schedule.goal,
    schedule.windowDays,
  )
  if (!isDeepStrictEqual(snapshot, schedule.expected))
    fail('Experiment changed since scheduling', 409)
  await transition(req, schedule, starting)
  if (!starting || !schedule.endAt)
    return store(req, job, { ...schedule, status: 'completed' }, null)
  const active = await subject(req, opt, kind, target)
  const expected = await inspect(req, opt, active)
  if (expected.state !== 'active') fail('Experiment did not start', 409)
  return store(
    req,
    job,
    { ...schedule, expected, status: 'running' },
    schedule.endAt,
  )
}

/** Run once per cron tick. Every due action and its checkpoint commit together. */
export async function runExperimentSchedules(
  payload: Payload,
  options: {
    now?: Date
    limit?: number
    only?: { kind: Kind; target: ID }
  } = {},
) {
  const opt = payload.collections[jobs]?.config.custom?.scheduleOptions as
    ResolvedOptions | undefined
  if (!opt)
    throw Error(
      'Enable scheduling in blockExperiments before running the worker',
    )
  const { now = new Date(), limit = 50 } = options
  if (!Number.isInteger(limit) || limit < 1 || limit > 500)
    throw Error('Invalid schedule batch size')
  const due = await payload.find({
    collection: jobs,
    depth: 0,
    overrideAccess: true,
    sort: 'dueAt',
    limit,
    where: {
      dueAt: { less_than_equal: now.toISOString() },
      ...(options.only
        ? { key: { equals: options.only.kind + ':' + options.only.target } }
        : {}),
    },
  })
  const totals = { processed: 0, blocked: 0, retried: 0, callbackErrors: 0 }
  for (const candidate of due.docs as unknown as Job[]) {
    const req = await createLocalReq(
      { locale: candidate.details.locale },
      payload,
    )
    const callbacks: Callback[] = []
    pendingCallbacks.set(req, callbacks)
    const withCurrent = (action: (job: Job) => Promise<Job>) =>
      atomic(req, async () => {
        callbacks.length = 0
        const page =
          candidate.details.kind === 'page' &&
          payload.collections[runs]?.config.custom?.pageRunScheduling
        await (page || opt).lock(req)
        const job = await lookup(req, candidate.key)
        // Another worker, a cancellation or a new schedule may have won the lock.
        if (
          !job?.dueAt ||
          Date.parse(job.dueAt) > +now ||
          job.details.revision !== candidate.details.revision
        )
          return
        return action(job)
      })
    try {
      const changed = await withCurrent((job) => execute(req, opt, job, +now))
      if (changed) totals.processed++
    } catch (error) {
      // The lock was never acquired. Leave the row due for the next worker.
      if (error instanceof MongoLockConflict) {
        totals.retried++
        continue
      }
      const status = (error as { status?: number }).status ?? 500
      const blocked =
        status >= 400 && status < 500 && status !== 429 && status !== 423
      // A failed nested Payload write may have aborted the transaction. Mark only
      // the same revision, under a new lock, and never expose raw host errors.
      req.user = null
      req.context = {}
      const changed = await withCurrent((job) =>
        blocked
          ? store(req, job, { ...job.details, status: 'blocked' }, null)
          : store(req, job, job.details, new Date(+now + 60_000).toISOString()),
      )
      if (changed) {
        if (blocked) totals.blocked++
        else totals.retried++
      }
      continue
    } finally {
      pendingCallbacks.delete(req)
    }
    for (const callback of callbacks) {
      try {
        await callback()
      } catch {
        totals.callbackErrors++
        payload.logger.error({
          msg: 'Scheduled transition committed but cache invalidation failed',
          key: candidate.key,
        })
      }
    }
  }
  return totals
}
