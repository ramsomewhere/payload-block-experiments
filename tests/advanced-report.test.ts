import assert from 'node:assert/strict'
import test from 'node:test'
import {
  aggregateAssignments,
  collectAssignments,
  withAdvancedStatistics,
} from '../packages/payload-block-experiments/src/advanced-report'
import type { Config, Payload } from 'payload'
const now = Date.parse('2026-04-15T10:00:00Z')
const variants = [
  { id: 'a', label: 'A', weight: 50 },
  { id: 'b', label: 'B', weight: 50 },
]
test('assignment cohorts include non-exposures, count visitors only once and freeze mature outcomes', () => {
  const state = aggregateAssignments(variants, 7, now)
  const a = {
    visitor: 'hashed-a',
    device: 'mobile',
    locale: 'en',
    campaign: 'summer',
    createdAt: '2026-04-01T09:30:00Z',
    variant: 'a',
  }
  const e = {
    variant: 'a',
    visitor: 'hashed-a',
    createdAt: '2026-04-02T00:00:00Z',
    kind: 'exposure',
  }
  state.add(
    [
      a,
      {
        ...a,
        visitor: 'hashed-b',
        variant: 'b',
        createdAt: '2026-04-14T10:00:00Z',
      },
      { ...a, visitor: 'hashed-c' },
    ],
    [
      e,
      e,
      { ...e, kind: 'conversion' },
      { ...e, kind: 'conversion' },
      {
        ...e,
        visitor: 'hashed-c',
        kind: 'conversion',
        createdAt: '2026-04-12T10:00:00Z',
      },
    ],
  )
  const r = state.report
  assert.deepEqual(
    r.variants.map((v) => [
      v.assigned,
      v.exposures,
      v.convertedVisitors,
      v.matureAssigned,
      v.matureConvertedVisitors,
    ]),
    [
      [2, 2, 1, 2, 1],
      [1, 0, 0, 0, 0],
    ],
  )
  assert.equal(r.daily.length, 2)
  assert.equal(
    r.segments.find((s) => s.dimension === 'device' && s.variant === 'a')
      ?.assigned,
    2,
  )
  assert.doesNotMatch(JSON.stringify(r), /hashed-/)
})
test('disabled statistics add no collection, endpoint, or database work', async () => {
  const config = {} as Config
  assert.equal(withAdvancedStatistics(config, {} as any), config)
  const payload = {
    collections: {},
    find: () => {
      throw Error('unnecessary query')
    },
  } as unknown as Payload
  await collectAssignments(
    payload,
    new Headers(),
    [{ kind: 'block', id: 'e', variant: 'b' }],
    {},
  )
})
test('prefetch, preview, and nonconsenting visits never write assignments', async () => {
  let calls = 0
  const payload = {
    collections: {
      'experiment-assignments': {
        config: {
          custom: {
            recordAssignments: async () => {
              calls++
            },
          },
        },
      },
    },
  } as unknown as Payload
  const rows = [{ kind: 'block' as const, id: 'e', variant: 'a' }]
  for (const name of [
    'next-router-prefetch',
    'x-ab-preview-experiment',
    'purpose',
  ])
    await collectAssignments(
      payload,
      new Headers({ [name]: 'prefetch' }),
      rows,
      {},
    )
  assert.equal(calls, 0)
})

test('a pause cannot turn truncated follow-up into evidence as the calendar advances', () => {
  const closed = Date.parse('2026-04-10T00:00:00Z')
  const state = aggregateAssignments(variants, 7, now, closed)
  const row = {
    visitor: 'redacted',
    device: 'mobile',
    locale: 'en',
    campaign: 'summer',
    createdAt: '2026-04-07T09:30:00Z',
    variant: 'a',
  }
  state.add(
    [row, { ...row, visitor: 'prior', createdAt: '2026-04-01T09:30:00Z' }],
    [],
  )
  assert.equal(state.report.variants[0].matureAssigned, 1)
  assert.match(state.report.warnings.join(' '), /follow-up/)
})
