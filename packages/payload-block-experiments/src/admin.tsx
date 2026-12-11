'use client'
import './admin.css'
import { dashboardPath, rowPath, type DashboardRow } from './dashboard-model.js'
import { DashboardView, MetricCards, StatePill } from './dashboard-view.js'
import { Compare, reviewURL } from './compare.js'
import type { Metrics } from './postgres.js'
import type { Release } from './core.js'
import type { ExperimentStatistics } from './statistics.js'
import React, { useEffect, useState, useRef } from 'react'
import {
  useConfig,
  useLocale,
  useAuth,
  useDocumentInfo,
  useForm,
  useFormModified,
  useField,
} from '@payloadcms/ui'

async function request(url: string, body?: object) {
  const response = await fetch(url, {
    cache: 'no-store',
    ...(body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : {}),
  })
  const data = await response.json()
  if (!response.ok)
    throw Error(
      data.errors?.[0]?.message || 'The operation could not be completed',
    )
  return data
}
function useBase() {
  const { config } = useConfig()
  return config.routes.api + '/block-experiments'
}
export function ExperimentsDashboard() {
  const { config } = useConfig()
  const { user } = useAuth()
  const locale = useLocale()?.code
  const api = config.routes.api.replace(/\/$/, '') + dashboardPath +
    (locale ? '?locale=' + encodeURIComponent(locale) : '')
  const [rows, setRows] = useState<DashboardRow[]>()
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let current = true
    setRows(undefined)
    setError('')
    request(api)
      .then(data => { if (current) setRows(data.rows) })
      .catch(() => { if (current) setError('Could not load experiments. Refresh to try again.') })
    return () => { current = false }
  }, [api, revision, user?.id])
  return <DashboardView admin={config.routes.admin} rows={rows} loading={!rows && !error}
    error={error} refresh={() => setRevision(n => n + 1)} />
}

export function GoalField({
  path,
  goals,
  readOnly,
}: {
  path: string
  goals: import('./options.js').ConversionGoal[]
  readOnly?: boolean
}) {
  const { value, setValue, showError, errorMessage, formInitializing, formProcessing } =
    useField<string>({ potentiallyStalePath: path })
  // Prevent edits before React hydration or while Payload initializes the form.
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  const selected = goals.find((goal) => goal.value === value)
  const unavailable = Boolean(value && !selected)
  const disabled = !mounted || formInitializing || formProcessing || readOnly
  return (
    <div className="bx-goal-field">
      <label htmlFor={path}>Conversion goal <span aria-hidden="true">*</span></label>
      <select
        id={path}
        name={path}
        className="bx-goal-select"
        value={value ?? ''}
        required
        disabled={disabled}
        aria-invalid={showError || undefined}
        onChange={(event) => setValue(event.currentTarget.value)}
      >
        {!value && <option value="" disabled>Select a conversion goal</option>}
        {unavailable && <option value={value} disabled>{value} — Not registered</option>}
        {goals.map((goal) => (
          <option key={goal.value} value={goal.value}>
            {goal.label} — {goal.source === 'business' ? 'Server-confirmed' : 'Click'}
          </option>
        ))}
      </select>
      {selected?.description && <p className="bx-goal-help">{selected.description}</p>}
      {unavailable && <p className="bx-goal-help">This goal is no longer registered. Restore its key in options.goals or select a registered goal for a draft.</p>}
      {selected?.source === 'business' ? (
        <p className="bx-goal-help">
          Business: call <code>recordBusinessGoal</code> only after your server confirms the action.
        </p>
      ) : selected && (
        <p className="bx-goal-help">
          Click: add <code>data-ab-goal="{selected.value}"</code> to the link or button.
        </p>
      )}
      <p className="bx-goal-help">Register these goals in your plugin <code>options.goals</code>.</p>
      {showError && <p className="bx-goal-error" role="alert">{errorMessage}</p>}
    </div>
  )
}

