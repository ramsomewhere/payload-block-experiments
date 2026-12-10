import assert from 'node:assert/strict'
import test from 'node:test'
import type {
  Block,
  BlocksField,
  CollectionConfig,
  Config,
  Field,
  PayloadRequest,
} from 'payload'
import * as plugin from '../packages/payload-block-experiments/src/index'
import { resolveOptions } from '../packages/payload-block-experiments/src/options'
import { changePlacement } from '../packages/payload-block-experiments/src/operations'

const text: Block = { slug: 'text', fields: [{ name: 'body', type: 'text' }] }
const layout = (name = 'layout'): BlocksField => ({
  name,
  type: 'blocks',
  blocks: [text],
})
const page = (fields: Field[], slug = 'pages'): CollectionConfig => ({
  slug,
  fields,
  versions: { drafts: true },
})
const settings = {
  goals: [{ label: 'Contact', value: 'contact' }],
  lock: async () => {},
  consent: () => false,
  visitor: () => undefined,
}
function nested(field: Field) {
  return page([
    {
      type: 'tabs',
      tabs: [
        {
          name: 'content',
          fields: [
            {
              type: 'row',
              fields: [
                {
                  type: 'group',
                  name: 'body',
                  fields: [
                    { type: 'collapsible', label: 'Sections', fields: [field] },
                    { type: 'text', name: 'label' },
                  ],
                },
              ],
            },
            { type: 'text', name: 'summary' },
          ],
        },
      ],
    },
  ])
}

test('discovers a root layout and prefers the Website template pages layout inside an unnamed tab', () => {
  const posts = page([layout()], 'posts')
  assert.deepEqual(plugin.discoverLayout({ collections: [posts] }), {
    pages: 'posts',
    layout: 'layout',
    blocks: [text],
  })
  const pages = page([
    {
      type: 'tabs',
      tabs: [
        { label: 'Hero', fields: [layout('hero')] },
        { label: 'Content', fields: [layout()] },
      ],
    },
  ])
  assert.deepEqual(plugin.discoverLayout({ collections: [posts, pages] }), {
    pages: 'pages',
    layout: 'layout',
    blocks: [text],
  })
})

test('only named groups and tabs add data path segments, and repeated arrays are not layouts', () => {
  const pages = nested({ type: 'group', fields: [layout('sections')] })
  pages.fields.push({ type: 'array', name: 'slides', fields: [layout()] })
  const discovery = plugin.discoverLayout({ collections: [pages] })
  assert.equal(discovery.layout, 'content.body.sections')
  const rows = [{ blockType: 'text', body: 'Hello' }]
  assert.deepEqual(
    plugin.readLayout(
      { content: { body: { sections: rows } } },
      discovery.layout,
    ),
    rows,
  )
  assert.deepEqual(plugin.readLayout({ content: null }, discovery.layout), [])
})

test('ambiguous targets report candidates and respect explicit collection, field and registry choices', () => {
  const extra = { slug: 'banner', fields: [] }
  const config = {
    collections: [
      page([layout('top'), layout('bottom')], 'articles'),
      page([layout('top')], 'news'),
    ],
  }
  assert.throws(
    () => plugin.discoverLayout(config),
    /articles\.top.*articles\.bottom.*news\.top/,
  )
  assert.throws(
    () => plugin.discoverLayout(config, { pages: 'articles' }),
    /articles\.top.*articles\.bottom/,
  )
  assert.throws(
    () => plugin.discoverLayout(config, { layout: 'unavailable' }),
    /unavailable/,
  )
  assert.throws(
    () => plugin.discoverLayout(config, { pages: 'unknown' }),
    /unknown/,
  )
  assert.deepEqual(
    plugin.discoverLayout(config, {
      pages: 'articles',
      layout: 'bottom',
      blocks: [text, extra],
    }),
    { pages: 'articles', layout: 'bottom', blocks: [text, extra] },
  )
  assert.throws(
    () => plugin.discoverLayout(config, { pages: 'news', blocks: [extra] }),
    /registry/i,
  )
})

