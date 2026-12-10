'use client'
import React, { useEffect, useRef } from 'react'
export function Observation({
  children,
  ticket,
  endpoint,
  goal,
  consentCookie,
}: {
  children: React.ReactNode
  ticket: string
  endpoint: string
  goal: string
  consentCookie: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    let exposed: Promise<boolean> | undefined
    const allowed = () =>
      document.cookie.split('; ').includes(consentCookie) &&
      document.visibilityState === 'visible' &&
      !(document as any).prerendering
    const send = async (kind: string) => {
      if (!allowed()) return false
      try {
        return (
          await fetch(endpoint, {
            method: 'POST',
            keepalive: true,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ kind, ticket }),
          })
        ).ok
      } catch {
        return false
      }
    }
    const expose = () => {
      if (!allowed()) return Promise.resolve(false)
      exposed ??= send('exposure').then((ok) => {
        if (!ok) exposed = undefined
        return ok
      })
      return exposed
    }
    let visible = false
    const check = () => {
      if (visible && allowed()) void expose()
    }
    const observer = new IntersectionObserver((entries) => {
      visible = entries.some((e) => e.isIntersecting && e.intersectionRatio > 0)
      check()
    })
    const click = (e: MouseEvent) => {
      const node =
        e.target instanceof Element ? e.target.closest('[data-ab-goal]') : null
      if (
        node?.getAttribute('data-ab-goal') === goal &&
        element.contains(node) &&
        allowed()
      )
        void expose().then((ok) => ok && send('conversion'))
    }
    observer.observe(element)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('ab-consent-change', check)
    element.addEventListener('click', click)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('ab-consent-change', check)
      element.removeEventListener('click', click)
    }
  }, [ticket, endpoint, goal, consentCookie])
  return <div ref={ref}>{children}</div>
}


/** Tracks one page-level run exposure and its matching goal clicks. */
export function PageRunObservation({
  children, ticket, endpoint, goal, consentCookie,
}: {
  children: React.ReactNode
  ticket: string
  endpoint: string
  goal: string
  consentCookie: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    let exposed: Promise<boolean> | undefined
    const allowed = () =>
      document.cookie.split('; ').includes(consentCookie) &&
      document.visibilityState === 'visible' &&
      !(document as any).prerendering
    const send = async (kind: 'exposure' | 'conversion') => {
      if (!allowed()) return false
      try {
        const response = await fetch(endpoint, {
          method: 'POST', keepalive: true,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ kind, ticket }),
        })
        return response.ok
      } catch { return false }
    }
    const expose = () => {
      if (!allowed()) return Promise.resolve(false)
      exposed ??= send('exposure').then(ok => {
        if (!ok) exposed = undefined
        return ok
      })
      return exposed
    }
    let visible = false
    const observer = new IntersectionObserver(entries => {
      visible = entries.some(entry => entry.isIntersecting && entry.intersectionRatio > 0)
      if (visible && allowed()) void expose()
    })
    const check = () => { if (visible && allowed()) void expose() }
    const click = (event: MouseEvent) => {
      const node = event.target instanceof Element ? event.target.closest('[data-ab-goal]') : null
      if (node?.getAttribute('data-ab-goal') === goal && element.contains(node) && allowed())
        void expose().then(ok => ok && send('conversion'))
    }
    observer.observe(element)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('ab-consent-change', check)
    element.addEventListener('click', click)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('ab-consent-change', check)
      element.removeEventListener('click', click)
    }
  }, [ticket, endpoint, goal, consentCookie])
  return <div ref={ref}>{children}</div>
}
