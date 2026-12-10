import { randomBytes } from 'node:crypto'
import { fieldAffectsData } from 'payload/shared'
import {
  type Block,
  type Field,
  type PayloadRequest,
  type SanitizedCollectionConfig,
} from 'payload'
import type { Row } from './core.js'

type CopyContext = {
  req: PayloadRequest
  collection: SanitizedCollectionConfig
  document: Record<string, any>
  path: (string | number)[]
  schemaPath: string[]
}
type Walk = { path: (string | number)[]; schemaPath: string[]; block: Row }

// Input is depth-zero: relationship/upload IDs and arbitrary JSON are values,
// not CMS rows. Walk only the schema-owned arrays and blocks.
export async function copyRow(
  row: Row,
  registry: Block[],
  ctx?: CopyContext,
  duplicate = true,
): Promise<Row> {
  const copy = structuredClone(row)
  const freshID = () => randomBytes(12).toString('hex')
  async function visitRow(value: Row, blocks: Block[], walk: Walk) {
    const def = blocks.find((b) => b.slug === value.blockType)
    if (!def) throw Error('Unknown block type: ' + value.blockType)
    value.id = freshID()
    await visitFields(value, def.fields, {
      ...walk,
      block: value,
      schemaPath: [...walk.schemaPath, def.slug],
    })
  }
  async function visitFields(
    data: Record<string, any>,
    fields: Field[],
    walk: Walk,
  ) {
    for (const [index, field] of fields.entries()) {
      if (field.type === 'tabs') {
        for (const tab of field.tabs) {
          if ('name' in tab) {
            if (data[tab.name])
              await visitFields(data[tab.name], tab.fields, {
                ...walk,
                path: [...walk.path, tab.name],
                schemaPath: [...walk.schemaPath, tab.name],
              })
          } else await visitFields(data, tab.fields, walk)
        }
      } else if (fieldAffectsData(field)) {
        const key = field.name
        const nested = {
          ...walk,
          path: [...walk.path, key],
          schemaPath: [...walk.schemaPath, key],
        }
        if (
          duplicate &&
          'disableDuplicate' in field &&
          field.disableDuplicate
        ) {
          delete data[key]
          continue
        }
        if (
          duplicate &&
          ctx &&
          'hooks' in field &&
          field.hooks?.beforeDuplicate
        ) {
          const previousValue = data[key]
          for (const hook of field.hooks.beforeDuplicate) {
            const out = await hook({
              req: ctx.req,
              context: ctx.req.context,
              collection: ctx.collection,
              global: null,
              data: ctx.document,
              field,
              blockData: walk.block,
              indexPath: [index],
              path: nested.path,
              schemaPath: nested.schemaPath,
              previousSiblingDoc: data,
              previousValue,
              siblingData: data,
              siblingDocWithLocales: data,
              siblingFields: fields,
              value: data[key],
            })
            if (out !== undefined) data[key] = out
          }
        }
        if (data[key] == null) continue
        if (field.type === 'array')
          for (const [i, item] of data[key].entries()) {
            item.id = freshID()
            await visitFields(item, field.fields, {
              ...nested,
              path: [...nested.path, i],
            })
          }
        if (field.type === 'group')
          await visitFields(data[key], field.fields, nested)
        if (field.type === 'blocks')
          for (const [i, item] of data[key].entries()) {
            const defs = [
              ...field.blocks,
              ...(field.blockReferences || []).flatMap((b) =>
                typeof b === 'string' ? [] : [b],
              ),
              ...registry,
            ]
            await visitRow(item, defs, { ...nested, path: [...nested.path, i] })
          }
      } else if ('fields' in field) await visitFields(data, field.fields, walk)
    }
  }
  await visitRow(copy, registry, {
    block: copy,
    path: ctx?.path || [],
    schemaPath: ctx?.schemaPath || [],
  })
  return copy
}
