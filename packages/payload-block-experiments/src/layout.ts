import type { Block, BlocksField, Config, Field } from 'payload'
import { collection, placement, type Row } from './core.js'

type Layout = { pages: string; layout: string; blocks: Block[] }
type Host = Pick<Config, 'collections' | 'blocks'>

// Use the same traversal for discovery, decoration and the sanitized copy schema.
// Rows and collapsibles are presentation only. Arrays and blocks repeat, so their
// children cannot be addressed by a single document path.
export function mapLayouts(
  fields: Field[],
  visit: (field: BlocksField, path: string) => BlocksField,
  prefix = '',
): Field[] {
  return fields.map((field): Field => {
    if (field.type === 'blocks') return visit(field, prefix + field.name)
    if (field.type === 'tabs') {
      return {
        ...field,
        tabs: field.tabs.map((tab) => ({
          ...tab,
          fields: mapLayouts(
            tab.fields,
            visit,
            'name' in tab ? prefix + tab.name + '.' : prefix,
          ),
        })),
      }
    }
    if (
      field.type === 'group' ||
      field.type === 'row' ||
      field.type === 'collapsible'
    ) {
      const path = 'name' in field ? prefix + field.name + '.' : prefix
      return { ...field, fields: mapLayouts(field.fields, visit, path) }
    }
    return field
  })
}

/** Resolve the page collection, dotted document path and original block schemas.
 * On an initialized Payload instance, prefer the layout selected during registration. */
export function discoverLayout(
  config: Host,
  options: Partial<Layout> = {},
): Layout {
  const installed = config.collections?.some((c) => c.slug === collection)
  let matches: {
    pages: string
    layout: string
    field: BlocksField
    registered: boolean
  }[] = []
  for (const { slug, fields } of config.collections ?? []) {
    if (options.pages !== undefined && options.pages !== slug) continue
    mapLayouts(fields, (field, layout) => {
      if (options.layout !== undefined && options.layout !== layout)
        return field
      // The fallback retains the original schemas without the page-only row action.
      const fallback =
        installed &&
        field.blocks
          .find((b) => b.slug === placement)
          ?.fields.find((f) => f.type === 'blocks' && f.name === 'fallback')
      const registered = !!fallback && fallback.type === 'blocks'
      matches.push({
        pages: slug,
        layout,
        field: registered ? fallback : field,
        registered,
      })
      return field
    })
  }
  if (!matches.length)
    throw Error(
      `No blocks layout found for ${options.pages ?? '*'}.${options.layout ?? '*'}. Set pages and layout to a collection slug and blocks field path.`,
    )
  if (matches.some((m) => m.registered))
    matches = matches.filter((m) => m.registered)
  if (matches.some((m) => m.pages === 'pages'))
    matches = matches.filter((m) => m.pages === 'pages')
  if (
    new Set(matches.map((m) => m.pages)).size === 1 &&
    matches.some((m) => m.layout === 'layout')
  )
    matches = matches.filter((m) => m.layout === 'layout')
  if (matches.length !== 1)
    throw Error(
      `Ambiguous blocks layout. Set pages and layout to choose from ${matches.map((m) => m.pages + '.' + m.layout).join(', ')}.`,
    )

  const { pages, layout, field } = matches[0]
  const definitions = [...field.blocks, ...(field.blockReferences ?? [])]
  const blocks =
    options.blocks ??
    definitions.map((definition) => {
      if (typeof definition !== 'string') return definition
      const block = config.blocks?.find((b) => b.slug === definition)
      if (!block)
        throw Error(
          `Unknown block reference "${definition}" in ${pages}.${layout}. Register it in config.blocks or pass blocks.`,
        )
      return block
    })
  const types = new Set(blocks.map((b) => b.slug))
  if (!types.size || types.size !== blocks.length || types.has(placement))
    throw Error('Invalid block registry')
  if (definitions.some((b) => !types.has(typeof b === 'string' ? b : b.slug)))
    throw Error('The registry must include every block in the layout')
  return { pages, layout, blocks }
}

type Document = Record<string, any>

/** Read rows for renderLayout using the path returned by discoverLayout. */
export function readLayout(document: Document, layout: string): Row[] {
  let value: any = document
  for (const key of layout.split('.')) {
    if (value == null || !Object.hasOwn(value, key)) return []
    value = value[key]
  }
  if (value == null) return []
  if (!Array.isArray(value))
    throw Error(`Expected an array of blocks at ${layout}`)
  return value
}

// Payload's collection beforeChange receives a partial patch. Merge only the
// ancestors of the layout, keeping explicit nulls and replacement arrays intact.
export function mergeLayoutPage(
  original: Document | undefined,
  data: Document,
  layout: string,
) {
  const merged = { ...original, ...data }
  let target = merged
  for (const key of layout.split('.').slice(0, -1)) {
    if (!original?.[key] || !data[key]) break
    original = original[key]
    data = data[key]
    target = target[key] = { ...original, ...data }
  }
  return merged
}

// Keep nested siblings without resubmitting the rest of the page to Payload.
export function layoutPatch(document: Document, layout: string, rows: Row[]) {
  const patch: Document = {}
  const keys = layout.split('.')
  let target = patch
  for (const key of keys.slice(0, -1)) {
    document = document?.[key]
    target = target[key] = { ...document }
  }
  target[keys.at(-1)!] = rows
  return patch
}
