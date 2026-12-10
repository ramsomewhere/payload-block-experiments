'use client'
import React, { useState } from 'react'
import {
  dashboardList,
  dashboardURL,
  metricTotals,
  states,
  type DashboardRow,
  type Status,
} from './dashboard-model.js'

export function StatePill({ state }: { state: string }) {
  return (
    <span className="bx-state" data-state={state}>
      {state}
    </span>
  )
}

type Props = {
  admin: string
  rows?: DashboardRow[]
  error?: string
  loading: boolean
  refresh: () => void
}

const perPage = 8
const filters: Status[] = ['all', ...states]

export function DashboardView({ admin, rows, error, loading, refresh }: Props) {
  const [status, setStatus] = useState<Status>('all')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const matches = dashboardList(rows || [], status, query)
  const index = Math.min(
    page,
    Math.max(0, Math.ceil(matches.length / perPage) - 1),
  )
  const start = index * perPage
  const visible = matches.slice(start, start + perPage)
  const dates = new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
  return (
    <section
      className="bx bx-panel bx-dashboard"
      aria-label="Experiments"
      aria-busy={loading}
    >
      <header className="bx-heading">
        <h2>Experiments</h2>
        <button
          className="bx-button"
          type="button"
          disabled={loading}
          onClick={refresh}
        >
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </header>
      {error && (
        <p role="alert" className="bx-error">
          {error}
        </p>
      )}
      {rows && (
        <>
          <div className="bx-dashboard-tools">
            <div
              className="bx-dashboard-filters"
              role="group"
              aria-label="Filter experiments by status"
            >
              {filters.map((value) => {
                const count =
                  value === 'all'
                    ? rows.length
                    : rows.filter((row) => row.state === value).length
                const label = value.charAt(0).toUpperCase() + value.slice(1)
                return (
                  <button
                    key={value}
                    type="button"
                    aria-label={label + ', ' + count}
                    aria-pressed={status === value}
                    onClick={() => {
                      setStatus(value)
                      setPage(0)
                    }}
                  >
                    {label} <strong>{count}</strong>
                  </button>
                )
              })}
            </div>
            <input
              type="search"
              aria-label="Search experiments"
              placeholder="Search by name or goal"
              value={query}
              onChange={(event) => {
                setQuery(event.currentTarget.value)
                setPage(0)
              }}
            />
          </div>
          {matches.length ? (
            <>
              <ul className="bx-dashboard-list">
                {visible.map((row) => (
                  <li key={row.kind + ':' + row.id}>
                    <a href={dashboardURL(admin, row)}>
                      <span className="bx-dashboard-name">
                        <strong>{row.name}</strong>
                        <small>
                          {row.kind === 'page'
                            ? 'Page run · ' + row.id.slice(0, 8)
                            : 'Block experiment'}
                        </small>
                      </span>
                      <span className="bx-dashboard-goal">
                        <small>Conversion goal</small>
                        {row.goalLabel}
                      </span>
                      <StatePill state={row.state} />
                      <time dateTime={row.updatedAt}>
                        <small>Updated</small>
                        {dates.format(new Date(row.updatedAt))}
                      </time>
                      <span className="bx-dashboard-arrow" aria-hidden="true">
                        →
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
              <footer className="bx-heading">
                <span role="status" className="bx-note">
                  Showing {start + 1}–{start + visible.length} of{' '}
                  {matches.length}
                </span>
                {matches.length > perPage && (
                  <div className="bx-actions">
                    <button
                      className="bx-button"
                      type="button"
                      disabled={!index}
                      onClick={() => setPage(index - 1)}
                    >
                      Previous
                    </button>
                    <button
                      className="bx-button"
                      type="button"
                      disabled={start + perPage >= matches.length}
                      onClick={() => setPage(index + 1)}
                    >
                      Next
                    </button>
                  </div>
                )}
              </footer>
            </>
          ) : (
            <div className="bx-page-empty-inline" role="status">
              {rows.length ? (
                <>
                  <strong>No matching experiments</strong>
                  <button
                    type="button"
                    className="bx-button"
                    onClick={() => {
                      setQuery('')
                      setStatus('all')
                      setPage(0)
                    }}
                  >
                    Clear filters
                  </button>
                </>
              ) : (
                <>
                  <strong>No experiments to display</strong>
                  <p>Experiments you can access will appear here.</p>
                </>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}

export function MetricCards({
  counts,
  page,
}: {
  counts: Parameters<typeof metricTotals>[0]
  page?: boolean
}) {
  const totals = metricTotals(counts)
  if (!totals) return null
  const card = page ? 'bx-page-metric' : undefined
  return (
    <div
      className={page ? 'bx-page-metrics' : 'bx-kpis'}
      aria-label="Experiment summary"
    >
      <div className={card}>
        <span>Exposed visitors</span>
        <strong>{totals.visitors.toLocaleString()}</strong>
        <small>Unique within each variant</small>
      </div>
      <div className={card}>
        <span>Exposures</span>
        <strong>{totals.exposures.toLocaleString()}</strong>
        <small>Visible impressions</small>
      </div>
      <div className={card}>
        <span>Converted visitors</span>
        <strong>{totals.convertedVisitors.toLocaleString()}</strong>
        <small>{totals.conversions.toLocaleString()} conversion events</small>
      </div>
      <div
        className={page ? 'bx-page-metric bx-page-metric-accent' : undefined}
      >
        <span>Visitor conversion rate</span>
        <strong>{totals.rate}</strong>
        <small>Converted / exposed visitors</small>
      </div>
    </div>
  )
}
