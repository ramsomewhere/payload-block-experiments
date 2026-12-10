'use client'
import React, { useState } from 'react'
export function Consent() {
  const [saved, setSaved] = useState(false)
  function change(yes: boolean) {
    document.cookie =
      'ab-consent=' + (yes ? 'yes' : 'no') + '; Path=/; SameSite=Lax'
    window.dispatchEvent(new Event('ab-consent-change'))
    setSaved(yes)
  }
  return (
    <aside>
      <button onClick={() => change(true)}>Allow analytics</button>{' '}
      <button onClick={() => change(false)}>Withdraw consent</button>
      {saved && ' Analytics enabled'}
    </aside>
  )
}
export function Booking({ label, page }: { label: string; page: string }) {
  const [open, setOpen] = useState(false)
  return (
    <section>
      <button onClick={() => setOpen(!open)}>Details for {page}</button>
      {open && <span>Explore the schedule for this page.</span>}{' '}
      <a data-ab-goal="booking-click" href="/bookings">
        {label}
      </a>
    </section>
  )
}

export function DemoRequest() {
  const [status, setStatus] = useState('')
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault()
        const topic = new FormData(event.currentTarget).get('topic')
        setStatus('Submitting')
        try {
          const response = await fetch('/api/demo-requests', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ topic }),
          })
          setStatus(response.ok ? 'Request received' : 'Please try again')
        } catch {
          setStatus('Please try again')
        }
      }}
    >
      <label>
        Topic{' '}
        <select name="topic">
          <option value="product">Product</option>
          <option value="pricing">Pricing</option>
        </select>
      </label>
      <button
        disabled={status === 'Submitting' || status === 'Request received'}
      >
        Submit request
      </button>
      <p role="status">{status}</p>
    </form>
  )
}
