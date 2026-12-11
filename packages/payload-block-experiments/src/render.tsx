import React from 'react'
import {
  choose,
  eligible,
  type AudienceContext,
  placement,
  pseudonym,
  refID,
  sign,
  type Experiment,
  type ID,
  type Row,
} from './core.js'
import { Observation } from './tracker.js'
type Loader =
  | { load: (id: ID) => Promise<Experiment | null>; loadMany?: never }
  | { loadMany: (ids: ID[]) => Promise<Experiment[]>; load?: never }
export type RenderOptions<C> = Loader & {
  /** Optional, server-only. Use with consented, per-request assignment recording. */
  assignments?: (
    rows: {
      kind: 'block'
      id: string
      variant: string
      tenant?: string | null
    }[],
    audience: AudienceContext,
  ) => Promise<void>
  audience?: AudienceContext
  rows: Row[]
  context: C
  preload?: (rows: Row[], context: C) => Promise<C> | C
  render: (row: Row, ctx: C, index: number) => React.ReactNode
  page: ID
  visitor: string
  secret: string
  preview?: { experiment?: string; variant?: string }
  consentCookie: string
  endpoint: string
}
export async function renderLayout<C>(o: RenderOptions<C>) {
  const loaded = new Map<ID, Promise<Experiment | null>>()
  if (o.loadMany) {
    const ids = [
      ...new Set(
        o.rows
          .filter((row) => row.blockType === placement)
          .map((row) => refID(row.experiment))
          .filter((id) => id != null),
      ),
    ]
    if (ids.length) {
      const documents = new Map(
        (await o.loadMany(ids)).map((doc) => [String(doc.id), doc]),
      )
      for (const id of ids)
        loaded.set(id, Promise.resolve(documents.get(String(id)) || null))
    }
  }
  const resolved = await Promise.all(
    o.rows.map(async (row) => {
      if (row.blockType !== placement) return { row, block: row }
      const id = refID(row.experiment)
      if (o.load && id != null && !loaded.has(id)) loaded.set(id, o.load(id))
      const doc = (await loaded.get(id)) || null
      const forced =
        o.preview?.experiment === String(id) ? o.preview.variant : undefined
      const included =
        !doc ||
        doc.state !== 'active' ||
        !!forced ||
        eligible(doc, o.visitor, o.audience)
      const selected = !included
        ? undefined
        : doc?.state === 'active' && !forced && !o.visitor
          ? doc.variants[0]
          : choose(doc, o.visitor, forced)
      return {
        row,
        doc,
        selected,
        block:
          selected?.content[0] ||
          (!included && doc?.variants[0].content[0]) ||
          row.fallback?.[0],
      }
    }),
  )
  if (o.assignments && !o.preview && o.visitor) {
    const rows = resolved.flatMap(({ doc, selected, row }) =>
      doc?.state === 'active' && selected && row.id
        ? [
            {
              kind: 'block' as const,
              id: String(doc.id),
              variant: selected.id,
              tenant: doc.tenant,
            },
          ]
        : [],
    )
    if (rows.length) await o.assignments(rows, o.audience ?? {})
  }
  const context = o.preload
    ? await o.preload(
        resolved.flatMap(({ block }) => (block ? [block] : [])),
        o.context,
      )
    : o.context
  return resolved.map(({ row, doc, selected, block }, index) => {
    if (!block) return null
    const child = o.render(block, context, index)
    if (
      !doc ||
      !selected ||
      doc.state !== 'active' ||
      o.preview ||
      !row.id ||
      !o.visitor
    )
      return <React.Fragment key={row.id}>{child}</React.Fragment>
    const ticket = sign(
      {
        experiment: doc.id,
        variant: selected.id,
        occurrence: row.id,
        page: o.page,
        tenant: doc.tenant,
        goal: doc.goal,
        visitor: pseudonym(o.secret, o.visitor),
        expires: Date.now() + 24 * 3600_000,
      },
      o.secret,
    )
    return (
      <Observation
        key={row.id}
        ticket={ticket}
        endpoint={o.endpoint}
        goal={doc.goal}
        consentCookie={o.consentCookie}
      >
        {child}
      </Observation>
    )
  })
}

export { PageRunObservation } from './tracker.js'
