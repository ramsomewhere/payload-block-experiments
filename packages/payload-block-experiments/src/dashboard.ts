import type { CollectionSlug, Config, PayloadRequest } from 'payload'
import { collection, type Experiment } from './core.js'
import { dashboardPath, states, type DashboardRow } from './dashboard-model.js'
import type { ResolvedOptions } from './options.js'
import type { PageRun } from './page-run.js'

const runCollection = 'page-experiment-runs' as CollectionSlug
type DashboardOptions = Pick<
  ResolvedOptions,
  'pages' | 'scopeOf' | 'canManagePage' | 'goals'
>
type Page = Record<string, any> & { id: string | number }

function readable(req: PayloadRequest) {
  return {
    req,
    user: req.user,
    overrideAccess: false,
    depth: 0,
    pagination: false,
    disableErrors: true,
  } as const
}

// Stored on the run collection's server-only custom config. Page runs may use
// different access callbacks and goals from the block plugin, in either order.
export function pageRunDashboard(opt: DashboardOptions) {
  return async (req: PayloadRequest): Promise<DashboardRow[]> => {
    if (!req.user) return []
    // Runs are private storage. Match the results endpoint's authorization on
    // published roots before projecting any fields into the response.
    const result = await req.payload.find({
      req,
      collection: runCollection,
      overrideAccess: true,
      depth: 0,
      pagination: false,
      select: { root: true, snapshot: true },
    })
    const runs = result.docs as unknown as { root: string; snapshot: PageRun }[]
    if (!runs.length) return []
    const ids = [...new Set(runs.map((run) => run.root))]
    const pages = await req.payload.find({
      ...readable(req),
      collection: opt.pages as CollectionSlug,
      draft: false,
      where: { id: { in: ids } },
    })
    const allowed = new Map<string, { name: string; tenant: string }>()
    for (const page of pages.docs as Page[]) {
      if (page._status !== 'published' || !(await opt.canManagePage(req, page)))
        continue
      allowed.set(String(page.id), {
        name: page.title || String(page.id),
        tenant: opt.scopeOf?.(page)?.tenant || '',
      })
    }
    const rows: DashboardRow[] = []
    for (const { root, snapshot } of runs) {
      const page = allowed.get(root)
      if (!page || page.tenant !== (snapshot.tenant || '')) continue
      rows.push({
        id: snapshot.id,
        collection: opt.pages,
        documentID: root,
        name: page.name,
        kind: 'page',
        state: snapshot.state,
        goal: snapshot.goal,
        goalLabel:
          opt.goals.find((g) => g.value === snapshot.goal)?.label ||
          snapshot.goal,
        updatedAt: new Date(snapshot.updatedAt).toISOString(),
      })
    }
    return rows
  }
}

async function dashboard(req: PayloadRequest, opt: ResolvedOptions) {
  const headers = { 'Cache-Control': 'private, no-store' }
  if (!req.user)
    return Response.json(
      { errors: [{ message: 'Sign in to continue' }] },
      { status: 401, headers },
    )
  const runs = req.payload.collections[runCollection]?.config.custom
    ?.pageRunDashboard as ReturnType<typeof pageRunDashboard> | undefined
  const [blocks, pageRows] = await Promise.all([
    req.payload.find({
      ...readable(req),
      collection,
      select: { name: true, goal: true, state: true, updatedAt: true },
    }),
    runs?.(req) ?? [],
  ])
  const rows = (blocks.docs as unknown as Experiment[]).map(
    (block): DashboardRow => ({
      id: String(block.id),
      collection,
      documentID: String(block.id),
      name: block.name,
      kind: 'block',
      state: block.state,
      goal: block.goal,
      goalLabel:
        opt.goals.find((g) => g.value === block.goal)?.label || block.goal,
      updatedAt: block.updatedAt,
    }),
  )
  rows.push(...pageRows)
  rows.sort(
    (a, b) =>
      states.indexOf(a.state) - states.indexOf(b.state) ||
      b.updatedAt.localeCompare(a.updatedAt) ||
      a.name.localeCompare(b.name),
  )
  return Response.json({ rows }, { headers })
}

export function withExperimentsDashboard(
  config: Config,
  opt: ResolvedOptions,
): Config {
  const components = config.admin?.components
  return {
    ...config,
    admin: {
      ...config.admin,
      components: {
        ...components,
        beforeDashboard: [
          ...(components?.beforeDashboard || []),
          'payload-block-experiments/admin#ExperimentsDashboard',
        ],
      },
    },
    endpoints: [
      ...(config.endpoints || []),
      {
        path: dashboardPath,
        method: 'get',
        handler: (req) => dashboard(req, opt),
      },
    ],
  }
}
