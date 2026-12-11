'use client'

import React, { useEffect, useState } from 'react'
import { analyzeReport, samplePlan, type AdvancedReport, type Dimension } from './advanced-math.js'

const integer = (n: number) => n.toLocaleString()
function hundredths(fraction: number) {
  const value = fraction * 100
  return value !== 0 && Math.abs(value) < 1
    ? String(Number(value.toPrecision(4)))
    : value.toFixed(2)
}
const percent = (p: number | null) => (p === null ? '—' : hundredths(p) + '%')
const points = (delta: number) => (delta > 0 ? '+' : '') + hundredths(delta)
function pLabel(p: number) {
  if (p < 0.0001) return '< 0.0001'
  if (p > 0.01 && p < 0.01005) return '> 0.01'
  return '= ' + p.toFixed(4)
}
const states = {
  blocked: 'Review data quality',
  collecting: 'Waiting for more data',
  signal: 'Evidence of a difference',
  inconclusive: 'No clear difference yet',
}
const directions = {
  higher: 'Higher than control',
  lower: 'Lower than control',
  uncertain: 'Inconclusive',
}

function Planner({ report, empty }: { report: AdvancedReport; empty: boolean }) {
  const other = report.variants[1]
  const [inputs, setInputs] = useState({
    baseline: '10',
    mde: '2',
    alpha: '5',
    power: '80',
    perDay: '1000',
    share: String(
      report.variants.length === 2 && other?.weight > 0 && other.weight < 100 ? other.weight : 50,
    ),
  })
  const labels = {
    baseline: 'Baseline rate (%)',
    mde: 'Minimum increase (pp)',
    alpha: 'Alpha (%)',
    power: 'Power (%)',
    share: 'Variant traffic (%)',
    perDay: 'New assignments per day',
  }
  let estimate, error
  try {
    estimate = samplePlan({
      baseline: Number(inputs.baseline) / 100,
      mde: Number(inputs.mde) / 100,
      alpha: Number(inputs.alpha) / 100,
      power: Number(inputs.power) / 100,
      variantShare: Number(inputs.share) / 100,
      perDay: Number(inputs.perDay),
      windowDays: report.windowDays,
    })
  } catch (e) {
    error = (e as Error).message
  }
  return (
    <details open={empty} className="bx-adv-planner">
      <summary>Sample size and duration</summary>
      <p className="bx-note">
        Plan a two-arm test with a fixed end date. Edit the example assumptions below. A 2
        percentage point increase takes a 10% baseline to 12%.
      </p>
      <div className="bx-adv-fields">
        {(Object.keys(labels) as (keyof typeof labels)[]).map((key) => (
          <label key={key}>
            {labels[key]}
            <input
              type="number"
              inputMode={key === 'perDay' ? 'numeric' : 'decimal'}
              step="any"
              value={inputs[key]}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.preventDefault()
              }}
              onChange={(e) => setInputs({ ...inputs, [key]: e.currentTarget.value })}
            />
          </label>
        ))}
      </div>
      <div role="status" aria-live="polite">
        {estimate ? (
          <>
            <div className="bx-adv-plan">
              <div>
                <strong>{integer(estimate.total)} assignments</strong>
                <span>
                  {integer(estimate.control)} control · {integer(estimate.variant)} variant
                </span>
              </div>
              <div>
                <strong>About {integer(estimate.days)} days</strong>
                <span>
                  {integer(estimate.enrollmentDays)} to enroll + {report.windowDays} for follow-up
                </span>
              </div>
            </div>
            {estimate.sparse && (
              <p className="bx-error">
                Some expected counts are below 10. The normal approximation may be inaccurate.
              </p>
            )}
          </>
        ) : (
          <p className="bx-error">{error}</p>
        )}
      </div>
      <p className="bx-note">
        This two-sided estimate assumes steady traffic. The sequential analysis can require more
        data. These settings only affect the calculator.
      </p>
    </details>
  )
}

type Day = { date: string; assigned: number; convertedVisitors: number }
function Trend({ days, conversions }: { days: Day[]; conversions?: boolean }) {
  const label = conversions ? 'Conversion rate so far' : 'New assignments'
  const values = days.map((day) =>
    conversions ? day.convertedVisitors / day.assigned : day.assigned,
  )
  const peak = Math.max(...values)
  const format = conversions ? percent : integer
  return (
    <div className="bx-adv-trend">
      <div className="bx-heading">
        <strong>{label}</strong>
        <small>Peak {format(peak)}</small>
      </div>
      <div className="bx-adv-bars" aria-hidden="true" data-rate={Boolean(conversions)}>
        {days.map((day, i) => (
          <span
            key={day.date}
            title={day.date + ' · ' + format(values[i])}
            style={{ height: (peak ? (100 * values[i]) / peak : 0) + '%' }}
          />
        ))}
      </div>
      <div className="bx-heading">
        <small>{days[0].date}</small>
        {days.length > 1 && <small>{days[days.length - 1].date}</small>}
      </div>
    </div>
  )
}

