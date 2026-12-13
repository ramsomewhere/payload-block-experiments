import test from 'node:test'
import assert from 'node:assert/strict'
import { queries, search, summarize } from '../scripts/check-npm-discovery.mjs'

test('discovery uses exact names, one-based ranks and a bounded public search', async () => {
  assert.equal(new Set(queries).size, 14)
  assert.equal(summarize(['payload-block-experiments-site']).position, null)
  const result = await search('payload a/b testing', async (url) => {
    assert.equal(url.origin, 'https://registry.npmjs.org')
    assert.equal(url.searchParams.get('text'), 'payload a/b testing')
    assert.equal(url.searchParams.get('size'), '100')
    return Response.json({
      total: 2,
      objects: ['other', queries[0]].map((name) => ({ package: { name } })),
    })
  })
  assert.equal(result.position, 2)
  assert.equal(result.examined, 2)
})

test('discovery honors Retry-After and stops on persistent rate limits', async () => {
  const delays = []
  await assert.rejects(
    search(
      'test',
      async () =>
        new Response('', { status: 429, headers: { 'Retry-After': '12' } }),
      async (ms) => delays.push(ms),
    ),
    { message: 'HTTP 429', stop: true },
  )
  assert.deepEqual(delays, [12000, 12000])
})
