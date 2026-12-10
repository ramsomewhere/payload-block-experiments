import test from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server.js'
import { withBlockVisitor } from '../packages/payload-block-experiments/src/middleware'
import { renderPayloadBlocks } from '../packages/payload-block-experiments/src/next'
import type { Payload } from 'payload'
const exp = {
  id: 'exp1',
  state: 'active',
  goal: 'link-click',
  variants: ['A', 'B'].map((id) => ({
    id,
    weight: 50,
    content: [{ blockType: 'cta', label: id }],
  })),
}
const blocks = [{ id: 'one', blockType: 'abPlacement', experiment: 'exp1' }]
test('website helper reads placements once with public access and honors API prefix', async () => {
  let reads = 0
  const payload = {
    secret: 'test',
    config: { routes: { api: '/custom-api' } },
    find: async (args: any) => {
      assert.equal(args.overrideAccess, false)
      assert.equal(args.user, null)
      reads++
      return { docs: [exp] }
    },
  } as unknown as Payload
  const headers = new Headers({
    'x-ab-visitor': '3bfe4c99-0cab-4bdf-92df-94269c522fca',
  })
  const tree = await renderPayloadBlocks({
    payload,
    headers,
    page: 'p',
    blocks: [...blocks, { ...blocks[0], id: 'two' }],
    render: (row) => row.label,
  })
  assert.equal(reads, 1)
  assert.equal(
    (tree[0] as any).props.endpoint,
    '/custom-api/block-experiments/observe',
  )
  assert.equal((tree[0] as any).props.children, (tree[1] as any).props.children)
})
test('proxy strips forged preview headers, preview access requires a signed-in editor', async () => {
  const request = new NextRequest('https://test.invalid/', {
    headers: { 'x-ab-preview-experiment': 'exp1' },
  })
  const response = withBlockVisitor(request)
  assert.ok(
    !response.headers.get('x-middleware-request-x-ab-preview-experiment'),
  )
  const headers = new Headers({
    'x-ab-preview-experiment': 'exp1',
    'x-ab-preview-variant': 'B',
  })
  let authenticated = false
  const payload = {
    config: {
      routes: { api: '/api' },
      collections: [
        {
          slug: 'articles',
          fields: [
            {
              type: 'group',
              name: 'content',
              fields: [
                {
                  name: 'sections',
                  type: 'blocks',
                  blocks: [{ slug: 'cta', fields: [] }],
                },
              ],
            },
          ],
        },
      ],
    },
    auth: async () => ({ user: authenticated ? { id: 1 } : null }),
    findByID: async (args: any) => {
      assert.equal(args.draft, true)
      assert.equal(args.overrideAccess, false)
      assert.equal(args.collection, 'articles')
      return { content: { sections: blocks } }
    },
    find: async () => ({ docs: [exp] }),
  } as unknown as Payload
  const input = {
    payload,
    headers,
    page: 'p',
    blocks: [],
    render: (row: any) => row.label,
  }
  await assert.rejects(renderPayloadBlocks(input), /preview/i)
  authenticated = true
  const tree = await renderPayloadBlocks(input)
  assert.equal((tree[0] as any).props.children, 'B')
  assert.equal((tree[0] as any).props.ticket, undefined)
})
