'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { BookOpen, CircleHelp, ClipboardCheck, Database, Search, ShieldCheck, Wrench } from 'lucide-react'
import type { ReactNode } from 'react'

const links = [
  { href: '/', label: 'Ask', icon: Search }, { href: '/sources', label: 'Sources', icon: Database },
  { href: '/evaluation', label: 'Evaluation', icon: ClipboardCheck }, { href: '/governance', label: 'About', icon: CircleHelp }, { href: '/debug', label: 'Debug Center', icon: Wrench },
]
export function SiteShell({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  return <div className="site-frame">
    <header className="site-header"><Link className="brand" href="/" aria-label="Citewise home"><span className="brand-mark"><BookOpen size={19} /></span><span>Citewise<small>DOCUMENT ANSWERS</small></span></Link>
      <nav className="main-nav" aria-label="Main navigation">{links.map(({ href, label, icon: Icon }) => <Link key={href} href={href} aria-current={pathname === href ? 'page' : undefined} className={pathname === href ? 'nav-link active' : 'nav-link'}><Icon size={15} /><span>{label}</span></Link>)}</nav>
      <span className="shell-status"><span className="status-dot" /> SOURCE-LOCKED</span>
    </header>
    <main className="site-main">{children}</main>
    <footer className="site-footer"><span><ShieldCheck size={14} /> Educational only. Not financial advice.</span><span>Grounded exclusively in the listed Investor.gov pages.</span></footer>
  </div>
}
