import { NextResponse, type NextRequest } from 'next/server'
import { resolveBlockVisitor, selectPageVariant, selectPageRunRoute, withBlockVisitor, type PageRunRoute } from 'payload-block-experiments/middleware'
import {
  personalizedPrefix,
  type ExperimentRouting,
  type PageVariant,
} from './example/routing'

type RoutingIndex = {
  privatePaths: Set<string>
  pageTests: Map<string, PageVariant[]>
  pageRuns: Map<string, PageRunRoute>
}
let cached: { expires: number; index: RoutingIndex | null } | undefined
let pending: Promise<RoutingIndex | null> | undefined

async function refreshRouting(): Promise<RoutingIndex | null> {
  try {
    const response = await fetch(
      new URL('/api/experiment-routing', process.env.NEXT_PUBLIC_SERVER_URL),
      { cache: 'no-store', signal: AbortSignal.timeout(2000) },
    )
    if (!response.ok) return null
    const data: ExperimentRouting = await response.json()
    if (!Array.isArray(data.privatePaths)) return null
    return {
      privatePaths: new Set(data.privatePaths),
      pageTests: new Map(Object.entries(data.pageTests)),
      pageRuns: new Map(Object.entries(data.pageRuns ?? {})),
    }
  } catch {
    return null
  }
}

function routing() {
  if (cached && cached.expires > Date.now()) return cached.index
  pending ??= refreshRouting().then((index) => {
    cached = { expires: Date.now() + 1000, index }
    pending = undefined
    return index
  })
  return pending
}

export async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname
  let decoded: string
  try {
    decoded = decodeURIComponent(path)
  } catch {
    return new NextResponse(null, { status: 400 })
  }
  if (decoded === personalizedPrefix || decoded.startsWith(personalizedPrefix + '/'))
    return new NextResponse(null, {
      status: 404,
      headers: { 'Cache-Control': 'private, no-store' },
    })

  const preview = req.nextUrl.searchParams.get('preview') === '1'
  const key = path === '/' ? '/demo' : path
  const index = preview || path === '/request-demo' || path === '/bookings'
    ? undefined
    : await routing()
  const variants = index?.pageTests.get(key)
  const run = index?.pageRuns.get(key)
  const pageExperiment = run ? run.state === 'active' : Boolean(variants?.length)
  const personalized =
    preview || index === null || pageExperiment || Boolean(run) ||
    index?.privatePaths.has(key) || req.nextUrl.searchParams.has('utm_campaign')
  if (!personalized) return withBlockVisitor(req, null, { personalized: false })

  const visitor = resolveBlockVisitor(req)
  const runSelection = !preview && run ? await selectPageRunRoute(run, visitor) : undefined
  const selected = !preview && !run && variants?.length
    ? await selectPageVariant(req.nextUrl.host + key, visitor, variants)
    : undefined
  const selectedPath = runSelection?.path ?? selected?.rewritePath ?? path
  const rewrite = new URL(req.url)
  rewrite.pathname = personalizedPrefix + (selectedPath === '/' ? '' : selectedPath)
  return withBlockVisitor(req, null, {
    pageExperiment,
    pageVariant: selectedPath !== path && selectedPath !== key,
    pageRun: run && runSelection?.measure && runSelection.variant ? {
      runID: run.runID, variant: runSelection.variant, goal: run.goal,
      windowDays: run.windowDays, measure: true,
    } : undefined,
    rewrite, visitor,
  })
}

export const config = {
  matcher: ['/((?!api(?:/|$)|admin(?:/|$)|_next(?:/|$)|favicon[.]ico$).*)'],
}
