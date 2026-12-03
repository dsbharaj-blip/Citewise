import { Analytics } from '@vercel/analytics/next'
import type { Metadata, Viewport } from 'next'
import { Geist, Geist_Mono } from 'next/font/google'
import { SiteShell } from '@/components/site-shell'
import { ClientErrorCapture } from '@/components/client-error-capture'
import './globals.css'

const geistSans = Geist({ subsets: ['latin'], variable: '--font-geist-sans' })
const geistMono = Geist_Mono({ subsets: ['latin'], variable: '--font-geist-mono' })

export const metadata: Metadata = {
  title: { default: 'Citewise — answers with receipts', template: '%s · Citewise' },
  description: 'A small source-grounded question-answering demo over public Investor.gov documents.',
  generator: 'Citewise',
}
export const viewport: Viewport = { colorScheme: 'light dark', themeColor: [{ media: '(prefers-color-scheme: light)', color: '#f6f7f5' }, { media: '(prefers-color-scheme: dark)', color: '#111411' }] }
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" className={`${geistSans.variable} ${geistMono.variable} bg-background`}><body className="font-sans antialiased"><SiteShell>{children}</SiteShell><ClientErrorCapture />{process.env.NODE_ENV === 'production' && <Analytics />}</body></html>
}
