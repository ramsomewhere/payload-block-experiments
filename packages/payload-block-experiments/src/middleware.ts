import { NextResponse, type NextRequest } from 'next/server.js'

export { selectPageVariant } from './page-routing.js'
export type { PageVariant } from './page-routing.js'
export { selectPageRunRoute } from './page-run.js'
export type { PageRunRoute } from './page-run.js'

/** Resolve once when routing needs the visitor before building the response. */
export function resolveBlockVisitor(req: NextRequest) {
  const existing = req.cookies.get('ab-visitor')?.value
  return existing && /^[a-f0-9-]{36}$/.test(existing) ? existing : crypto.randomUUID()
}

export type BlockVisitorOptions = {
  /** Set false only for routes that can render without visitor data. */
  personalized?: boolean
  /** Use the ID returned by resolveBlockVisitor for this same request. */
  visitor?: string
  pageExperiment?: boolean
  /** True only for a trusted internal rewrite to an alternate page. */
  pageVariant?: boolean
  pageRun?: { runID: string; variant: string; goal: string; windowDays: number; measure: boolean }
  /** An internal destination for the personalized render. */
  rewrite?: URL
}

export function withBlockVisitor(
  req: NextRequest,
  upstream?: NextResponse | null,
  options: boolean | BlockVisitorOptions = {},
) {
  const { personalized = true, pageExperiment = false, pageVariant = pageExperiment, pageRun, rewrite, visitor: resolvedVisitor } =
    typeof options === 'boolean' ? { pageExperiment: options } : options
  const upstreamRewrite = upstream?.headers.get('x-middleware-rewrite')
  const campaign = req.nextUrl.searchParams.get('utm_campaign')
  const validCampaign =
    campaign && /^[a-zA-Z0-9_-]{1,128}$/.test(campaign) ? campaign : undefined
  if (
    !personalized &&
    !pageExperiment &&
    !rewrite &&
    !upstreamRewrite &&
    !upstream?.headers.has('set-cookie') &&
    !validCampaign
  )
    return upstream ?? NextResponse.next()

  if (
    upstream &&
    !upstreamRewrite &&
    !upstream.headers.has('x-middleware-next')
  ) {
    upstream.headers.set('Cache-Control', 'private, no-store')
    return upstream
  }

  const existing = req.cookies.get('ab-visitor')?.value
  const visitor =
    resolvedVisitor && /^[a-f0-9-]{36}$/.test(resolvedVisitor)
      ? resolvedVisitor
      : resolveBlockVisitor(req)
  const overrides = upstream?.headers.get('x-middleware-override-headers')
  const headers = new Headers(overrides == null ? req.headers : undefined)
  for (const name of overrides?.split(',').filter(Boolean) ?? []) {
    const value = upstream?.headers.get('x-middleware-request-' + name)
    if (value != null) headers.set(name, value)
  }
  headers.set('x-ab-visitor', visitor)
  const params = req.nextUrl.searchParams
  const preview = params.get('preview') === '1'
  for (const key of ['experiment', 'variant']) {
    const value = params.get(key)
    headers.set('x-ab-preview-' + key, preview && value && /^[a-zA-Z0-9_-]{1,128}$/.test(value) ? value : '')
  }
  headers.set('x-ab-page-test', pageExperiment ? '1' : '0')
  headers.set('x-ab-page-variant', pageVariant ? '1' : '0')
  headers.set('x-ab-page-run', pageRun?.runID || '')
  headers.set('x-ab-page-run-variant', pageRun?.variant || '')
  headers.set('x-ab-page-run-goal', pageRun?.goal || '')
  headers.set('x-ab-page-run-window', pageRun ? String(pageRun.windowDays) : '')
  headers.set('x-ab-page-run-measure', pageRun?.measure ? '1' : '0')
  headers.set(
    'x-ab-campaign',
    validCampaign || req.cookies.get('ab-campaign')?.value || '',
  )
  const target = rewrite ?? (upstreamRewrite ? new URL(upstreamRewrite) : null)
  const response = target
    ? NextResponse.rewrite(target, { request: { headers } })
    : NextResponse.next({ request: { headers } })
  for (const [name, value] of upstream?.headers ?? [])
    if (name !== 'set-cookie' && !name.startsWith('x-middleware-'))
      response.headers.set(name, value)
  for (const cookie of upstream?.cookies.getAll() || [])
    response.cookies.set(cookie)
  if (validCampaign)
    response.cookies.set('ab-campaign', validCampaign, {
      path: '/',
      sameSite: 'lax',
      httpOnly: true,
      secure: req.nextUrl.protocol === 'https:',
    })
  if (visitor !== existing)
    response.cookies.set('ab-visitor', visitor, {
      httpOnly: true,
      path: '/',
      sameSite: 'lax',
      secure: req.nextUrl.protocol === 'https:',
      maxAge: 31536000,
    })
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}