test('resolves string block references from the host registry, preserving field order and inline blocks', () => {
  const field = {
    ...layout(),
    blocks: [],
    blockReferences: ['text', { slug: 'banner', fields: [] }],
  } as BlocksField
  const collections = [page([field])]
  assert.throws(() => plugin.discoverLayout({ collections }), /text/)
  const found = plugin.discoverLayout({
    collections,
    blocks: [{ slug: 'other', fields: [] }, text],
  })
  assert.deepEqual(
    found.blocks.map((b) => b.slug),
    ['text', 'banner'],
  )
})

test('decorates just the selected nested layout, preserving the schema, hooks and other fields', async () => {
  const field = layout()
  const pages = nested(field)
  pages.fields.push(layout('sidebar'))
  const original = structuredClone(pages)
  const cfg = await plugin.blockExperiments({
    ...settings,
    layout: 'content.body.layout',
  })({ collections: [pages] } as Config)
  const edited = cfg.collections![0]
  const decorated = (edited.fields[0] as any).tabs[0].fields[0].fields[0]
    .fields[0].fields[0]
  assert.deepEqual(
    decorated.blocks.map((b: Block) => b.slug),
    ['text', 'abPlacement'],
  )
  assert.equal(
    decorated.blocks[0].fields.at(-1).admin.components.Field.clientProps.layout,
    'content.body.layout',
  )
  assert.deepEqual(edited.fields[1], layout('sidebar'))
  assert.deepEqual(pages, original)
})

test('nested reuse validates access, keeps usage IDs on a partial update and respects a cleared layout', async () => {
  const pages = nested(layout())
  const cfg = await plugin.blockExperiments({
    ...settings,
    canPlace: (_, doc) => doc.content.summary === 'allowed',
  })({ collections: [pages] } as Config)
  const beforeChange = cfg.collections![0].hooks!.beforeChange!.at(-1)!
  const originalDoc = {
    content: {
      summary: 'allowed',
      body: {
        label: 'visible',
        layout: [{ id: 'abc', blockType: 'abPlacement', experiment: 7 }],
      },
    },
  }
  const run = (data: object) =>
    beforeChange({
      originalDoc,
      data,
      req: {
        user: { id: 1 },
        payload: {
          findByID: async () => ({
            state: 'active',
            variants: [{ content: [{ blockType: 'text', body: 'Baseline' }] }],
          }),
        },
      },
    } as any)
  const saved = await run({ content: { body: { label: 'updated' } } })
  assert.deepEqual(saved.abUses, [7])
  assert.equal(saved.content.body.label, 'updated')
  assert.equal(saved.content.body.layout[0].fallback[0].body, 'Baseline')
  assert.equal('content.body.layout' in saved, false)
  assert.equal('fallback' in originalDoc.content.body.layout[0], false)
  await assert.rejects(
    async () => run({ content: { summary: 'denied' } }),
    /scope/,
  )
  assert.deepEqual(
    (await run({ content: { body: { layout: [] } } })).abUses,
    [],
  )
  assert.deepEqual((await run({ content: null })).abUses, [])
})