export function RowAction({ path, layout }: { path: string; layout: string }) {
  const doc = useDocumentInfo()
  const dirty = useFormModified()
  const { getDataByPath } = useForm()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const base = useBase()
  const pathToRow = rowPath(path, layout)
  const row = pathToRow ? getDataByPath(pathToRow) as any : null
  const detach = row?.blockType === 'abPlacement'
  const relation = row?.experiment
  const expID = typeof relation === 'object' ? relation?.id : relation
  const adminPath = useConfig().config.routes.admin
  const [state, setState] = useState('')
  useEffect(() => {
    let keep = true
    setState('')
    if (detach && expID)
      request(base + '/' + expID + '?depth=0')
        .then((e) => {
          if (keep) setState(e.state)
        })
        .catch(() => {
          if (keep) setState('')
        })
    return () => {
      keep = false
    }
  }, [base, detach, expID])
  if (!row || !doc.id) return null
  const label = detach
    ? 'Convert winner to a regular block'
    : 'Create experiment from this block'
  return (
    <div className="bx bx-row">
      {detach && expID && (
        <div className="bx-row-link">
          <a href={adminPath + '/collections/block-experiments/' + expID}>
            Open experiment
          </a>{' '}
          {state && <StatePill state={state} />}
        </div>
      )}
      <button
        className="bx-button"
        type="button"
        disabled={dirty || busy || (detach && state !== 'finished')}
        onClick={async () => {
          if (!confirm(label + ' in this page’s draft?')) return
          setBusy(true)
          try {
            await request(base + '/placement', {
              page: doc.id,
              row: row.id,
              version: doc.data?.updatedAt,
              action: detach ? 'detach' : 'create',
            })
            window.location.reload()
          } catch (e) {
            setError(String(e))
            setBusy(false)
          }
        }}
      >
        {label}
      </button>{' '}
      {dirty ? (
        <small>Save the draft to use this action.</small>
      ) : (
        detach &&
        state &&
        state !== 'finished' && (
          <small>Choose a winner before converting this placement.</small>
        )
      )}
      <span role="alert">{error}</span>
    </div>
  )
}
type Report = {
  goalLabel: string
  canManage: boolean
  usages: {
    id: number | string
    title: string
    preview?: string
    pageTest?: boolean
    otherExperiments?: number
  }[]
  counts: {
    id: string
    label: string
    weight: number
    visitors: number | null
    exposures: number | null
    convertedVisitors?: number | null
    conversions: number | null
  }[]
  state: string
  winner?: string
  servedVariant?: string
  statistics?: ExperimentStatistics | null
  breakdown?: Metrics[]
  releases?: Release[]
}
function rate(n: number | null | undefined, d: number | null) {
  return n != null && d ? ((100 * n) / d).toFixed(1) + '%' : '—'
}
function Allocation({ variants }: { variants: Report['counts'] }) {
  return (
    <div className="bx-allocation">
      <h4>Traffic allocation</h4>
      <div className="bx-track" aria-hidden="true">
        {variants.map((v, i) => (
          <span key={v.id} data-tone={i % 4} style={{ flexGrow: v.weight }} />
        ))}
      </div>
      <ul>
        {variants.map((v, i) => (
          <li key={v.id}>
            <i data-tone={i % 4} aria-hidden="true" />
            {v.label} <b>{v.weight}%</b>
          </li>
        ))}
      </ul>
    </div>
  )
}
const AdvancedPanel = React.lazy(() => import('./advanced-panel.js'))
const SchedulePanel = React.lazy(() => import('./schedule-panel.js').then(m=>({default:m.SchedulePanel})))
type PanelOptions = { scheduling?:boolean; advancedStatistics?:boolean }
export function Panel({scheduling,advancedStatistics}: PanelOptions = {}) {
  const {config}=useConfig()
  const doc = useDocumentInfo()
  const base = useBase()
  const dirty = useFormModified()
  const [data, setData] = useState<Report>()
  const [error, setError] = useState('')
  const [reason, setReason] = useState('')
  const [winner, setWinner] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const latest = useRef(0)
  const refresh = () => {
    const current = ++latest.current
    setLoading(true)
    return request(base + '/' + doc.id + '/results')
      .then((value) => {
        if (current !== latest.current) return
        setData(value)
        setError('')
      })
      .catch((e) => {
        if (current !== latest.current) return
        setData(undefined)
        setError(String(e))
      })
      .finally(() => {
        if (current === latest.current) setLoading(false)
      })
  }
  useEffect(() => {
    setData(undefined)
    if (doc.id) void refresh()
    return () => {
      latest.current++
    }
  }, [doc.id, doc.data?.updatedAt])
  if (!doc.id)
    return (
      <p className="bx bx-row">
        Save the draft to see where this experiment is used.
      </p>
    )
  const transition = async (state: string) => {
    if (
      !data ||
      !confirm(
        'Apply this change to ' +
          data.usages.length +
          ' page(s): ' +
          data.usages.map((p) => p.title).join(', ') +
          '?',
      )
    )
      return
    setBusy(true)
    try {
      await request(base + '/' + doc.id + '/transition', {
        state,
        winner,
        reason,
        version: doc.data?.updatedAt,
        pages: data.usages.map((p) => String(p.id)).sort(),
      })
      window.location.reload()
    } catch (e) {
      setError(String(e))
      setBusy(false)
    }
  }
  return (
    <section className="bx bx-panel" aria-label="Experiment results">
      <div className="bx-hero">
        <div className="bx-intro">
          <div className="bx-title">
            <h3>Experiment results</h3>
            {data && <StatePill state={data.state} />}
          </div>
          {data && (
            <dl className="bx-facts">
              <div>
                <dt>Conversion goal</dt>
                <dd>{data.goalLabel}</dd>
              </div>
              <div>
                <dt>Used on</dt>
                <dd>
                  {data.usages.length}{' '}
                  {data.usages.length === 1 ? 'page' : 'pages'}
                </dd>
              </div>
            </dl>
          )}
        </div>
        {data && <Allocation variants={data.counts} />}
      </div>
      <div className="bx-body">
        {data?.canManage && <MetricCards counts={data.counts} />}
        {data?.canManage && <React.Suspense fallback={null}>
          {scheduling && <SchedulePanel kind="block" target={doc.id} state={data.state} version={doc.data?.updatedAt} pages={data.usages.map(p=>String(p.id)).sort()} disabled={dirty||busy}/>}
          {advancedStatistics && <AdvancedPanel url={config.routes.api+'/_ab/statistics/block/'+encodeURIComponent(String(doc.id))}/>}
        </React.Suspense>}
        <div className="bx-heading">
          <h4>Variant performance</h4>
          <button
            type="button"
            className="bx-button"
            disabled={loading}
            onClick={() => void refresh()}
          >
            {loading ? 'Refreshing…' : 'Refresh results'}
          </button>
        </div>
        {error && (
          <p className="bx-error" role="alert">
            {error}
          </p>
        )}
        {!data ? (
          <p role="status">
            {loading ? 'Loading results…' : 'Results unavailable.'}
          </p>
        ) : (
          <>
            <div
              className="bx-scroll"
              role="region"
              aria-label="Variant performance table"
              tabIndex={0}
            >
              <table className="bx-table bx-performance">
                <thead>
                  <tr>
                    {[
                      'Variant',
                      'Visitors',
                      'Exposures',
                      'Conversions',
                      'Conversions / exposures',
                      'Converted visitors / visitors',
                      'Preview',
                    ].map((s) => (
                      <th scope="col" key={s}>
                        {s}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.counts.map((v) => (
                    <tr key={v.id}>
                      <td>
                        {v.label}
                        {data.winner === v.id ? ' (winner)' : ''}
                      </td>
                      <td data-label="Visitors">{v.visitors ?? '—'}</td>
                      <td data-label="Exposures">{v.exposures ?? '—'}</td>
                      <td data-label="Conversions">{v.conversions ?? '—'}</td>
                      <td data-label="Conversions / exposures">
                        {rate(v.conversions, v.exposures)}
                      </td>
                      <td data-label="Converted visitors / visitors">
                        {rate(v.convertedVisitors, v.visitors)}
                      </td>
                      <td data-label="Preview">
                        {data.usages
                          .filter((p) => p.preview)
                          .map((p) => (
                            <a
                              key={p.id}
                              href={reviewURL(p.preview!, v.id)}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {p.title}{' '}
                            </a>
                          ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="bx-note">
              A dash means the metric is unavailable or its denominator is zero.
            </p>
            {data.statistics && (
              <details open>
                <summary>Statistical analysis (exploratory)</summary>
                <p className="bx-note">
                  Visitor-level conversion rates; 95% pointwise intervals.
                  The first variant is the control. Repeated looks, multiple comparisons,
                  and delayed conversions are not adjusted. Do not use these intervals
                  as an automatic stopping or winner rule.
                </p>
                {data.statistics.exposureImbalance && (
                  <p role="status">Observed exposure allocation differs from the configured weights.
                    Check assignment, consent and visibility before interpreting results.</p>
                )}
                <div className="bx-scroll" role="region" aria-label="Statistical results" tabIndex={0}>
                  <table className="bx-table">
                    <thead><tr>
                      {['Variant', '95% conversion interval', 'Absolute lift (pp)', '95% lift interval (pp)', 'Relative lift'].map(h =>
                        <th key={h} scope="col">{h}</th>)}
                    </tr></thead>
                    <tbody>
                      {data.statistics.variants.map(v => (
                        <tr key={v.id}>
                          <td>{data.counts.find(c => c.id === v.id)?.label}{v.id === data.statistics?.control ? ' (control)' : ''}</td>
                          <td>{v.interval ? [v.interval.lower, v.interval.upper].map(x => (x * 100).toFixed(2) + '%').join(' to ') : '—'}</td>
                          <td>{v.difference === null ? '—' : (v.difference * 100).toFixed(2)}</td>
                          <td>{v.differenceInterval ? [v.differenceInterval.lower, v.differenceInterval.upper].map(x => (x * 100).toFixed(2)).join(' to ') : '—'}</td>
                          <td>{v.relativeLift === null ? '—' : (v.relativeLift * 100).toFixed(2) + '%'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}
            <div className="bx-pages">
              <strong>Linked pages</strong>
              {data.usages.length ? (
                <ul>
                  {data.usages.map((p) => (
                    <li key={p.id}>{p.title}</li>
                  ))}
                </ul>
              ) : (
                <span>No placements yet</span>
              )}
            </div>
            <Compare pages={data.usages} variants={data.counts} />
            {data.usages
              .filter((p) => p.pageTest || p.otherExperiments)
              .map((p) => (
                <p key={p.id} role="status">
                  Experiment overlap on {p.title}:{' '}
                  {[
                    p.pageTest && 'page-level A/B test',
                    p.otherExperiments &&
                      p.otherExperiments + ' other block experiment(s)',
                  ]
                    .filter(Boolean)
                    .join(', ')}
                  . Configure mutual exclusion or exclude page-test traffic in
                  Audience.
                </p>
              ))}
            {data.breakdown?.length ? (
              <details>
                <summary>Results by page and placement</summary>
                <div
                  className="bx-scroll"
                  tabIndex={0}
                  role="region"
                  aria-label="Placement results table"
                >
                  <table className="bx-table">
                    <thead>
                      <tr>
                        {[
                          'Page',
                          'Placement',
                          'Variant',
                          'Visitors',
                          'Exposures',
                          'Conversions',
                          'Converted visitors / visitors',
                          'Conversions / exposures',
                        ].map((h) => (
                          <th key={h} scope="col">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.breakdown.map((r) => (
                        <tr
                          key={JSON.stringify([
                            r.page,
                            r.occurrence,
                            r.variant,
                          ])}
                        >
                          <td>
                            {data.usages.find((p) => String(p.id) === r.page)
                              ?.title || r.page}
                          </td>
                          <td>{r.occurrence || 'All placements'}</td>
                          <td>
                            {data.counts.find((v) => v.id === r.variant)?.label}
                          </td>
                          <td>{r.visitors}</td>
                          <td>{r.exposures}</td>
                          <td>{r.conversions}</td>
                          <td>{rate(r.convertedVisitors, r.visitors)}</td>
                          <td>{rate(r.conversions, r.exposures)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            ) : null}
            {data.state === 'finished' && data.canManage && (
              <p>
                Live variant:{' '}
                {data.counts.find((v) => v.id === data.servedVariant)?.label}
              </p>
            )}
            {Boolean(data.releases?.length) && (
              <details>
                <summary>Release history</summary>
                <ol>
                  {data.releases?.map((r, i) => (
                    <li key={i}>
                      {r.at} ·{' '}
                      {data.counts.find((v) => v.id === r.previous)?.label} →{' '}
                      {data.counts.find((v) => v.id === r.variant)?.label} ·{' '}
                      {r.reason} (user {r.actor})
                    </li>
                  ))}
                </ol>
              </details>
            )}
            {!data.canManage && (
              <p>Only experiment managers can view these metrics.</p>
            )}
            <fieldset
              className="bx-controls"
              disabled={dirty || busy || !data.canManage}
            >
              <legend>Experiment controls</legend>
              {dirty && (
                <p className="bx-note">
                  Save your changes to use these controls.
                </p>
              )}
              <div className="bx-actions">
                {['draft', 'paused'].includes(data.state) && (
                  <button
                    className="bx-button bx-primary"
                    type="button"
                    onClick={() => void transition('active')}
                  >
                    Activate
                  </button>
                )}
                {data.state === 'active' && (
                  <button
                    className="bx-button"
                    type="button"
                    onClick={() => void transition('paused')}
                  >
                    Pause
                  </button>
                )}
                {['active', 'paused'].includes(data.state) && (
                  <>
                    <label>
                      Winner
                      <select
                        aria-label="Winner"
                        value={winner}
                        onChange={(e) => setWinner(e.target.value)}
                      >
                        <option value="">Select a winner</option>
                        {data.counts.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      className="bx-button bx-primary"
                      type="button"
                      disabled={!winner}
                      onClick={() => void transition('finished')}
                    >
                      Finish and choose winner
                    </button>
                  </>
                )}
                {data.state === 'finished' && data.canManage && (
                  <>
                    <label>
                      Restore variant{' '}
                      <select
                        value={winner}
                        onChange={(e) => setWinner(e.target.value)}
                      >
                        <option value="">Choose a variant</option>
                        {data.counts
                          .filter((v) => v.id !== data.servedVariant)
                          .map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.label}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label>
                      Reason{' '}
                      <input
                        maxLength={500}
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                      />
                    </label>
                    <button
                      className="bx-button bx-primary"
                      type="button"
                      disabled={!winner || !reason.trim()}
                      onClick={() => void transition('rollback')}
                    >
                      Roll back release
                    </button>
                  </>
                )}
              </div>
            </fieldset>
          </>
        )}
      </div>
    </section>
  )
}


type PageVariantReport = {
  original: { id: string | number; title: string }
  variants: { id: string | number; title: string; slug: string; status: string; weight: number; liveWeight: number }[]
  controlWeight: number
}

export function PageVariants({ collection }: { collection: string }) {
  const doc = useDocumentInfo()
  const dirty = useFormModified()
  const { config } = useConfig()
  const base = config.routes.api + '/_ab'
  const admin = config.routes.admin + '/collections/' + encodeURIComponent(collection) + '/'
  const [data, setData] = useState<PageVariantReport>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let keep = true
    setData(undefined)
    setError('')
    setLoading(true)
    if (doc.id) {
      request(base + '/variants/' + encodeURIComponent(String(doc.id)))
        .then(value => { if (keep) setData(value) })
        .catch(e => { if (keep) setError(String(e)) })
        .finally(() => { if (keep) setLoading(false) })
    } else {
      setLoading(false)
    }
    return () => { keep = false }
  }, [base, doc.id, doc.data?.updatedAt])

  if (!doc.id) return (
    <section className="bx bx-page-panel bx-page-empty">
      <span className="bx-page-icon" aria-hidden="true">↗</span>
      <div><h3>Page variants</h3><p className="bx-note">Save this page before creating or managing variants.</p></div>
    </section>
  )

  const isOriginal = data && String(data.original.id) === String(doc.id)
  const liveVariants = data?.variants.filter(v => v.liveWeight > 0) || []
  const assigned = data ? data.variants.reduce((sum, v) => sum + v.liveWeight, data.controlWeight) : 0
  const createVariant = async () => {
    setBusy(true)
    setError('')
    try {
      const variant = await request(base + '/duplicate', { collectionSlug: collection, docId: doc.id })
      window.location.assign(admin + variant.id)
    } catch (e) {
      setError(String(e))
      setBusy(false)
    }
  }

  return (
    <section className="bx bx-panel bx-page-panel" aria-label="Page experiments">
      <header className="bx-page-header">
        <div className="bx-page-heading">
          <span className="bx-page-icon" aria-hidden="true">↗</span>
          <div>
            <span className="bx-page-eyebrow">EXPERIMENTATION</span>
            <h3>Page variants</h3>
            <p>Compare complete page experiences without changing your canonical URL.</p>
          </div>
        </div>
        {isOriginal && (
          <button type="button" className="bx-button bx-primary bx-page-create"
            disabled={dirty || busy} onClick={() => void createVariant()}>
            <span aria-hidden="true">{busy ? '…' : '+'}</span>
            {busy ? 'Creating variant…' : 'Create variant'}
          </button>
        )}
      </header>

      {error && <p className="bx-page-alert" role="alert">{error}</p>}
      {dirty && <p className="bx-page-hint">Save your page changes before creating a variant.</p>}

      {loading && (
        <div className="bx-page-loading" role="status">
          <span className="bx-page-skeleton" /><span className="bx-page-skeleton" /><span className="bx-page-skeleton" />
          <span className="bx-note">Loading page variants…</span>
        </div>
      )}

      {!loading && data && (
        <>
          <div className="bx-page-original">
            <div className="bx-page-original-copy">
              <span className="bx-page-label">ORIGINAL PAGE</span>
              <a href={admin + data.original.id}>{data.original.title}</a>
            </div>
            <div className="bx-page-original-stat">
              <strong>{data.controlWeight}%</strong>
              <span>Control traffic</span>
            </div>
          </div>

          <div className="bx-page-overview">
            <div className="bx-page-stat">
              <span className="bx-page-stat-label">Total variants</span>
              <strong>{data.variants.length}</strong>
              <small>Including drafts</small>
            </div>
            <div className="bx-page-stat">
              <span className="bx-page-stat-label">Receiving traffic</span>
              <strong>{liveVariants.length}</strong>
              <small>Published variants</small>
            </div>
            <div className="bx-page-stat">
              <span className="bx-page-stat-label">Traffic assigned</span>
              <strong>{assigned.toFixed(1)}%</strong>
              <small>{Math.max(0, 100 - assigned).toFixed(1)}% unallocated</small>
            </div>
          </div>

          <div className="bx-page-section">
            <div className="bx-page-section-heading">
              <div><h4>Traffic distribution</h4><p>Live allocation across the original and published variants.</p></div>
              <span className="bx-page-total">{assigned.toFixed(1)} / 100%</span>
            </div>
            <div className="bx-page-distribution" role="img" aria-label={'Control ' + data.controlWeight + ' percent; ' + liveVariants.map(v => v.title + ' ' + v.liveWeight + ' percent').join('; ')}>
              <span data-tone="0" style={{ width: data.controlWeight + '%' }} />
              {liveVariants.map((v, i) => <span key={v.id} data-tone={(i + 1) % 4} style={{ width: v.liveWeight + '%' }} />)}
            </div>
            <div className="bx-page-legend">
              <span><i data-tone="0" />Original <b>{data.controlWeight}%</b></span>
              {liveVariants.map((v, i) => <span key={v.id}><i data-tone={(i + 1) % 4} />{v.title} <b>{v.liveWeight}%</b></span>)}
            </div>
          </div>

          <div className="bx-page-section">
            <div className="bx-page-section-heading">
              <div><h4>Variants</h4><p>Open a variant to edit its content and saved traffic weight.</p></div>
              <span className="bx-page-count">{data.variants.length} total</span>
            </div>
            {data.variants.length ? (
              <div className="bx-page-variant-list">
                {data.variants.map((variant, i) => (
                  <a className="bx-page-variant" href={admin + variant.id} key={variant.id}>
                    <span className="bx-page-variant-mark" data-tone={(i + 1) % 4}>{String.fromCharCode(66 + (i % 25))}</span>
                    <span className="bx-page-variant-main">
                      <strong>{variant.title}</strong>
                      <small>/{variant.slug}</small>
                    </span>
                    <span className="bx-page-variant-status">
                      <StatePill state={variant.status} />
                      {variant.liveWeight > 0 && <small>{variant.liveWeight}% live</small>}
                    </span>
                    <span className="bx-page-variant-weight">
                      <strong>{variant.weight}%</strong>
                      <small>Saved weight</small>
                    </span>
                    <span className="bx-page-variant-arrow" aria-hidden="true">↗</span>
                  </a>
                ))}
              </div>
            ) : (
              <div className="bx-page-empty-inline">
                <span className="bx-page-empty-icon" aria-hidden="true">＋</span>
                <strong>No variants yet</strong>
                <p>{isOriginal ? 'Use “Create variant” above to test a different page experience.' : 'There are no other variants linked to this original page yet.'}</p>
              </div>
            )}
          </div>
          {!isOriginal && <p className="bx-page-hint">This is a variant page. Manage traffic from its original page.</p>}
        </>
      )}
    </section>
  )
}


type PageRunAdmin = {
  id: string
  tenant?: string
  goal: string
  control: string
  state: 'active' | 'paused' | 'finished'
  winner: string | null
  variants: { id: string; pageID: string; path: string; weight: number }[]
  windowDays?: number
}
type PageRunAdminPage = {
  isOriginal: boolean
  historical?: boolean
  published: boolean
  root: { id: string | number; title: string }
  run: PageRunAdmin | null
  revision: number | null
}
type PageRunAdminResults = {
  counts: { id: string; label: string; weight: number; exposures: number; conversions: number; visitors: number; convertedVisitors: number }[]
  statistics?: { variants: { id: string; rate: number | null; interval: { lower: number; upper: number } | null; difference: number | null; differenceInterval: { lower: number; upper: number } | null; relativeLift: number | null }[] } | null
}

export function PageRunPanel({ collection, goals, scheduling, advancedStatistics }: PanelOptions & {
  collection: string
  goals: import('./options.js').ConversionGoal[]
}) {
  const doc = useDocumentInfo()
  const dirty = useFormModified()
  const { config } = useConfig()
  const api = config.routes.api
  const admin = config.routes.admin + '/collections/' + encodeURIComponent(collection) + '/'
  const [data, setData] = useState<PageRunAdminPage>()
  const [variants, setVariants] = useState<PageVariantReport>()
  const [results, setResults] = useState<PageRunAdminResults>()
  const [goal, setGoal] = useState(goals[0]?.value || '')
  const selectedGoal = goals.find(g => g.value === goal)
  const [windowDays, setWindowDays] = useState(7)
  const [winner, setWinner] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = async (keep?: () => boolean) => {
    if (!doc.id) return
    const next = await request(api + '/page-runs/by-page/' + encodeURIComponent(String(doc.id)))
    if (keep && !keep()) return
    const requestedRun = new URLSearchParams(window.location.search).get('abRun')
    if (requestedRun && requestedRun !== next.run?.id) {
      const prior = await request(api + '/page-runs/' + encodeURIComponent(requestedRun))
      if (keep && !keep()) return
      if (prior.run.control !== String(next.root.id) || prior.run.state !== 'finished')
        throw Error('This run does not belong to the selected page.')
      next.run = prior.run
      next.historical = true
    }
    setData(next)
    setVariants(undefined)
    setResults(undefined)
    if (next.run) {
      const report = await request(api + '/page-runs/' + encodeURIComponent(next.run.id) + '/results')
      if (keep && !keep()) return
      setResults(report)
      setWinner(next.run.winner || next.run.variants.find((v: PageRunAdmin['variants'][number]) => v.id === next.run?.control)?.id || next.run.variants[0]?.id || '')
    }
    if (!next.historical && next.isOriginal && next.published && (!next.run || next.run.state === 'finished')) {
      const available = await request(api + '/_ab/variants/' + encodeURIComponent(String(next.root.id)))
      if (keep && !keep()) return
      setVariants(available)
    }
  }

  const refresh = async () => {
    setLoading(true)
    setError('')
    setData(undefined)
    setResults(undefined)
    try { await load() }
    catch (e) { setError(String(e)) }
    finally { setLoading(false) }
  }

  useEffect(() => {
    let keep = true
    setData(undefined)
    setVariants(undefined)
    setResults(undefined)
    setError('')
    setLoading(true)
    if (doc.id) {
      load(() => keep)
        .catch(e => { if (keep) setError(String(e)) })
        .finally(() => { if (keep) setLoading(false) })
    } else {
      setLoading(false)
    }
    return () => { keep = false }
  }, [api, doc.id, doc.data?.updatedAt])

  const action = async (type: 'pause' | 'resume' | 'finish') => {
    if (!data?.run || data.revision == null) return
    if (type === 'finish' && !confirm('Release the selected winner to all visitors?')) return
    setBusy(true)
    setError('')
    try {
      await request(api + '/page-runs/' + encodeURIComponent(data.run.id) + '/transition', {
        revision: data.revision, type, ...(type === 'finish' ? { winner } : {}),
      })
      await load()
    } catch (e) { setError(String(e)) }
    finally { setBusy(false) }
  }

  const start = async () => {
    if (!variants || !data?.isOriginal || dirty) return
    const allocations = [
      { pageID: variants.original.id, weight: Number(variants.controlWeight) },
      ...variants.variants
        .filter(v => Number(v.liveWeight) > 0)
        .map(v => ({ pageID: v.id, weight: Number(v.liveWeight) })),
    ]
    const total = allocations.reduce((n, v) => n + v.weight, 0)
    if (allocations.length < 2 || Math.abs(total - 100) > 1e-9) {
      setError('Publish at least one variant and allocate exactly 100% of traffic.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await request(api + '/page-runs/start', {
        root: variants.original.id, goal, windowDays, variants: allocations,
      })
      // A dashboard link may have pinned the previous run in this tab.
      const url = new URL(window.location.href)
      if (url.searchParams.has('abRun')) {
        url.searchParams.delete('abRun')
        window.history.replaceState(window.history.state, '', url)
      }
      await load()
    } catch (e) { setError(String(e)) }
    finally { setBusy(false) }
  }

  if (!doc.id) return (
    <section className="bx bx-page-panel bx-page-empty">
      <span className="bx-page-icon" aria-hidden="true">◎</span>
      <div><h3>Page experiment runs</h3><p className="bx-note">Save the page before configuring an experiment.</p></div>
    </section>
  )

  const counts = results?.counts || []
  const assignedVariants = data?.run?.variants || []
  const getLabel = (id: string) => {
    if (id === data?.run?.control) return 'Control'
    const index = assignedVariants.findIndex(v => v.id === id)
    return index > 0 ? 'Variant ' + String.fromCharCode(65 + index) : counts.find(v => v.id === id)?.label || 'Variant'
  }
  const renderDistribution = (items: { id: string; weight: number }[]) => (
    <div className="bx-page-distribution" role="img" aria-label={items.map(v => getLabel(v.id) + ' ' + v.weight + '%').join('; ')}>
      {items.map((v, i) => <span key={v.id} data-tone={i % 4} style={{ width: v.weight + '%' }} />)}
    </div>
  )

  return (
    <section id="bx-page-runs" className="bx bx-panel bx-page-panel bx-run-panel" aria-label="Page experiment runs">
      <header className="bx-page-header">
        <div className="bx-page-heading">
          <span className="bx-page-icon" aria-hidden="true">◎</span>
          <div>
            <span className="bx-page-eyebrow">FULL-PAGE TESTING</span>
            <h3>Experiment runs</h3>
            <p>Snapshot traffic, measure outcomes and release a winning experience.</p>
          </div>
        </div>
        <div className="bx-page-header-actions">
          {data?.run && <StatePill state={data.run.state} />}
          <button type="button" className="bx-page-icon-button" onClick={() => void refresh()}
            disabled={loading || busy} aria-label="Refresh experiment results" title="Refresh">
            {loading ? '…' : '↻'}
          </button>
        </div>
      </header>

      <div className="bx-page-content">
        {error && <p className="bx-page-alert" role="alert">{error}</p>}
        {loading && !data && (
          <div className="bx-page-loading" role="status">
            <span className="bx-page-skeleton" /><span className="bx-page-skeleton" /><span className="bx-page-skeleton" />
            <span className="bx-note">Loading experiment data…</span>
          </div>
        )}

        {data && !data.isOriginal && (
          <div className="bx-page-callout">
            <span className="bx-page-callout-icon" aria-hidden="true">↗</span>
            <div><strong>This page is a variant</strong><p>Manage the experiment from its original page.</p></div>
            <a href={admin + data.root.id}>Open {data.root.title} <span aria-hidden="true">→</span></a>
          </div>
        )}

        {data?.isOriginal && !data.published && (
          <div className="bx-page-callout">
            <span className="bx-page-callout-icon" aria-hidden="true">i</span>
            <div><strong>Publish the original page first</strong><p>Page runs use published page versions so visitors receive a consistent experience.</p></div>
          </div>
        )}

        {data?.isOriginal && data.published && <React.Suspense fallback={null}>
          {scheduling && !data.historical && <SchedulePanel kind="page" target={data.root.id} state={data.run?.state} runID={data.run?.id} revision={data.revision} goal={goal} windowDays={windowDays} allocation={variants} disabled={dirty||busy}/>}
          {advancedStatistics && data.run && <AdvancedPanel key={data.run.id} url={api+'/_ab/statistics/page/'+encodeURIComponent(data.run.id)}/>}
        </React.Suspense>}
        {data?.run && (
          <>
            <div className="bx-page-run-overview">
              <div>
                <span className="bx-page-eyebrow">{data.historical ? 'PAST RUN' : 'CURRENT RUN'}</span>
                {data.historical && <a href={admin + encodeURIComponent(String(data.root.id)) + '#bx-page-runs'}>View current run</a>}
                <h4>{data.run.state === 'active' ? 'Collecting results' : data.run.state === 'paused' ? 'Traffic paused' : 'Winner released'}</h4>
                <p>{goals.find(g => g.value === data.run?.goal)?.label || data.run.goal} <span>·</span> {data.run.windowDays || 7}-day attribution window</p>
              </div>
              <div className="bx-page-run-id">
                <span>RUN ID</span>
                <code>{data.run.id.slice(0, 8)}</code>
              </div>
            </div>

            <MetricCards counts={counts} page />

            <div className="bx-page-section">
              <div className="bx-page-section-heading">
                <div><h4>Traffic allocation</h4><p>These percentages are locked for this run.</p></div>
                <span className="bx-page-count">{assignedVariants.length} variants</span>
              </div>
              {renderDistribution(assignedVariants)}
              <div className="bx-page-legend">
                {assignedVariants.map((v, i) => (
                  <span key={v.id}><i data-tone={i % 4} />{getLabel(v.id)} <b>{v.weight}%</b></span>
                ))}
              </div>
            </div>

            <div className="bx-page-section">
              <div className="bx-page-section-heading">
                <div><h4>Performance</h4><p>Visitor-level conversion results for each page.</p></div>
                <span className="bx-page-count">{counts.length} variants</span>
              </div>
              {results ? (
                <div className="bx-page-performance-list">
                  {counts.map((variant, i) => {
                    const stats = results.statistics?.variants.find(v => v.id === variant.id)
                    const rateValue = stats?.rate == null ? null : stats.rate * 100
                    const lift = stats?.relativeLift == null ? null : stats.relativeLift * 100
                    const absoluteLift = stats?.difference == null ? null : stats.difference * 100
                    const interval = stats?.interval
                    const liftInterval = stats?.differenceInterval
                    return (
                      <article className="bx-page-performance" key={variant.id}>
                        <div className="bx-page-performance-top">
                          <div className="bx-page-variant-identity">
                            <span className="bx-page-variant-mark" data-tone={i % 4}>{variant.id === data.run?.control ? 'A' : String.fromCharCode(66 + ((i - 1 + 26) % 26))}</span>
                            <div><strong>{getLabel(variant.id)}</strong><small>{assignedVariants.find(v => v.id === variant.id)?.path || (variant.id === data.run?.control ? 'Baseline' : 'Page variant')}</small></div>
                          </div>
                          <span className="bx-page-performance-weight">{variant.weight}% traffic</span>
                        </div>
                        <div className="bx-page-performance-stats">
                          <div><span>Visitors</span><strong>{variant.visitors?.toLocaleString() ?? '—'}</strong></div>
                          <div><span>Exposures</span><strong>{variant.exposures?.toLocaleString() ?? '—'}</strong></div>
                          <div><span>Converted visitors</span><strong>{variant.convertedVisitors?.toLocaleString() ?? '—'}</strong></div>
                          <div><span>Conversion rate</span><strong>{rateValue == null ? '—' : rateValue.toFixed(2) + '%'}</strong></div>
                          <div><span>Absolute lift</span><strong className={absoluteLift != null && absoluteLift > 0 ? 'is-positive' : absoluteLift != null && absoluteLift < 0 ? 'is-negative' : ''}>{absoluteLift == null ? '—' : (absoluteLift > 0 ? '+' : '') + absoluteLift.toFixed(2) + ' pp'}</strong></div>
                          <div><span>Relative lift</span><strong className={lift != null && lift > 0 ? 'is-positive' : lift != null && lift < 0 ? 'is-negative' : ''}>{lift == null ? '—' : (lift > 0 ? '+' : '') + lift.toFixed(2) + '%'}</strong></div>
                        </div>
                        {(interval || liftInterval) && <p className="bx-page-interval">
                          {interval && <>95% conversion interval: {(interval.lower * 100).toFixed(2)}% – {(interval.upper * 100).toFixed(2)}%</>}
                          {interval && liftInterval && ' · '}
                          {liftInterval && <>95% lift interval: {(liftInterval.lower * 100).toFixed(2)} to {(liftInterval.upper * 100).toFixed(2)} pp</>}
                        </p>}
                      </article>
                    )
                  })}
                  <p className="bx-page-disclaimer">Exploratory visitor-level estimates with pointwise 95% intervals. Repeated looks and multiple comparisons are not adjusted; do not use these estimates as an automatic winner rule.</p>
                </div>
              ) : (
                <p className="bx-note" role="status">{loading ? 'Loading results…' : 'Results unavailable.'}</p>
              )}
            </div>

            {data.run.state !== 'finished' ? (
              <div className="bx-page-controls">
                <div><span className="bx-page-eyebrow">RUN CONTROLS</span><h4>Manage traffic</h4><p>Changes apply to new page requests.</p></div>
                <div className="bx-page-control-actions">
                  {data.run.state === 'active'
                    ? <button type="button" className="bx-button" disabled={busy} onClick={() => void action('pause')}>{busy ? 'Working…' : 'Pause run'}</button>
                    : <button type="button" className="bx-button" disabled={busy} onClick={() => void action('resume')}>{busy ? 'Working…' : 'Resume run'}</button>}
                  <label className="bx-page-field">
                    <span>Winning page</span>
                    <select value={winner} onChange={e => setWinner(e.target.value)}>
                      {data.run.variants.map(v => <option key={v.id} value={v.id}>{getLabel(v.id)}</option>)}
                    </select>
                  </label>
                  <button type="button" className="bx-button bx-primary" disabled={busy || !winner} onClick={() => void action('finish')}>
                    Finish &amp; release winner
                  </button>
                </div>
              </div>
            ) : (
              <div className="bx-page-winner">
                <span className="bx-page-winner-icon" aria-hidden="true">✓</span>
                <div><strong>Winner released</strong><p>{getLabel(data.run.winner || '')} {data.historical ? 'won this run.' : 'is now serving all visitors.'}</p></div>
              </div>
            )}
          </>
        )}

        {data?.isOriginal && data.published && (!data.run || data.run.state === 'finished') && variants && (
          <div className="bx-page-setup">
            <div className="bx-page-section-heading">
              <div><span className="bx-page-eyebrow">NEW EXPERIMENT</span><h4>{data.run ? 'Start another run' : 'Configure your first run'}</h4><p>Choose the conversion goal and lock in the current published traffic split.</p></div>
            </div>
            <div className="bx-page-form-grid">
              <label className="bx-page-field">
                <span>Conversion goal</span>
                <select value={goal} onChange={e => setGoal(e.target.value)}>
                  {goals.map(g => <option key={g.value} value={g.value}>{g.label} — {g.source === 'business' ? 'Server-confirmed' : 'Click'}</option>)}
                </select>
              </label>
              <label className="bx-page-field">
                <span>Attribution window</span>
                <select value={windowDays} onChange={e => setWindowDays(Number(e.target.value))}>
                  {[1, 7, 14, 30, 90].map(days => <option key={days} value={days}>{days} days</option>)}
                </select>
              </label>
            </div>
            {selectedGoal?.description && <p className="bx-page-hint">{selectedGoal.description}</p>}
            {selectedGoal?.source === 'business' && (
              <p className="bx-page-hint">Your server must call <code>recordPageBusinessGoal</code> after the action succeeds. Clicks do not count.</p>
            )}
            <div className="bx-page-setup-allocation">
              <div><span>Control</span><strong>{variants.controlWeight}%</strong></div>
              {variants.variants.filter(v => v.liveWeight > 0).map(v => <div key={v.id}><span>{v.title}</span><strong>{v.liveWeight}%</strong></div>)}
            </div>
            {dirty && <p className="bx-page-hint">Save the page before starting a run.</p>}
            {variants.variants.every(v => v.liveWeight <= 0) && <p className="bx-page-hint">Publish at least one variant and assign it a traffic percentage before starting.</p>}
            <div className="bx-page-setup-footer">
              <span className="bx-note">Allocation is snapshotted and cannot be edited after launch.</span>
              <button type="button" className="bx-button bx-primary" disabled={busy || dirty || !goal || variants.variants.every(v => v.liveWeight <= 0)} onClick={() => void start()}>
                {busy ? 'Starting…' : data.run ? 'Start new run' : 'Start experiment'}
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