function Cohorts({ report }: { report: AdvancedReport }) {
  const [selected, setSelected] = useState('')
  const [dimension, setDimension] = useState<Dimension>('device')
  const [showAll, setShowAll] = useState(false)
  const names = new Map(report.variants.map((v) => [v.id, v.label]))
  const grouped = new Map<string, Day>()
  for (const row of report.daily) {
    if ((selected && row.variant !== selected) || !row.assigned) continue
    const day = grouped.get(row.date) ?? { date: row.date, assigned: 0, convertedVisitors: 0 }
    day.assigned += row.assigned
    day.convertedVisitors += row.convertedVisitors
    grouped.set(row.date, day)
  }
  const days = [...grouped.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-28)
  const segments = report.segments
    .filter((row) => row.dimension === dimension && (!selected || row.variant === selected))
    .sort((a, b) => a.value.localeCompare(b.value) || a.variant.localeCompare(b.variant))
  return (
    <section className="bx-adv-section" aria-label="Exploratory breakdowns">
      <div className="bx-heading">
        <h4>Exploratory breakdowns</h4>
        <select
          aria-label="Variant for breakdowns"
          value={selected}
          onChange={(e) => {
            setSelected(e.currentTarget.value)
            setShowAll(false)
          }}
        >
          <option value="">All variants</option>
          {report.variants.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
            </option>
          ))}
        </select>
      </div>
      <p className="bx-note">
        Grouped by first assignment, including visitors still in follow-up. Recent conversion rates
        may rise. Use these patterns to generate hypotheses.
      </p>
      {days.length ? (
        <>
          <strong>
            Daily cohorts · last {days.length} recorded {days.length === 1 ? 'day' : 'days'} (UTC)
          </strong>
          <div className="bx-adv-charts">
            <Trend days={days} />
            <Trend days={days} conversions />
          </div>
          <details>
            <summary>Daily values</summary>
            <div className="bx-scroll" role="region" aria-label="Daily cohort results" tabIndex={0}>
              <table className="bx-table">
                <thead>
                  <tr>
                    {['Date', 'Assigned', 'Converted', 'Rate'].map((h) => (
                      <th key={h} scope="col">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {days.map((day) => (
                    <tr key={day.date}>
                      <td>{day.date}</td>
                      <td>{integer(day.assigned)}</td>
                      <td>{integer(day.convertedVisitors)}</td>
                      <td>{percent(day.convertedVisitors / day.assigned)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      ) : (
        <p className="bx-note">No daily cohorts available.</p>
      )}
      <div className="bx-heading">
        <strong>Segments</strong>
        <select
          aria-label="Segment dimension"
          value={dimension}
          onChange={(e) => {
            setDimension(e.currentTarget.value as Dimension)
            setShowAll(false)
          }}
        >
          <option value="device">Device</option>
          <option value="campaign">Campaign</option>
          <option value="locale">Locale</option>
        </select>
      </div>
      {segments.length ? (
        <>
          <div className="bx-scroll" role="region" aria-label="Segment results" tabIndex={0}>
            <table className="bx-table">
              <thead>
                <tr>
                  {['Segment', 'Variant', 'Assigned', 'Converted', 'Rate'].map((h) => (
                    <th key={h} scope="col">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(showAll ? segments : segments.slice(0, 12)).map((s, i) => (
                  <tr key={i}>
                    <td>{s.value || 'Unknown'}</td>
                    <td>{names.get(s.variant)}</td>
                    <td>{integer(s.assigned)}</td>
                    <td>{integer(s.convertedVisitors)}</td>
                    <td>{percent(s.assigned ? s.convertedVisitors / s.assigned : null)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {segments.length > 12 && (
            <button type="button" className="bx-button" onClick={() => setShowAll(!showAll)}>
              {showAll ? 'Show fewer rows' : 'Show all ' + integer(segments.length) + ' rows'}
            </button>
          )}
        </>
      ) : (
        <p className="bx-note">No {dimension} data available.</p>
      )}
    </section>
  )
}

export function AdvancedResults({ report }: { report: AdvancedReport }) {
  const { state, issues, arms, srm } = analyzeReport(report)
  const total = report.variants.reduce((n, v) => n + v.assigned, 0)
  const mature = report.variants.reduce((n, v) => n + v.matureAssigned, 0)
  const srmLabel =
    srm.status === 'mismatch'
      ? 'Sample ratio mismatch'
      : srm.status === 'insufficient'
        ? 'Insufficient assignment data'
        : 'No mismatch detected'
  return (
    <>
      <div className="bx-adv-verdict" data-state={state} role="status">
        <strong>{!total && !issues.length ? 'No assignments yet' : states[state]}</strong>
        {issues.map((issue, i) => (
          <p key={i}>{issue}</p>
        ))}
        {!total ? (
          <p>
            Plan a test below. Evidence will appear after eligible visitors consent and receive an
            assignment.
          </p>
        ) : (
          <p>
            {integer(mature)} of {integer(total)} assigned visitors completed the{' '}
            {report.windowDays}-day conversion window. {integer(total - mature)} still in follow-up.
          </p>
        )}
        {state === 'signal' && (
          <p>
            Review the size of the change and other business outcomes before deciding whether to
            release.
          </p>
        )}
        {state === 'inconclusive' && (
          <p>
            The intervals still include zero. This does not establish that the variants perform
            equally.
          </p>
        )}
      </div>
      {total > 0 && (
        <>
          <section className="bx-adv-section" aria-label="Sequential evidence">
            <h4>Conversion per assigned visitor</h4>
            <p className="bx-note">
              The first variant is the control. This comparison includes everyone who completed
              follow-up, even without a recorded exposure. The 95% intervals cover all comparisons
              across repeated looks.
            </p>
            <div
              className="bx-scroll"
              role="region"
              aria-label="Sequential comparisons"
              tabIndex={0}
            >
              <table className="bx-table">
                <thead>
                  <tr>
                    {[
                      'Variant',
                      'Converted / complete',
                      'Rate',
                      'Change (pp)',
                      '95% interval (pp)',
                      'Evidence',
                    ].map((h) => (
                      <th key={h} scope="col">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.variants.map((v, i) => {
                    const a = arms[i]
                    return (
                      <tr key={v.id}>
                        <td>{v.label}</td>
                        <td>
                          {v.matureAssigned
                            ? integer(v.matureConvertedVisitors) + ' / ' + integer(v.matureAssigned)
                            : '—'}
                        </td>
                        <td>{percent(a.rate)}</td>
                        <td>{a.difference === null ? '—' : points(a.difference)}</td>
                        <td>
                          {a.interval
                            ? points(a.interval.lower) + ' to ' + points(a.interval.upper)
                            : '—'}
                        </td>
                        <td>
                          {!i ? 'Control' : a.direction ? directions[a.direction] : 'Unavailable'}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p className="bx-note">
              Changes are percentage points (pp). Sequential coverage assumes stable conversion
              probabilities, independent visitors, a fixed split and complete event collection.
            </p>
          </section>
          <section className="bx-adv-section" aria-label="Assignment quality">
            <h4>Assignment quality</h4>
            <p>
              <strong>{srmLabel}</strong>
              {srm.p !== null && <> · Anytime-valid p {pLabel(srm.p)}</>}
            </p>
            <p className="bx-note">
              The sample ratio mismatch (SRM) check compares all consented first assignments with
              the planned split. It flags p ≤ 0.01 and waits for at least five expected assignments
              in every allocated variant.
            </p>
            <div
              className="bx-scroll"
              role="region"
              aria-label="Expected and observed assignments"
              tabIndex={0}
            >
              <table className="bx-table">
                <thead>
                  <tr>
                    {[
                      'Variant',
                      'Planned',
                      'Expected',
                      'Assigned',
                      'Exposures',
                      'Converted visitors',
                    ].map((h) => (
                      <th key={h} scope="col">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.variants.map((v) => (
                    <tr key={v.id}>
                      <td>{v.label}</td>
                      <td>{v.weight}%</td>
                      <td>{((total * v.weight) / 100).toFixed(1)}</td>
                      <td>{integer(v.assigned)}</td>
                      <td>{integer(v.exposures)}</td>
                      <td>{integer(v.convertedVisitors)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <Cohorts report={report} />
        </>
      )}
      <Planner report={report} empty={!total} />
    </>
  )
}

function RemoteReport({ url }: { url: string }) {
  const [report, setReport] = useState<AdvancedReport>()
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    const abort = new AbortController()
    async function load() {
      const response = await fetch(url, {
        cache: 'no-store',
        credentials: 'same-origin',
        signal: abort.signal,
      })
      if (!response.ok)
        throw Error(response.status === 401 || response.status === 403 ? 'denied' : 'failed')
      const data: AdvancedReport = await response.json()
      analyzeReport(data)
      if (!abort.signal.aborted) setReport(data)
    }
    load().catch((e) => {
      if (!abort.signal.aborted)
        setError(
          e.message === 'denied'
            ? 'You do not have access to these results.'
            : 'Advanced results are unavailable. Try refreshing.',
        )
    })
    return () => abort.abort()
  }, [url, revision])
  if (!report && !error) return <p role="status">Loading advanced results…</p>
  return (
    <div className="bx-advanced">
      <div className="bx-heading">
        {error ? (
          <p className="bx-error" role="alert">
            {error}
          </p>
        ) : (
          <p className="bx-note">As of {new Date(report!.asOf).toLocaleString()}</p>
        )}
        <button
          type="button"
          className="bx-button"
          onClick={() => {
            setReport(undefined)
            setError('')
            setRevision((n) => n + 1)
          }}
        >
          Refresh analysis
        </button>
      </div>
      {report && <AdvancedResults report={report} />}
    </div>
  )
}

export default function AdvancedPanel({ url }: { url: string }) {
  const [open, setOpen] = useState(false)
  return (
    <details className="bx-adv-disclosure" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Advanced statistics</summary>
      {open && <RemoteReport key={url} url={url} />}
    </details>
  )
}