test('creating and detaching a nested placement writes only the layout branch and supplies segmented duplication paths', async () => {
  const block: Block = {
    slug: 'text',
    fields: [
      {
        type: 'text',
        name: 'body',
        hooks: {
          beforeDuplicate: [
            ({ path, schemaPath }) => {
              assert.deepEqual(path, ['content', 'body', 'layout', 0, 'body'])
              assert.deepEqual(schemaPath, [
                'content',
                'body',
                'layout',
                'text',
                'body',
              ])
              return 'Copied'
            },
          ],
        },
      },
    ],
  }
  const pages = nested({ ...layout(), blocks: [block] })
  const opt = resolveOptions({
    ...settings,
    pages: 'pages',
    layout: 'content.body.layout',
    blocks: [block],
  })
  const doc = {
    id: 2,
    title: 'Title',
    updatedAt: 'v1',
    content: {
      summary: 'keep',
      body: {
        label: 'keep',
        layout: [
          { blockType: 'text', id: 'abc', body: 'Original' },
          { blockType: 'text', id: 'def', body: 'Sibling' },
        ],
      },
    },
  }
  let saved: any
  let experiment: any
  const req = {
    user: { id: 1 },
    transactionID: 'tx',
    payload: {
      config: {},
      collections: { pages: { config: pages } },
      findByID: async ({ collection }: any) =>
        collection === 'pages' ? doc : experiment,
      create: async ({ data }: any) => (experiment = { ...data, id: 7 }),
      update: async ({ data }: any) => {
        saved = data
      },
    },
  } as unknown as PayloadRequest
  const body = { row: 'abc', version: 'v1', page: 2 }
  await assert.rejects(
    changePlacement(
      req,
      { ...opt, canManagePage: () => false },
      { ...body, action: 'create' },
    ),
    /cannot edit/,
  )
  await changePlacement(req, opt, { ...body, action: 'create' })
  assert.deepEqual(Object.keys(saved).sort(), ['_status', 'content'])
  assert.equal(saved.content.body.layout[0].experiment, 7)
  assert.equal(saved.content.summary, 'keep')
  assert.equal(saved.content.body.label, 'keep')
  assert.deepEqual(saved.content.body.layout[1], doc.content.body.layout[1])
  assert.equal(experiment.variants[0].content[0].body, 'Original')
  assert.equal(experiment.variants[1].content[0].body, 'Copied')
  doc.content = saved.content
  experiment.state = 'finished'
  experiment.winner = experiment.variants[1].id = 'B'
  await changePlacement(req, opt, { ...body, action: 'detach' })
  assert.equal(saved.content.body.layout[0].blockType, 'text')
  assert.equal(saved.content.body.layout[0].body, 'Copied')
})

test('Payload buildConfig preserves the configured target and original registry for runtime inspection', async (t) => {
  const { buildConfig } = await import('payload')
  const { postgresAdapter } = await import('@payloadcms/db-postgres')
  const cases: [string, string, (field: BlocksField) => Field][] = [
    ['root', 'sections', (field) => field],
    [
      'unnamed tab',
      'sections',
      (field) => ({
        type: 'tabs',
        tabs: [{ label: 'Content', fields: [field] }],
      }),
    ],
    [
      'named tab',
      'content.sections',
      (field) => ({
        type: 'tabs',
        tabs: [{ name: 'content', fields: [field] }],
      }),
    ],
    [
      'group',
      'body.sections',
      (field) => ({ type: 'group', name: 'body', fields: [field] }),
    ],
    ['row', 'sections', (field) => ({ type: 'row', fields: [field] })],
    [
      'collapsible',
      'sections',
      (field) => ({ type: 'collapsible', label: 'Content', fields: [field] }),
    ],
  ]
  for (const [name, path, wrap] of cases)
    await t.test(name, async () => {
      const field = {
        ...layout('sections'),
        blocks: [],
        blockReferences: ['text'],
      } as unknown as BlocksField
      const config = await buildConfig({
        secret: 'configuration-test',
        db: postgresAdapter({
          pool: { connectionString: 'postgres://test.invalid/unit' },
        }),
        blocks: [structuredClone(text)],
        collections: [
          page([
            wrap(field),
            { ...layout(), blocks: [{ slug: 'other', fields: [] }] },
          ]),
        ],
        plugins: [plugin.blockExperiments({ ...settings, layout: path })],
      })
      const discovery = plugin.discoverLayout(config)
      assert.equal(discovery.layout, path)
      assert.deepEqual(
        discovery.blocks.map((b) => b.slug),
        ['text'],
      )
      assert.equal(
        discovery.blocks[0].fields.some(
          (f) => 'name' in f && f.name === 'abRowAction',
        ),
        false,
      )
    })
})
