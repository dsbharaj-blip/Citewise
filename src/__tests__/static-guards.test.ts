import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { SOURCES } from '../data/sources'
const root=process.cwd()
function files(dir:string):string[]{if(!fs.existsSync(dir))return[];return fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?files(path.join(dir,entry.name)):[path.join(dir,entry.name)])}
const sourceFiles=files(root).filter(file=>/\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(file)&&!/(?:node_modules|\.next|\.git|user_read_only_context|__tests__)/.test(file))
describe('static project guards',()=>{
 it('contains no dangerouslySetInnerHTML',()=>{const source=sourceFiles.map(file=>fs.readFileSync(file,'utf8')).join('\n');expect(source).not.toContain('dangerouslySetInnerHTML')})
 it('keeps browser storage in client files and private env access on the server',()=>{for(const file of sourceFiles){const source=fs.readFileSync(file,'utf8');if(/localStorage|sessionStorage/.test(source))expect(source.trimStart().startsWith("'use client'")||source.trimStart().startsWith('"use client"')).toBe(true);if(/process\.env\.(?!NEXT_PUBLIC_)/.test(source)&&/^\s*['"]use client['"]/.test(source))throw new Error(`Private env access in client file: ${path.relative(root,file)}`)}})
 it('does not publish sensitive env vars with NEXT_PUBLIC_',()=>{for(const file of sourceFiles){const source=fs.readFileSync(file,'utf8');expect(source).not.toMatch(/NEXT_PUBLIC_[A-Z0-9_]*(?:KEY|SECRET|TOKEN)[A-Z0-9_]*/i)}})
 it('uses no unregistered Investor.gov URLs outside tests',()=>{const allowed=new Set([...SOURCES.map(s=>s.url),'https://www.investor.gov']);for(const file of sourceFiles){const text=fs.readFileSync(file,'utf8');const urls=text.match(/https:\/\/www\.investor\.gov[^\s'"`)}\]]*/g)??[];for(const url of urls)expect(allowed.has(url.replace(/[),.;]+$/,''))).toBe(true)}})
 it('contains no obvious hard-coded API key assignment',()=>{for(const file of sourceFiles){const text=fs.readFileSync(file,'utf8');expect(text).not.toMatch(/(?:const|let|var)\s+\w*(?:key|secret|token)\w*\s*=\s*['"][A-Za-z0-9_-]{24,}['"]/i)}})
})
