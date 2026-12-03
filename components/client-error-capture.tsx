'use client'
import { useEffect } from 'react'

export const CLIENT_ERRORS_KEY = 'citewise.client-errors.v1'
type ClientError = { message: string; route: string; timestamp: string }
export function ClientErrorCapture() {
  useEffect(() => {
    const addError = (message: string) => {
      try {
        const prior = JSON.parse(window.localStorage.getItem(CLIENT_ERRORS_KEY) ?? '[]') as ClientError[]
        const entries = [...prior, { message: message.replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[redacted]').replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[email]').replace(/[\r\n]/g, ' ').slice(0, 180), route: window.location.pathname, timestamp: new Date().toISOString() }].slice(-50)
        window.localStorage.setItem(CLIENT_ERRORS_KEY, JSON.stringify(entries))
      } catch { /* Storage is optional. */ }
    }
    const onError = (event: ErrorEvent) => addError(event.message || 'Client error')
    const onRejection = (event: PromiseRejectionEvent) => addError(event.reason instanceof Error ? event.reason.message : 'Unhandled promise rejection')
    window.addEventListener('error', onError); window.addEventListener('unhandledrejection', onRejection)
    return () => { window.removeEventListener('error', onError); window.removeEventListener('unhandledrejection', onRejection) }
  }, [])
  return null
}
