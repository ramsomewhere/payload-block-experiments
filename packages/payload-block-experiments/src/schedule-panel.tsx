'use client'

import React, { useEffect, useState } from 'react'
import { useConfig, useLocale } from '@payloadcms/ui'

type Props = {
  target: string | number
  state?: string
  disabled?: boolean
} & (
  | {
      kind: 'block'
      version?: unknown
      pages: string[]
    }
  | {
      kind: 'page'
      runID?: string
      revision?: number | null
      goal: string
      windowDays: number
      allocation?: {
        original: { id: string | number }
        controlWeight: number
        variants: { id: string | number; liveWeight: number }[]
      }
    }
)

const labels = {
  waiting: 'Start scheduled',
  running: 'Pause scheduled',
  completed: 'Schedule completed',
  blocked: 'Review required',
  expired: 'Window missed',
  cancelled: 'Schedule cancelled',
}

type Schedule = {
  revision: string
  status: keyof typeof labels
  startAt: string | null
  endAt: string | null
}

function localDate(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16)
}

function utcDate(value: string) {
  if (!value) return null
  const date = new Date(value)
  if (!Number.isFinite(+date) || localDate(date) !== value)
    throw Error(
      'Choose a valid local time. Check your daylight saving time change.',
    )
  return date.toISOString()
}

async function send(url: string, body?: object): Promise<Schedule | null> {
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
  const result = await response.json()
  if (!response.ok)
    throw Error(
      result.errors?.[0]?.message ||
        'Could not load this schedule. Refresh and try again.',
    )
  return result.schedule
}

export function SchedulePanel(props: Props) {
  const { config } = useConfig()
  const locale = useLocale()?.code
  const url =
    config.routes.api.replace(/\/$/, '') +
    '/_ab/schedules/' +
    props.kind +
    '/' +
    encodeURIComponent(String(props.target)) +
    (locale ? '?locale=' + encodeURIComponent(locale) : '')
  const [schedule, setSchedule] = useState<Schedule | null>()
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const active = props.state === 'active'
  const finished = props.kind === 'block' && props.state === 'finished'
  const version = props.kind === 'block' ? props.version : props.revision

  const sync = (value: Schedule | null) => {
    setSchedule(value)
    setStart(
      value?.status === 'waiting' && value.startAt
        ? localDate(new Date(value.startAt))
        : '',
    )
    setEnd(
      value && ['waiting', 'running'].includes(value.status) && value.endAt
        ? localDate(new Date(value.endAt))
        : '',
    )
  }

  useEffect(() => {
    if (finished) return
    let current = true
    setSchedule(undefined)
    setError('')
    send(url)
      .then((value) => {
        if (current) sync(value)
      })
      .catch((e) => {
        if (current) setError(e.message)
      })
    return () => {
      current = false
    }
  }, [url, version, refresh, finished])

  if (finished) return null
  const pending =
    schedule?.status === 'waiting' || schedule?.status === 'running'
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const save = async (action: 'save' | 'cancel') => {
    setSaving(true)
    setError('')
    try {
      const common = { action, revision: schedule?.revision }
      if (action === 'cancel') {
        sync(await send(url, common))
        return
      }
      const dates = {
        startAt: active ? null : utcDate(start),
        endAt: utcDate(end),
      }
      const allocation = props.kind === 'page' ? props.allocation : undefined
      const review =
        props.kind === 'block'
          ? { version: props.version, pages: props.pages }
          : {
              runID: props.runID,
              runRevision: props.revision,
              goal: props.goal,
              windowDays: props.windowDays,
              variants: allocation && [
                {
                  pageID: allocation.original.id,
                  weight: Number(allocation.controlWeight),
                },
                ...allocation.variants
                  .filter((v) => Number(v.liveWeight) > 0)
                  .map((v) => ({ pageID: v.id, weight: Number(v.liveWeight) })),
              ],
            }
      sync(await send(url, { ...common, ...dates, ...review }))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <details
      className="bx-page-section"
      style={{ paddingBlock: '1rem', borderTop: '1px solid var(--bx-line)' }}
    >
      <summary style={{ fontWeight: 600 }}>
        Schedule traffic
        {schedule
          ? ' · ' + labels[schedule.status]
          : error
            ? ' · Unavailable'
            : ''}
      </summary>
      <div style={{ display: 'grid', gap: '0.9rem', marginTop: '0.9rem' }}>
        {error && (
          <p role="alert" className="bx-error">
            {error}
          </p>
        )}
        {schedule === undefined &&
          (error ? (
            <button
              type="button"
              className="bx-button"
              onClick={() => setRefresh((n) => n + 1)}
            >
              Retry
            </button>
          ) : (
            <p role="status" className="bx-note">
              Loading schedule…
            </p>
          ))}
        {schedule !== undefined && (
          <>
            {schedule && (
              <p role="status" className="bx-note">
                <strong>{labels[schedule.status]}</strong>
                {schedule.startAt &&
                  ' · Start ' + new Date(schedule.startAt).toLocaleString()}
                {schedule.endAt &&
                  ' · End ' + new Date(schedule.endAt).toLocaleString()}
              </p>
            )}
            {schedule?.status === 'blocked' && (
              <p className="bx-error" role="alert">
                No change was applied. Check the current experiment, affected
                pages and permissions before scheduling again.
              </p>
            )}
            {schedule?.status === 'expired' && (
              <p className="bx-note">
                The worker missed the entire window. Traffic was never started.
              </p>
            )}
            <p className="bx-note">
              Times use {zone}. The worker applies changes on its next check. At
              the end, traffic pauses and visitors see the control. You choose
              the winner.
            </p>
            <div
              style={{
                display: 'grid',
                gap: '0.8rem',
                gridTemplateColumns:
                  'repeat(auto-fit, minmax(min(100%, 15rem), 1fr))',
              }}
            >
              {!active && (
                <label className="bx-goal-field">
                  {props.state === 'paused' ? 'Resume at' : 'Start at'}
                  <input
                    type="datetime-local"
                    value={start}
                    disabled={saving || props.disabled}
                    onChange={(e) => setStart(e.currentTarget.value)}
                  />
                </label>
              )}
              <label className="bx-goal-field">
                {active ? 'End at' : 'End at (optional)'}
                <input
                  type="datetime-local"
                  value={end}
                  disabled={saving || props.disabled}
                  onChange={(e) => setEnd(e.currentTarget.value)}
                />
              </label>
            </div>
            <div className="bx-actions">
              <button
                type="button"
                className="bx-button bx-primary"
                onClick={() => void save('save')}
                disabled={saving || props.disabled || (active ? !end : !start)}
              >
                {saving
                  ? 'Saving…'
                  : pending
                    ? 'Update schedule'
                    : 'Save schedule'}
              </button>
              {pending && (
                <button
                  type="button"
                  className="bx-button"
                  disabled={saving || props.disabled}
                  onClick={() => void save('cancel')}
                >
                  Cancel schedule
                </button>
              )}
            </div>
            {pending && (
              <p className="bx-note">
                Cancelling removes future actions and leaves current traffic
                unchanged.
              </p>
            )}
            {props.disabled && (
              <p className="bx-note">Save your changes first.</p>
            )}
          </>
        )}
      </div>
    </details>
  )
}
