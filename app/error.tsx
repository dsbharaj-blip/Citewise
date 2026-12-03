'use client'
import { useEffect } from 'react'
export default function Error({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    try { const key = 'citewise.client-errors.v1'; const previous = JSON.parse(localStorage.getItem(key) ?? '[]'); localStorage.setItem(key, JSON.stringify([...previous, { message: 'Page failed to render', route: location.pathname, timestamp: new Date().toISOString() }].slice(-50))) } catch { /* Storage is optional. */ }
  }, [])
  return <main className="error-screen"><h1>Something went wrong</h1><p>The page could not be shown. No diagnostic details or secrets are displayed here.</p><button className="button button-primary" onClick={() => reset()}>Try again</button></main>
}
