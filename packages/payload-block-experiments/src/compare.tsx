'use client'
import React, { useEffect, useId, useRef, useState } from 'react'

export function reviewURL(base: string, variant: string) {
  return (
    base +
    (base.includes('?') ? '&' : '?') +
    'variant=' +
    encodeURIComponent(variant)
  )
}

// Preserve the requested CSS viewport inside the frame while fitting it into the editor.
function PreviewFrame({
  title,
  url,
  width,
}: {
  title: string
  url: string
  width: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [available, setAvailable] = useState(0)
  useEffect(() => {
    if (!ref.current) return
    const observer = new ResizeObserver(([entry]) =>
      setAvailable(entry.contentRect.width),
    )
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  const scale = available ? Math.min(1, available / width) : 1
  const height = width === 390 ? 410 : 720
  return (
    <div className="bx-canvas" ref={ref}>
      <div
        className="bx-device"
        style={{ width: width * scale, height: height * scale }}
      >
        <iframe
          title={title + ' preview'}
          src={url}
          width={width}
          height={height}
          style={{ width, height, transform: 'scale(' + scale + ')' }}
          referrerPolicy="same-origin"
        />
      </div>
    </div>
  )
}
export function Compare({
  pages,
  variants,
}: {
  pages: { id: string | number; title: string; preview?: string }[]
  variants: { id: string; label: string }[]
}) {
  const region = useId()
  const [open, setOpen] = useState(false)
  const [page, setPage] = useState('')
  const [left, setLeft] = useState('')
  const [right, setRight] = useState('')
  const [width, setWidth] = useState(390)
  const available = pages.filter((p) => p.preview)
  const placement = available.find((p) => String(p.id) === page) || available[0]
  if (!placement?.preview || variants.length < 2) return null
  return (
    <section className="bx-compare">
      <button
        type="button"
        className="bx-disclosure"
        aria-expanded={open}
        aria-controls={region}
        onClick={() => setOpen(!open)}
      >
        Compare variants
      </button>
      <div id={region} hidden={!open}>
        {open && (
          <>
            <div className="bx-toolbar">
              <label>
                Preview page
                <select
                  value={placement.id}
                  onChange={(e) => setPage(e.target.value)}
                >
                  {available.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Viewport
                <select
                  value={width}
                  onChange={(e) => setWidth(Number(e.target.value))}
                >
                  <option value={390}>Mobile (390px)</option>
                  <option value={1280}>Desktop (1280px)</option>
                </select>
              </label>
            </div>
            <div className="bx-pair">
              {[left || variants[0].id, right || variants[1].id].map(
                (variant, i) => {
                  const label = i ? 'Right variant' : 'Left variant'
                  const url = reviewURL(placement.preview!, variant)
                  return (
                    <div className="bx-preview" key={label}>
                      <div className="bx-preview-head">
                        <label>
                          {label}
                          <select
                            value={variant}
                            onChange={(e) =>
                              (i ? setRight : setLeft)(e.target.value)
                            }
                          >
                            {variants.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <a href={url} target="_blank" rel="noreferrer">
                          Review link
                        </a>
                      </div>
                      <PreviewFrame title={label} url={url} width={width} />
                    </div>
                  )
                },
              )}
            </div>
            <p className="bx-note">
              Review links open an editor preview and do not record exposures.
            </p>
          </>
        )}
      </div>
    </section>
  )
}
