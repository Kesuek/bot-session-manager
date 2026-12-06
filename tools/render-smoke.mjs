/**
 * Render smoke for bot-session-manager plugin.js — executes the REAL render
 * path (components invoked recursively, like React would) against SDK stubs
 * shaped like production (fmtDateTime is an Intl.DateTimeFormat instance, not
 * a function). Catches free identifiers and shape violations that
 * node --check / esbuild / pure-helper fixtures cannot see.
 *
 * Usage: node tools/render-smoke.mjs      Exit 0 = clean, 1 = a throw.
 */
import { readFileSync, readdirSync, existsSync, mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const agentNM = '/home/felix/.hermes/hermes-agent/node_modules'
const repo = join(dirname(fileURLToPath(import.meta.url)), '..')

/** pnpm layout: real packages under .pnpm/<name>@<ver>_…/node_modules/<name>. */
function pnpmDir(pkg) {
  for (const d of readdirSync(join(agentNM, '.pnpm'))) {
    if (!d.startsWith(pkg + '@')) continue
    const dir = join(agentNM, '.pnpm', d, 'node_modules', pkg)
    if (existsSync(dir)) return dir
  }
  return existsSync(join(agentNM, pkg)) ? join(agentNM, pkg) : null
}

const NOW = Math.floor(Date.now() / 1000)
const T0S = Math.floor(Date.now() / 1000) // fixture epoch SECONDS (gateway contract, state.db)

/* ---- fixtures (gateway-response-shaped) ---------------------------------- */
const F = {
  live: { sessions: [
    { id: 'sess-botchat', resolved_id: 'sess-botchat', title: 'Bot Chat', chat_type: 'dm', preview: 'Feedback der check',
      started_at: T0S - 90, last_active: NOW - 30, message_count: 42, hidden: true }
  ], hiddenNotListed: false },
  active: { sessions: [ { id: 'sess-botchat', current: true, status: 'working' } ] },
  roster: { profiles: [
    { name: 'coder', display_name: 'Coder',
      canonical_session: { id: 'root-1', resolved_id: 'sess-botchat', title: 'Bot Chat', root_title: 'Bot Chat', preview: '', started_at: T0S - 90, last_active: NOW - 30, message_count: 42 },
      worker_session: { id: 'w1', source: 'kanban', title: 'kanban w', last_active: NOW - 500 } }
  ] },
  stored: { scope: 'stored', sessions: [
    { id: 'topicA', resolved_id: 'topicA', title: 'KlugX Topic', chat_type: 'dm', cwd: '/home/felix/projects/klugx',
      started_at: T0S - 6 * 3600, last_active: NOW - 600, message_count: 5 }
  ] },
  tree: { projects: [
    { id: 'p-klugx', slug: 'klugx', name: 'KlugX', primary_path: '/home/felix/projects/klugx',
      sessions: [ { id: 'topicA', resolved_id: 'topicA', title: 'KlugX Topic', cwd: '/home/felix/projects/klugx', started_at: T0S - 6 * 3600, last_active: NOW - 600, message_count: 5 } ] }
  ] },
  projects: { projects: [ { id: 'p-klugx', slug: 'klugx', name: 'KlugX', primary_path: '/home/felix/projects/klugx', board_slug: 'klugx', archived: false } ], active_id: 'p-klugx' },
  info: { id: 'sess-botchat', profile_name: 'coder', cwd: '/home/felix/projects/klugx',
    started_at: T0S - 90, message_count: 42,
    project: { id: 'p-klugx', slug: 'klugx', name: 'KlugX', primary_path: '/home/felix/projects/klugx' } },
  subs: { sessions: [ { session_id: 'sess-botchat', subagents: 2, background: 1 } ] },
  roomList: { rooms: [
    { room_id: 'room-1', name: 'Fleet-Wartung', members: [ 'proxmox', 'default' ], updated_at: T0S - 60 }
  ] },
  roomState: { room_id: 'room-1', driver_status: { working: true }, members: [ 'proxmox', 'default' ] },
  forCwd: { project: { id: 'p-klugx', slug: 'klugx', name: 'KlugX', primary_path: '/home/felix/projects/klugx' } }
}
const dispatch = key => {
  const k = JSON.stringify(key || [])
  if (k.includes('info')) return F.info
  if (k.includes('for-cwd')) return F.forCwd
  if (k.includes('active')) return F.active
  if (k.includes('sub-roster')) return F.subs
  if (k.includes('children')) return { subagents: [ { child_session_id: 'sess-child-1', session_id: 'sess-child-1', title: 'Mini-Fix (coder)', source: 'kanban' } ] }
  if (k.includes('tree')) return F.tree
  if (k.includes('projects')) return F.projects
  if (k.includes('room')) return F.roomState
  if (k.includes('rooms')) return F.roomList
  if (k.includes('stored')) return F.stored
  if (k.includes('roster')) return F.roster
  if (k.includes('live') || k.includes('sessions')) return F.live
  return null
}

/* ---- SDK stub (production shapes!) --------------------------------------- */
const sdkJs = `
export const cn = (...a) => a.filter(Boolean).join(' ')
export const haptic = () => {}
export const host = {
  navigate: () => {}, notify: () => {}, status: () => ({}), logs: () => {},
  request: async (verb, params) => { throw new Error('host.request not stubbed: ' + verb + ' ' + JSON.stringify(params)) },
  onEvent: () => () => {},
  state: {
    activeSessionId: { get: () => 'sess-botchat' },
    cwd: { get: () => '/home/felix' },
    gateway: { get: () => 'local' },
    model: { get: () => 'test' },
    profile: { get: () => 'default' }
  },
  composer: { getDraft: async () => null, setDraft: async () => true, insertText: async () => true, submit: async () => true, focus: () => {} }
}
export const fmtDateTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
export const relativeTime = () => 'recently'
export const profileColor = () => '#888'
export const profileColorSoft = () => 'rgba(0,0,0,.1)'
export const useValue = a => (a && typeof a.get === 'function' ? a.get() : a)
export const atom = init => { let v = init; return { get: () => v, set: next => { v = typeof next === 'function' ? next(v) : next } } }
export const computed = (...a) => ({ get: () => null })
export const queryClient = { invalidateQueries: () => {} }
export function useQuery(def) {
  const k = JSON.stringify((def && def.queryKey) || [])
  const F = globalThis.__F__ || {}
  if (k.includes('info')) return wrap(F.info)
  if (k.includes('for-cwd')) return wrap(F.forCwd)
  if (k.includes('active')) return wrap(F.active)
  if (k.includes('sub-roster')) return wrap(F.subs)
  if (k.includes('children')) return wrap({ subagents: [ { child_session_id: 'sess-child-1', session_id: 'sess-child-1', title: 'Mini-Fix (coder)', source: 'kanban' } ] })
  if (k.includes('tree')) return wrap(F.tree)
  if (k.includes('projects')) return wrap(F.projects)
  if (k.includes('rooms')) return wrap(F.roomList)
  if (k.includes('room')) return wrap(F.roomState)
  if (k.includes('stored')) return wrap(F.stored)
  if (k.includes('roster')) return wrap(F.roster)
  if (k.includes('live') || k.includes('sessions')) return wrap(F.live)
  return wrap(null)
}
function wrap(data) { return { data, isError: false, error: undefined, isFetching: false, isLoading: false, dataUpdatedAt: Date.now(), refetch: () => {} } }
export const useMutation = () => ({ mutate: () => {}, isPending: false })
export const useQueryClient = () => ({ invalidateQueries: () => {} })
export const Badge = 'Badge'
export const CopyButton = 'CopyButton'
export const DisclosureCaret = 'DisclosureCaret'
export const ErrorState = 'ErrorState'
export const StatusDot = 'StatusDot'
export const Switch = 'Switch'
export const PANES_AREA = 'panes'
export const STATUSBAR_AREAS = { left: 'statusBar.left', right: 'statusBar.right' }
export const PALETTE_AREA = 'palette'
export const ROUTES_AREA = 'routes'
export const SIDEBAR_NAV_AREA = 'sidebar-nav'
`
const dispatchWrap = null // removed — useQuery in the stub is self-contained

/* ---- temp module tree ----------------------------------------------------- */
const temp = mkdtempSync(join(tmpdir(), 'bsm-smoke-'))
mkdirSync(join(temp, 'node_modules', '@hermes', 'plugin-sdk'), { recursive: true })
mkdirSync(join(temp, 'node_modules', 'react'), { recursive: true })
writeFileSync(join(temp, 'node_modules', '@hermes', 'plugin-sdk', 'index.mjs'), sdkJs)
writeFileSync(join(temp, 'node_modules', '@hermes', 'plugin-sdk', 'package.json'),
  JSON.stringify({ name: '@hermes/plugin-sdk', type: 'module', main: './index.mjs' }))

// Real react + react-dom/server from the hermes-agent tree (pnpm layout).
const reactDir = pnpmDir('react')
const domDir = pnpmDir('react-dom')
if (!reactDir || !domDir) { console.error('FAIL: react/react-dom not located under ' + agentNM); process.exit(1) }
const jsxReal = require(join(reactDir, 'jsx-runtime.js'))
writeFileSync(join(temp, 'node_modules', 'react', 'jsx-runtime.js'),
  `import * as XRJ from ${JSON.stringify(join(reactDir, 'jsx-runtime.js'))}\nexport const jsx = XRJ.jsx\nexport const jsxs = XRJ.jsxs\nexport const Fragment = XRJ.Fragment\nexport const useEffect = () => {}\n`)
writeFileSync(join(temp, 'node_modules', 'react', 'package.json'),
  JSON.stringify({ name: 'react', type: 'module', main: './jsx-runtime.js', exports: { '.': './jsx-runtime.js', './jsx-runtime': './jsx-runtime.js' } }))
let serverM = null
for (const cand of ['server.node.js', 'server.js']) {
  const p = join(domDir, cand)
  if (existsSync(p)) { try { serverM = require(p); break } catch {} }
}

/* ---- load plugin, call register, render each contribution ------------------ */
const src = readFileSync(join(repo, 'plugin.js'), 'utf8')
const pluginPath = join(temp, 'plugin-under-test.mjs')
writeFileSync(pluginPath, src)
const mod = await import(pluginPath)

globalThis.__F__ = F
const registered = []
const ctx = {
  register: c => registered.push(c),
  storage: { get: () => null, set: () => {}, remove: () => {} },
  i18n: { register: () => {}, t: k => `[${k}]` },
  rest: async () => ({}),
  socket: () => ({})
}
mod.default.register(ctx)

const renderables = registered.filter(c => typeof c.render === 'function')
if (!renderables.length) { console.error('FAIL: no renderable contribution'); process.exit(1) }

const MAX_DEPTH = 60
function walk(el, depth) {
  if (depth > MAX_DEPTH) throw new Error('render depth exceeded')
  if (el == null || typeof el === 'boolean' || typeof el === 'string' || typeof el === 'number') return
  if (Array.isArray(el)) { for (const c of el) walk(c, depth + 1); return }
  if (typeof el.type === 'function') { walk(el.type(el.props || {}), depth + 1); return }
  walk((el.props || {}).children, depth + 1)
}
function textOf(el, depth = 0, out = []) {
  if (depth > MAX_DEPTH || el == null) return out
  if (typeof el === 'string' || typeof el === 'number') { out.push(String(el)); return out }
  if (typeof el === 'boolean') return out
  if (Array.isArray(el)) { for (const c of el) textOf(c, depth + 1, out); return out }
  if (typeof el.type === 'function') { textOf(el.type(el.props || {}), depth + 1, out); return out }
  const kids = (el.props || {}).children
  if (kids != null) textOf(kids, depth + 1, out)
  return out
}

const fails = []
for (const c of renderables) {
  try {
    const el = c.render()
    walk(el, 0)
    let html = null
    if (serverM && serverM.renderToStaticMarkup) {
      try { html = serverM.renderToStaticMarkup(el) } catch (e) { fails.push(`ReactDOM render threw (${c.id || c.area}): ${e.message}`) }
    }
    const text = textOf(el).join(' | ')
    console.log(`OK   ${(c.area || '?')}:${c.id || ''}  html=${html ? String(html.length) : 'n/a'}  text="${text.slice(0, 140)}"`)
    if (c.id === 'pane' && html) {
      for (const want of ['Bot-Chats', 'KlugX Topic', 'Fleet-Wartung', 'Start', 'Coder']) {
        if (!html.includes(want)) fails.push(`pane HTML missing "${want}"`)
      }
    }
  } catch (e) {
    fails.push(`${c.area || '?'}:${c.id || ''} threw: ${e.message}\n${(e.stack || '').split('\n').slice(0, 4).join('\n')}`)
  }
}
if (fails.length) { console.error('\nFAILURES:\n' + fails.join('\n')); rmSync(temp, { recursive: true, force: true }); process.exit(1) }
rmSync(temp, { recursive: true, force: true })
console.log('\nRENDER SMOKE: ALL PASS')
