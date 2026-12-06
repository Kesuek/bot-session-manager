/**
 * bot-session-manager — Hermes desktop plugin. PHASE 1 (read-only) + PHASE 2
 * (actions) per FROZEN design v1.1 (2026-12-06, adjudicated t_a6ca7670):
 * §2 (RPC map R1..R10), §3 (row model / groups), §4 (widget), §5 (A1..A4).
 * Import surface: @hermes/plugin-sdk + react/jsx-runtime only (disk door).
 *
 * Phase 1 rules baked in here:
 *  - No plugin.yaml / no backend (two-door contract, adjudication P1-5).
 *  - Fail-loud: a failed or transport-gated feed renders a hint, never a
 *    "nothing exists" blank (design §0; P1-2 for the stored leg).
 *  - Nothing is guessed from $HOME — project/board resolution only through
 *    projects.for_cwd / R5 (design §4 rules 3-6).
 *  - Ids are keyed tip-first everywhere: `resolved_id ?? id` (P1-4).
 *  - Badges branch ONLY on the served status subset `idle|starting|waiting|
 *    working` (P1-6); `preview` of session.active_list is never wired (dead
 *    column). `blocked` rooms render their own error chip (D-11/P2-1).
 *  - Kanban link is link-only: card counts are DEFERRED (D-07/P1-5) — the
 *    link text is the resolved board_slug; null board_slug renders `—` and
 *    never navigates blind (P2-8).
 *
 * Phase 2 rules (§5, FROZEN):
 *  - A2 rotation = the canonical mint flow, verbatim: fail-closed title probe
 *    `session.list { title, include_hidden }` FIRST (a probe failure never
 *    mints, never forks), then `session.create { title, hidden: true,
 *    parent_session_id, idempotency_key }` with the `profile` param routing
 *    host-scoped through the bot's authority (requestForBot semantics, one
 *    warm-up-window retry — P2-5). Confirm dialog names the current
 *    generation id + the new title; on success R1/R3 invalidate, the new
 *    chat opens, and the old generation stays rendered in Bot-Chats marked
 *    "superseded" (never archived by this action). TOCTOU honest note: the
 *    guard is snapshot-checked at click; between check and create the chat
 *    can open a turn — the mint flow is turn-safe, so no extra fence.
 *  - A3 archive = `session.archive { session_id, archived, profile? }`
 *    lineage-wide; every Bot-Chat-lane row keeps the affordance DISABLED
 *    with the exact reason (rotate instead; P1-3 title retirement); topic
 *    dialogs document the un-hide side effect; un-archive stays available.
 *  - A4 member invite/remove: no member-update RPC exists (D-08) — the
 *    affordances render disabled with the exact FROZEN reason, feature-
 *    detected via `groups.capabilities.methods`; a future advertised method
 *    is named honestly, never fired (params must be re-verified first).
 *  - Info chip: the "session.info unavailable" chip only renders when ALL
 *    widget sources deliver empty fields (infoQ + picker/projRow + roster);
 *    filled fallbacks keep unavailable fields quietly at `—` (no chip).
 */

import {
  host,
  haptic,
  useValue,
  atom,
  queryClient,
  useQuery,
  Badge,
  CopyButton,
  ConfirmDialog,
  DisclosureCaret,
  ErrorState,
  StatusDot,
  Switch,
  PANES_AREA,
  STATUSBAR_AREAS,
  PALETTE_AREA,
  cn,
  relativeTime,
  fmtDateTime,
  profileColor,
  profileColorSoft
} from '@hermes/plugin-sdk'
import { jsx, jsxs, Fragment } from 'react/jsx-runtime'
import { useEffect } from 'react'

const ID = 'bot-session-manager'
const PANE_ID = `${ID}:pane`

/* Roster liveness constants — FROZEN (copied from hermes-bots row-helpers.ts). */
export const ACTIVE_WINDOW_S = 90
export const WORKER_ACTIVE_WINDOW_S = 150
export const POLL_MS = 5000

const TREE_PREVIEW_LIMIT = 25
const PROJLIST_STALE_MS = 10 * 60 * 1000 // R10 projects.list cached ~10 min per connection

/** Module-scope atoms (body-scoped atoms lose every write between paints). */
const $fBot = atom([]) // profile labels to KEEP; [] = all
const $fSource = atom('') // '' = all sources, else one source value seen in feeds
const $fProject = atom('') // '' = all, else project id
const $sort = atom('lastActive') // 'lastActive' (default) | 'started'
const $showWorkers = atom(false) // Workers group visibility, persisted (D-05)
const $selected = atom(null) // selected row id (widget target)
const $expanded = atom({}) // parent row id -> children expanded
const $groupsOpen = atom({}) // group id -> expanded (bots/topics/rooms/workers)
const $pending = atom(null) // pending confirm action (A2/A3 dialogs; a selection clears it — A1 polish)
const $superseded = atom({}) // profile label -> [old-generation ids, newest first] (A2 rail 3 bookkeeping)

/* Phase-2 action contracts (design §5, FROZEN reason texts — verbatim). */
const ROTATE_PROBE_LIMIT = 200 // PROFILE_SESSION_LIST_LIMIT of the mint flow (canonical-chat.ts)
const WARMUP_RETRY_MS = 2500 // P2-5: exactly ONE retry through the warm-up window
const CANONICAL_TITLE_FALLBACK = 'Bot Chat' // store constant (persistence CANONICAL_BOT_CHAT_TITLE, titles.py)
const A2_MIDTURN_REASON =
  'chat is mid-turn / waiting on you — rotation would kill a turn' // A2 rail 1, verbatim (served subset, P1-6)
const A3_LANE_REASON =
  'canonical lane: rotate instead — archive is lineage-wide and would retire the lane\u2019s canonical title and un-hide the lineage' // A3 rule 1, verbatim
const A3_MIDTURN_REASON = 'mid-turn / waiting' // A3 guards, verbatim
const A4_ROSTER_REASON =
  'roster change not supported on this gateway build (roster is seated at room creation; disband + re-create required)' // A4, verbatim
const CROSS_CONN_OPEN_REASON = 'cross-connection open not supported yet' // A1 guard, D-09 dependency

/* Feature-detect cache, per (gateway, verb) for the pane session (P2-11):
 * a gateway change rotates the connection id, which rotates the key. */
const ABSENT = new Set()

const LOCAL_SCOPE = 'local'

function connScope() {
  const raw = host && host.state && host.state.connectionId
  const conn = raw ? raw.get() : null
  return String(conn || LOCAL_SCOPE)
}

function absentKey(conn, verb) {
  return `${conn}::${verb}`
}

/** Feature-detect verdict readers: true when this gateway refused the shape before. */
export function isVerbAbsent(conn, verb) {
  return ABSENT.has(absentKey(String(conn || connScope()), verb))
}

function markAbsent(conn, verb) {
  ABSENT.add(absentKey(String(conn || connScope()), verb))
}

/**
 * Absence = the gateway refused the CALL SHAPE (invalid_params / unknown
 * method). A permission error is never masked as absence (design §2 rule);
 * anything else rethrows so the pane renders an ErrorState (fail-loud).
 */
function isAbsentError(err) {
  const msg = String((err && err.message) || err || '')
  const absent = /invalid_params|invalid param|unknown param|missing param|unknown method|method[-_ ]not[-_ ]found|no such method|not registered|unsupported method/i
  const denied = /permission|denied|forbidden/i
  return absent.test(msg) && !denied.test(msg)
}

function asArray(v) {
  return Array.isArray(v) ? v : []
}

/* ── Query keys (design §1: every key prefixed by the connection id) ─────── */

export function sessionsKey() {
  return [ID, 'live', connScope()]
}
export function activeListKey() {
  return [ID, 'active', connScope()]
}
export function rosterKey() {
  return [ID, 'roster', connScope()]
}
export function storedKey() {
  return [ID, 'stored', connScope()]
}
export function roomKey(roomId) {
  return [ID, 'room', connScope(), roomId]
}
export function subagentRosterKey() {
  return [ID, 'sub-roster', connScope()]
}
export function projectKey() {
  return [ID, 'projects', connScope()]
}
/* Additive keys (same scoping rule). */
export function treeKey() {
  return [ID, 'tree', connScope()]
}
export function forCwdKey(cwd) {
  return [ID, 'for-cwd', connScope(), cwd]
}
export function infoKey(sessionId) {
  return [ID, 'info', connScope(), sessionId]
}
export function subagentListKey(sessionId) {
  return [ID, 'children', connScope(), sessionId]
}

/* ── R1..R10 fetchers — signatures FROZEN to design §2 ────────────────────── */

/** R1 — live feed incl. hidden Bot-Chats. Single legacy-gateway fallback
 * (retry once WITHOUT include_hidden + permanent hint), D-04/P2-11. */
export async function fetchLiveSessions() {
  const conn = connScope()
  if (isVerbAbsent(conn, 'session.list.include_hidden')) {
    const res = await host.request('session.list', { limit: 200 })
    return { sessions: asArray(res && res.sessions), hiddenNotListed: true }
  }
  try {
    const res = await host.request('session.list', { include_hidden: true, limit: 200 })
    return { sessions: asArray(res && res.sessions), hiddenNotListed: false }
  } catch (err) {
    if (isAbsentError(err)) {
      markAbsent(conn, 'session.list.include_hidden')
      const res = await host.request('session.list', { limit: 200 })
      return { sessions: asArray(res && res.sessions), hiddenNotListed: true }
    }
    throw err
  }
}

/** R2 — liveness/badge feed (hidden chats included by design, D-02). */
export async function fetchActiveList() {
  const current = (() => {
    const raw = host && host.state && host.state.activeSessionId
    return raw ? String(raw.get() || '') : ''
  })()
  const res = await host.request('session.active_list', { current_session_id: current })
  return { sessions: asArray(res && res.sessions) }
}

/** R3 — profile/bot roster (union within the active gateway, D-09). */
export async function fetchRoster() {
  const res = await host.request('profiles.list', { include_sessions: true })
  return { profiles: asArray((res && res.profiles) || (res && res.items) || res) }
}

/** R4 — stored picker leg. An EMPTY answer is transport-gated (P1-2) and is
 * surfaced by the pane as a degraded hint, never as "no stored sessions". */
export async function fetchStoredPage() {
  const res = await host.request('session.list', { scope: 'stored', include_hidden: true, picker: true, limit: 200 })
  return { sessions: asArray(res && res.sessions), scope: (res && res.scope) || 'stored' }
}

/** R4′ — project-scoped stored rows (StoredSessionRow facts) via projects.tree
 * bulk preview (rows only exist per project; Bot-Chats/$HOME never covered). */
export async function fetchProjectTree() {
  const res = await host.request('projects.tree', { preview_limit: TREE_PREVIEW_LIMIT })
  return collectTreeRows(res)
}

/** R4′ deep leg — one project's fully hydrated rows. */
export async function fetchProjectStoredRows(projectId) {
  const res = await host.request('projects.project_sessions', { project_id: projectId })
  const node = res && res.project
  return collectTreeRows({ projects: node ? [node] : [] })
}

/** R5 — per-selection banner info; params EXACTLY { session_id }. */
export async function fetchSessionInfo(sessionId) {
  return host.request('session.info', { session_id: String(sessionId || '') })
}

/** R6 — live children of one session (owner-scoped). */
export async function fetchSubagentList(sessionId) {
  const res = await host.request('subagent.list', { session_id: String(sessionId || '') })
  return { subagents: asArray(res && res.subagents) }
}

/** R6 companion — per-session live-children counts (children chips). */
export async function fetchSubagentRoster() {
  const res = await host.request('subagent.roster', {})
  return { sessions: asArray(res && res.sessions) }
}

/** R8-companion — `groups.capabilities` (A4 feature-detect): the `methods`
 * list answers whether a member-update method exists at all (D-08: none
 * does today, so the answer is cached per connection and degrades to the
 * disabled state per §2: absent-shape errors mark the verb, permission
 * errors rethrow fail-loud). */
export async function fetchGroupCapabilities() {
  const conn = connScope()
  if (isVerbAbsent(conn, 'groups.capabilities')) {
    return { methods: [], unavailable: true }
  }
  try {
    const res = await host.request('groups.capabilities', {})
    return { methods: asArray(res && res.methods), unavailable: false }
  } catch (err) {
    if (isAbsentError(err)) {
      markAbsent(conn, 'groups.capabilities')
      return { methods: [], unavailable: true }
    }
    throw err
  }
}

/** R7 — hosted rooms, most recently changed first (disbanded hidden via abs). */
export async function fetchRooms() {
  const res = await host.request('groups.list', { limit: 50 })
  return { rooms: asArray(res && res.rooms) }
}

/** R8 — one room's live state (driver_status; member chips). */
export async function fetchRoomState(roomId) {
  return host.request('groups.state', { room_id: String(roomId || '') })
}

/** R9 — the ONLY directory→project door (no $HOME guessing). */
export async function resolveProjectForCwd(cwd) {
  if (!cwd) return { project: null, cwd: '', branch: '' }
  return host.request('projects.for_cwd', { cwd: String(cwd) })
}

/** R10 — project inventory (board_slug labels; contains archived rows). */
export async function fetchProjects() {
  const res = await host.request('projects.list', {})
  return { projects: asArray(res && res.projects), active_id: res ? res.active_id : null }
}

/* ── Row model (design §3, FROZEN discriminated union) ────────────────────── */

function makeRow(kind, fields) {
  return Object.assign(
    {
      kind,
      id: '',
      title: '',
      source: null,
      botProfile: null,
      startedAt: null,
      lastActive: null,
      messageCount: 0,
      badge: null,
      hidden: false,
      archived: false,
      compressed: false,
      workerActive: false,
      childCount: 0,
      locations: [],
      projectHint: null
    },
    fields
  )
}

/** Tip-first identity of any served row (P1-4): `resolved_id ?? id`. */
export function tipIdOf(row) {
  if (!row) return ''
  const t = row.resolved_id ?? row.id ?? row.session_id ?? row.session_key
  return t == null ? '' : String(t)
}

function badgeStatusOf(status) {
  // Served subset ONLY: idle | starting | waiting | working (P1-6).
  if (status === 'waiting') return 'waiting'
  if (status === 'working' || status === 'starting') return 'working'
  return null
}

/** Badge derivation (design §2 R2/R3/R8, FROZEN). Pure. */
export function deriveBadge({ status, workerLastActive, driverStatus, now }) {
  const nowS = now == null ? Date.now() / 1000 : now
  if (driverStatus) {
    if (driverStatus.blocked) return 'blocked' // D-11/P2-1: its own chip, never badgeless
    const pending = asArray(driverStatus.pending_actions)
    if (pending.some(pa => pa && (pa.kind === 'approval' || String(pa.task_id || pa.taskId || '').startsWith('prepare:')))) {
      return 'waiting'
    }
    if (driverStatus.working || driverStatus.running) return 'working'
    return null
  }
  if (workerLastActive != null && nowS - workerLastActive < WORKER_ACTIVE_WINDOW_S) return 'working'
  return badgeStatusOf(status)
}

/** workerActiveAt (hermes-bots row-helpers.ts:92-96): freshest kanban/tool
 * worker looks alive within WORKER_ACTIVE_WINDOW_S. Older gateways omit
 * worker_session ⇒ always false (documented degradation). */
export function workerActiveAt(bot, now) {
  const nowS = now == null ? Date.now() / 1000 : now
  const w = bot && bot.worker_session
  const ts = w ? Number(w.last_active || 0) : 0
  return Boolean(ts && nowS - ts < WORKER_ACTIVE_WINDOW_S)
}

/* ── Phase-2 action helpers (design §5, FROZEN) ───────────────────────────── */

/** Is the row's served R2 status mid-turn? Served subset only (P1-6):
 * idle | starting | waiting | working — no `streaming` value exists. */
export function isMidTurnStatus(status) {
  return status === 'working' || status === 'starting' || status === 'waiting'
}

/** A2 rail 1 — rotation disabled reason for the bot's current canonical chat. */
export function rotateGuard(chatStatus) {
  if (isMidTurnStatus(chatStatus)) return A2_MIDTURN_REASON
  return null
}

/** A3 affordance per session row: label + disabled reason (null = allowed).
 * The lane-level disable (Bot-Chat rows) is decided by the caller: the
 * affordance stays rendered disabled with the verbatim lane reason. */
export function archiveGuard({ chatStatus, archived } = {}) {
  const label = archived ? 'Unarchive' : 'Archive'
  if (isMidTurnStatus(chatStatus)) return { label, disabled: true, reason: A3_MIDTURN_REASON }
  return { label, disabled: false, reason: null }
}

/** A4 — the disabled reason for room member invite/remove affordances.
 * FROZEN: no member-update method exists today (D-08); when a future gateway
 * advertises one via `groups.capabilities.methods` it is named honestly and
 * still not fired (method names + params must be re-verified at wiring time).
 * The spec's capability gate additionally blocks on active/retryable work
 * (R8 driver_status: working|running|pending_actions|member_activity). */
export function memberChangeReason({ methods, driverStatus } = {}) {
  const advertised = asArray(methods).find(m => /member/i.test(String(m)))
  let reason = advertised
    ? `${A4_ROSTER_REASON} [advertised method \u201C${String(advertised)}\u201D exists but is not wired — params need re-verification before any call]`
    : A4_ROSTER_REASON
  const ds = driverStatus || {}
  const active =
    Boolean(ds.working) || Boolean(ds.running) ||
    asArray(ds.pending_actions).length > 0 || asArray(ds.member_activity).length > 0
  if (active) {
    const detail = ds.blocked
      ? 'blocked'
      : asArray(ds.pending_actions).length
        ? 'pending actions'
        : asArray(ds.member_activity).length
          ? 'member activity'
          : ds.working ? 'working' : 'running'
    reason += ` \u2014 room has active/retryable work (${detail})`
  }
  return reason
}

/** A2 mechanics — classify a session.create reply against the known current
 * generation id. `minted` true when a NEW generation came back (stored id of
 * the freshly staged row, or a lazy row whose only id is a new runtime id);
 * `adopted` true when the gateway resolved the titled create to the CURRENT
 * chat (anti-fork: the live title holder stays — gateways skip deliberately
 * archived holders instead, so no fork exists in either branch). Pure. */
export function classifyCreateReply(reply, currentGenId) {
  const cur = String(currentGenId || '')
  const stored = String((reply && reply.stored_session_id) || '')
  const runtime = String((reply && reply.session_id) || '')
  if (stored && stored !== cur) return { minted: true, adopted: false, newId: stored, runtime }
  if (!stored && runtime && runtime !== cur) return { minted: true, adopted: false, newId: null, runtime }
  return { minted: false, adopted: true, newId: null, runtime: runtime || stored }
}

/** A2 rail 3 — superseded bookkeeping: profile label -> [old generations,
 * newest first] (cap 8 per bot: lane rotations of a lane itself are rare;
 * the cap keeps ctx.storage honest). Returns a NEW map (pure). */
export function addSuperseded(byProfile, profileLabel, oldGenId) {
  const key = String(profileLabel || '')
  const id = String(oldGenId || '')
  if (!key || !id) return byProfile
  const prev = asArray(byProfile && byProfile[key]).map(String).filter(x => x !== id)
  return Object.assign({}, byProfile, { [key]: [id, ...prev].slice(0, 8) })
}

/** The id-set every superseded old generation is keyed under (pure). */
export function supersededIdSet(byProfile) {
  const set = new Set()
  for (const list of Object.values(byProfile || {})) asArray(list).forEach(id => set.add(String(id)))
  return set
}

/** §5 info-chip polish: the "session.info unavailable" chip renders ONLY
 * when ALL widget sources deliver empty fields (infoQ + picker/projRow +
 * Roster) — the three fields the widget could have filled from them. With
 * any filled fallback field the chip stays away and the unavailable fields
 * render quietly at `—`. Pure. */
export function infoUnavailableChipWanted(fields) {
  if (!fields) return false
  return fields.botLabel === DASH && fields.start == null && fields.lastActive == null
}


/** Collect R4′ ProjectTreeSession rows out of a projects.tree node list.
 * Rows are keyed by BOTH the tip (resolved_id) and the root id so widget
 * lookups can walk the same tip-first precedence as everywhere else. */
function collectTreeRows(treeRes) {
  const byId = new Map()
  const push = (row, proj) => {
    if (!row || row.id == null) return
    const entry = {
      rowKey: String(row.resolved_id ?? row.id),
      rootKey: String(row.id),
      archived: Boolean(row.archived),
      compressed: row.continuation_kind === 'compression',
      hidden: Boolean(row.hidden),
      pinned: Boolean(row.pinned),
      parentSessionId: row.parent_session_id ?? null,
      lineageRootId: row._lineage_root_id ?? null,
      toolCallCount: row.tool_call_count ?? null,
      gitRepoRoot: row.git_repo_root ?? null,
      cwd: row.cwd ?? null,
      profile: row.profile ?? null,
      startedAt: row.started_at ?? null,
      lastActiveAt: row.last_active_at ?? null,
      messageCount: row.message_count ?? null,
      title: row.title ?? null,
      project: proj
    }
    byId.set(entry.rowKey, entry)
    byId.set(entry.rootKey, entry)
  }
  const walk = (node, proj) => {
    asArray(node && node.previewSessions).forEach(r => push(r, proj))
    asArray(node && node.repos).forEach(repo => {
      asArray(repo && repo.groups).forEach(lane => {
        asArray(lane && lane.sessions).forEach(r => push(r, proj))
      })
    })
  }
  for (const node of asArray(treeRes && treeRes.projects)) {
    const proj = { id: node.id, label: node.label, path: node.path ?? null }
    walk(node, proj)
  }
  return Array.from(new Map(byId, m => [m[0], m[1]]).values()).map((r, i) => Object.assign(r, { _k: i }))
}

function projectRowFor(projectRows, id) {
  const key = String(id || '')
  if (!key) return null
  let best = null
  for (const r of projectRows || []) {
    if (r.rowKey === key) return r
    if (r.rootKey === key && !best) best = r
  }
  return best
}

/**
 * Row model build (design §3, FROZEN shape). Pure: no IO.
 *  live        = fetchLiveSessions() result { sessions, hiddenNotListed }
 *  active      = R2 { sessions }
 *  stored      = R4 { sessions, scope }
 *  projectStored = R4′ rows (collectTreeRows shape), project-scoped only
 *  roster      = R3 { profiles }
 *  subRoster   = R6 companion { sessions }
 */
export function buildSessionRows({ live, active, stored, projectStored, roster, subRoster, superseded }) {
  const now = Date.now() / 1000
  const liveRows = asArray(live && live.sessions)
  const actRows = asArray(active && active.sessions)
  const storedRows = asArray(stored && stored.sessions)
  const projRows = Array.isArray(projectStored) ? projectStored : []
  const profiles = asArray(roster && (roster.profiles || roster.items) || roster)

  // A2 rail 3: ids retired by the rotation flow are shelved back into the
  // Bot-Chats group, marked superseded (their lane, not a topic). The map is
  // a profile-label -> ids[] store (addSuperseded); ids match tip-first.
  const supSet = supersededIdSet(superseded)
  const supProfileLabel = id => {
    const key = String(id || '')
    if (!key || !supSet.has(key)) return null
    for (const [label, ids] of Object.entries(superseded || {})) {
      if (asArray(ids).map(String).includes(key)) return label
    }
    return null
  }

  // R2 lookup, keyed tip-first.
  const actById = new Map()
  for (const r of actRows) {
    if (r && r.id != null) actById.set(String(r.resolved_id ?? r.id), r)
  }

  // Subagent counts (children:n chips — live children incl. background, P2-3).
  const childCounts = new Map()
  for (const s of asArray(subRoster && subRoster.sessions)) {
    if (s && s.session_id) {
      childCounts.set(String(s.session_id), {
        subagents: Number(s.subagents || 0),
        background: Number(s.background || 0)
      })
    }
  }

  // D-03: Bot-Chats membership = R3 triad ∩ feeds, ids keyed tip-first.
  const botIds = new Set()
  const profileByBotId = new Map()
  const botRows = []
  for (const p of profiles) {
    const canon = p && p.canonical_session
    if (!canon) continue
    const effId = String(canon.resolved_id ?? canon.id ?? '')
    if (!effId) continue
    botIds.add(effId)
    if (canon.id != null) botIds.add(String(canon.id))
    profileByBotId.set(effId, p)
    const label = p.display_name || p.name || effId
    const act = actById.get(effId)
    const workerStamp = p.worker_session ? Number(p.worker_session.last_active || 0) : 0
    const badge = deriveBadge({ status: act ? act.status : null, workerLastActive: workerStamp, now })
    botRows.push(
      makeRow('bot', {
        id: effId,
        title: p.name || label,
        subtitle: canon.title || '',
        source: String(canon.source || 'bot'),
        botProfile: label,
        profileName: p.name || label,
        startedAt: canon.started_at ?? null,
        lastActive: canon.last_active ?? (act ? act.last_active ?? null : null),
        messageCount: Number(canon.message_count || 0),
        badge,
        chatStatus: act ? act.status : null, // A2/A3 guard state (served subset, P1-6)
        workerActive: workerActiveAt(p, now),
        hidden: true,
        locations: [],
        projectHint: null
      })
    )
  }

  // A2 rail 3: superseded old generations render back into the Bot-Chats
  // group (marked superseded, never archived by the rotation action). Rows
  // matched by id OR tip-first id; deduped in supRows across both feeds.
  const supRows = new Map()
  const shelveSuperseded = (id, r, tip) => {
    const key = String(id)
    if (!key || supRows.has(key)) return
    const actKey = String(tip ?? key)
    const act = actById.get(actKey)
    supRows.set(key, makeRow('bot', {
      id: key,
      tipId: tip ? String(tip) : undefined,
      title: (r && (r.title || r.root_title)) || key,
      subtitle: 'superseded generation',
      source: String((r && r.source) || 'bot'),
      botProfile: supProfileLabel(key) || key,
      startedAt: (r && r.started_at) ?? null,
      lastActive: (r && (r.last_active ?? r.last_active_at)) ?? null,
      messageCount: Number((r && r.message_count) || 0),
      badge: badgeStatusOf(act && act.status),
      chatStatus: (act && act.status) || null, // guard state like every bot row
      hidden: true,
      superseded: true, // lane member: archive stays disabled with the lane reason
      locations: [],
      projectHint: null
    }))
  }

  const childCountFor = row => {
    const c = childCounts.get(String(row.id || '')) || childCounts.get(String(tipIdOf(row) || ''))
    if (!c) return 0
    return c.subagents + c.background
  }

  const topicRows = []
  const workerRows = []
  const pickerRows = new Map()

  // Live R1 rows.
  for (const r of liveRows) {
    const id = String(r.session_id ?? r.id ?? r.session_key ?? '')
    if (!id) continue
    const tip = String(r.resolved_id ?? r.id ?? id)
    if (botIds.has(tip) || botIds.has(id)) continue // hidden Bot-Chat lives in its own group (D-03)
    if (supSet.has(tip) || supSet.has(id)) { // A2 rail 3 — superseded lane member
      shelveSuperseded(supSet.has(tip) ? tip : id, r, tip)
      pickerRows.set(tip, r)
      pickerRows.set(id, r)
      continue
    }
    pickerRows.set(tip, r)
    pickerRows.set(id, r)
    const loc = []
    const projRow = projectRowFor(projRows, tip) || projectRowFor(projRows, id)
    const row = makeRow(r.source === 'cron' ? 'worker' : 'topic', {
      id,
      title: r.title || id,
      source: r.source ?? null,
      startedAt: r.started_at ?? null,
      lastActive: (actById.get(tip) && actById.get(tip).last_active) || null,
      messageCount: Number(r.message_count || 0),
      badge: badgeStatusOf(actById.get(tip) && actById.get(tip).status),
      chatStatus: (actById.get(tip) && actById.get(tip).status) || null, // A3 guard state
      childCount: 0,
      locations: loc,
      projectHint: projRow ? projRow.project : null
    })
    row.tipId = tip
    if (r.source === 'cron') {
      workerRows.push(row)
    } else {
      topicRows.push(row)
      row.childCount = childCountFor(row)
    }
  }

  // Closed/cold rows from the R4 stored picker leg (hidden-lineage excluded
  // via botIds; D-03 keeps unmatched rows in Topics honestly). Picker rows do
  // NOT carry archived/hidden facts (P1-1); those come only via R4′.
  for (const r of storedRows) {
    const id = String(r.session_id ?? r.id ?? '')
    if (!id) continue
    const tip = String(r.resolved_id ?? id)
    if (botIds.has(tip) || botIds.has(id)) continue
    if (supSet.has(tip) || supSet.has(id)) { // A2 rail 3 — superseded old gen, closed/cold
      shelveSuperseded(supSet.has(tip) ? tip : id, r, tip)
      pickerRows.set(tip, r)
      pickerRows.set(id, r)
      continue
    }
    const projRow = projectRowFor(projRows, tip) || projectRowFor(projRows, id)
    const kind = r.source === 'cron' ? 'worker' : 'topic'
    const seenLive = pickerRows.get(tip) || pickerRows.get(id)
    const row = makeRow(kind, {
      id,
      title: r.title || id,
      source: r.source ?? null,
      startedAt: r.started_at ?? null,
      lastActive: r.last_active_at ?? null,
      messageCount: Number(r.message_count || 0),
      badge: badgeStatusOf(actById.get(tip) && actById.get(tip).status),
      chatStatus: (actById.get(tip) && actById.get(tip).status) || null, // A3 guard state
      archived: Boolean(projRow && projRow.archived),
      compressed: Boolean(projRow && projRow.compressed),
      childCount: 0,
      locations: [r.cwd, r.workspace].filter(Boolean),
      projectHint: projRow ? projRow.project : null
    })
    row.tipId = tip
    pickerRows.set(tip, r)
    pickerRows.set(id, r)
    if (row.archived && kind === 'topic') {
      // archived sub-group (collapsed) from R4′ archived rows — project-scoped only
      row.archivedProject = projRow.project
      topicRows.push(row)
      continue
    }
    if (!seenLive) {
      if (kind === 'worker') workerRows.push(row)
      else {
        topicRows.push(row)
        row.childCount = childCountFor(row)
      }
    }
  }

  // Archive-only rows known only through R4′ (project-scoped; P1-1).
  const extraArchived = new Set(topicRows.filter(r => r.archived).map(r => r.id))
  for (const pr of projRows) {
    const id = pr.rowKey
    if (!id || pickerRows.get(id) || extraArchived.has(id)) continue
    if (botIds.has(id) || botIds.has(pr.rootKey)) continue
    if (!pr.archived) continue
    const row = makeRow('topic', {
      id,
      title: pr.title || id,
      source: null,
      startedAt: pr.startedAt,
      lastActive: pr.lastActiveAt,
      messageCount: Number(pr.messageCount || 0),
      archived: true,
      compressed: pr.compressed,
      locations: [pr.cwd, pr.gitRepoRoot].filter(Boolean),
      projectHint: pr.project
    })
    row.archivedProject = pr.project
    topicRows.push(row)
  }

  // A2 rail 3 flush: the superseded rows joined botRows last (current lane
  // heads stay first, the default sort still orders inside the group).
  for (const sup of supRows.values()) botRows.push(sup)

  return {
    botRows,
    topicRows,
    workerRows,
    actById,
    pickerRows,
    childCounts,
    profiles,
    hints: {
      hiddenNotListed: Boolean(live && live.hiddenNotListed),
      storedDegraded: Boolean(
        stored && (stored.scope || 'stored') === 'stored' && storedRows.length === 0
      )
    }
  }
}

/** Widget field resolution (design §4 table). Pure: no IO. `project` is the
 * RESOLVED project info (null when unowned); `info` the R5 snapshot; `picker`
 * the R4 stored/picker row for the selected id. */
export function resolveWidgetFields({ row, info, picker, project }) {
  const out = {
    kind: row ? row.kind : null,
    botLabel: '—',
    sessionId: '—',
    start: null,
    lastActive: null,
    messageCount: null,
    usage: null,
    compressed: false,
    archived: false,
    provenance: null, // 'project' when compressed/archived came from R4′
    roomState: null,
    members: []
  }
  if (!row) return out
  if (row.kind === 'room') {
    out.sessionId = row.id
    out.botLabel = (row.members || [])
      .map(m => m.display_name || m.profile || m.handle || '')
      .filter(Boolean)
      .join(', ') || '—'
    out.start = row.createdAt ?? null
    out.lastActive = row.updatedAt ?? null
    out.roomState = row.driverStatus ?? null
    out.members = row.members || []
    return out
  }
  const projRow = typeof project === 'object' && project ? project.projRow : null
  out.botLabel = row.botProfile || (info && info.profile_name) || '—'
  out.sessionId = row.id
  out.start = row.startedAt ?? (info && info.started_at) ?? null
  out.lastActive =
    row.lastActive ??
    (picker && picker.last_active_at) ??
    (picker && picker.last_active) ??
    row.startedAt ??
    null
  out.messageCount = row.messageCount != null ? row.messageCount : (picker && picker.message_count) ?? null
  out.usage = (info && info.usage) || null
  out.compressed = Boolean(
    (projRow && projRow.compressed) || row.compressed === true
  )
  out.archived = Boolean(row.archived === true || (projRow && projRow.archived))
  if (out.compressed || out.archived) out.provenance = projRow ? 'project' : null
  return out
}

/* ── Pure helpers shared by the UI ─────────────────────────────────────────── */

function toMs(seconds) {
  const n = Number(seconds)
  return Number.isFinite(n) && n > 0 ? n * 1000 : null
}

function usageTokens(usage) {
  if (!usage) return null
  const total = usage.total_tokens ?? usage.tokens_total
  if (Number.isFinite(Number(total)) && Number(total) > 0) return Number(total)
  const input = Number(usage.input_tokens ?? usage.prompt_tokens ?? 0)
  const output = Number(usage.output_tokens ?? usage.completion_tokens ?? 0)
  return input + output > 0 ? input + output : null
}

function compactNum(n) {
  const v = Number(n || 0)
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}k`
  return String(v)
}

function locationMatchesProject(project, locations) {
  const folders = asArray(project && project.folders)
    .map(f => (typeof f === 'string' ? f : f && (f.path || f.folder || f.root)))
    .filter(Boolean)
  if (!project || !folders.length) return false
  return (locations || []).some(loc => {
    if (!loc) return false
    return folders.some(f => loc === f || loc.startsWith(f.endsWith('/') ? f : `${f}/`))
  })
}

function sortValue(row) {
  if ($sort.get() === 'started') return row.startedAt || 0
  return row.lastActive || row.startedAt || 0
}

function sortRows(rows) {
  const pinnedFirst = a => (a.pinned ? 1 : 0)
  return [...rows].sort((a, b) => {
    const pin = pinnedFirst(b) - pinnedFirst(a)
    if (pin) return pin
    return sortValue(b) - sortValue(a)
  })
}

/* ── Badge / chip rendering ────────────────────────────────────────────────── */

function BadgeFor({ badge, blocked }) {
  if (blocked || badge === 'blocked') {
    return jsx(Badge, { variant: 'destructive', size: 'xs', title: 'room blocked (stalled prepare / last_error) — never badgeless (D-11)', children: 'blocked' }, 'bad')
  }
  if (!badge) return null
  if (badge === 'waiting') {
    return jsx(Badge, { variant: 'warn', size: 'xs', title: 'needs you — an approval / clarify / secret request is open', children: 'needs-you' }, 'wait')
  }
  if (badge === 'working') {
    return jsx(Badge, { variant: 'default', size: 'xs', title: 'läuft — turn working or starting', children: 'läuft' }, 'work')
  }
  return null
}

/* ── Widget (top block of the same left pane; D-01) ───────────────────────── */

function Field({ label, children }) {
  return jsxs('div', { className: 'bsm-field', children: [
    jsx('div', { className: 'bsm-fieldLabel', children: label }),
    jsx('div', { className: 'bsm-fieldValue', children: children })
  ] }, label)
}

const DASH = '—'

function WidgetBlock({ selection, nowMs }) {
  if (!selection || !selection.row) {
    return jsx('div', { className: 'bsm-widget bsm-idle', children: 'Select a session row (click) to see its metadata. Double-click / Enter opens it.' })
  }
  const { row, fields, project, boardLinkHint } = selection
  const isRoom = row.kind === 'room'
  const idLabel = fields.sessionId && fields.sessionId !== DASH ? fields.sessionId : DASH
  const startMs = toMs(fields.start)
  const lastMs = toMs(fields.lastActive)
  const tokens = usageTokens(fields.usage)
  const boardSlug = project && project.board_slug
  const projectSlug = project && project.slug
  const kanbanTitle = boardSlug
    ? `${boardSlug} · card counts via optional backend (Phase 2, D-07)`
    : ((project && project.archivedKnown)
        ? 'no linked board — project archived'
        : (fields.kind === 'room' ? 'rooms resolve no board (D-06)' : 'no linked board'))
  const projPath = projectSlug ? `~/.hermes/projects/${projectSlug}/` : null
  return jsxs('div', { className: 'bsm-widget', children: [
    jsx('div', { className: 'bsm-widgetHead', children: [
      jsxs('span', { className: 'bsm-widgetTitle', title: row.title || row.id, children: [row.kind === 'room' ? '📌 ' : (row.kind === 'bot' ? '🤖 ' : '🗂 '), row.title || row.id] }),
      jsx(BadgeFor, { badge: fields.kind === 'room' ? null : row.badge, blocked: !!(fields.roomState && fields.roomState.blocked) }, 'badge')
    ] }),
    jsxs('div', { className: 'bsm-grid', children: [
      jsx(Field, { label: 'Bot(s)', children: jsx('span', { title: fields.botLabel, children: fields.botLabel }) }),
      jsx(Field, { label: 'Session', children: idLabel === DASH
        ? jsx('span', { children: DASH })
        : jsxs('span', { className: 'bsm-id', children: [
            jsx('span', { className: 'bsm-idText', title: idLabel, children: idLabel }),
            jsx(CopyButton, { text: idLabel, appearance: 'inline', title: 'copy session id', stopPropagation: true })
          ] }) }),
      jsx(Field, { label: 'Start', children: startMs ? jsx('span', { title: fmtDateTime.format(startMs), children: fmtDateTime.format(startMs) }) : DASH }),
      jsx(Field, { label: 'Last activity', children: lastMs ? jsx('span', { title: fmtDateTime.format(lastMs), children: relativeTime(lastMs, nowMs) }) : DASH }),
      jsx(Field, { label: 'Kanban', children: (boardSlug && !isRoom)
        ? jsx('a', { className: 'bsm-link', href: '#/kanban', title: kanbanTitle, onClick: ev => { ev.preventDefault(); haptic('tap'); host.navigate('/kanban') }, children: boardSlug })
        : jsx('span', { className: 'bsm-dim', title: kanbanTitle, children: DASH }) }),
      jsx(Field, { label: 'Board', children: (projectSlug && !isRoom)
        ? jsxs('span', { className: 'bsm-boardCell', children: [
            jsx('span', { className: 'bsm-boardPath', title: `file board at ${projPath} — a per-project deep link needs the board's own route; the overview is reachable via '→ boards'`, children: projPath }),
            jsx('a', { className: 'bsm-link', href: '#/project-boards', title: 'open the Project Boards overview', onClick: ev => { ev.preventDefault(); haptic('tap'); host.navigate('/project-boards') }, children: '→ boards' })
          ] })
        : jsx('span', { className: 'bsm-dim', title: fields.kind === 'room' ? 'rooms resolve no board (D-06)' : 'no project (no guess from $HOME)', children: DASH }) }),
      isRoom
        ? jsx(Field, { label: 'Room', children: fields.roomState
            ? jsxs('span', { title: 'driver_status counts', children: [
                jsx(BadgeFor, { badge: deriveBadge({ driverStatus: fields.roomState }), blocked: fields.roomState.blocked }),
                fields.roomState.last_error ? jsx('span', { className: 'bsm-idText', title: fields.roomState.last_error, children: ' last error' }) : null
              ] })
            : DASH })
        : jsx(Field, { label: 'Health', children: jsxs('span', { children: [
            fields.messageCount != null ? `${compactNum(fields.messageCount)} msgs` : DASH,
            tokens != null ? ` · ${compactNum(tokens)} tok` : '',
            fields.compressed ? jsx('span', {
              className: 'bsm-chip bsm-chip-dim',
              title: fields.provenance === 'project' ? 'continuation_kind = compression (project-scoped fact, R4′)' : 'unknown here (facts only via project scope, P1-1)'
            }, ' · compressed') : null,
            fields.archived ? jsx('span', { className: 'bsm-chip bsm-chip-dim', title: fields.provenance === 'project' ? 'archived (R4′, project-scoped)' : 'unknown here (facts only via project scope, P1-1)' }, ' · archived') : null
          ] }) })
    ] }),
    boardLinkHint ? jsx('div', { className: 'bsm-widgetNote', title: boardLinkHint.reason, children: boardLinkHint.text }) : null,
    isRoom && fields.roomState ? jsxs('div', { className: 'bsm-widgetMembers', title: 'room members', children: [
      (fields.members || []).slice(0, 8).map((m, i) => {
        const label = m.display_name || m.profile || m.handle
        const color = profileColor(m.profile || m.display_name || label)
        return jsxs('span', { className: 'bsm-member', style: color ? { borderColor: profileColorSoft(color, 40) } : undefined, children: [
          color ? jsx('i', { className: 'bsm-memberDot', style: { background: color } }) : null,
          String(label || '?')
        ] }, `${ID}-m-${i}`)
      }),
      (fields.members || []).length > 8 ? jsx('span', { className: 'bsm-dim', children: `+${fields.members.length - 8}` }) : null
    ] }) : null
  ] })
}

/* ── Phase-2 confirm dialogs (A2/A3 — the dialog element renders BEFORE any
 * action fires; onConfirm throws surface inline via ConfirmDialog and keep
 * the dialog open, so an honest refusal never silently closes). ───────────── */
export function ActionDialogHost({ pending }) {
  if (!pending || !pending.kind) return null
  const rotate = pending.kind === 'rotate'
  const unarchive = !rotate && pending.archived === false
  const close = () => $pending.set(null)
  const title = rotate
    ? `New session for ${pending.botLabel || pending.profile}`
    : unarchive ? `Unarchive "${pending.title || pending.id}"` : `Archive "${pending.title || pending.id}"?`
  const details = rotate
    ? jsxs(Fragment, { children: [
        jsxs('div', { className: 'bsm-dialogRow', children: [
          'Current generation: ',
          jsx('span', { className: 'bsm-idText', children: String(pending.currentGenId || pending.id) })
        ] }, 'dr-id'),
        jsxs('div', { className: 'bsm-dialogRow', children: [
          'New title: ',
          jsx('span', { className: 'bsm-idText', children: `\u201C${String(pending.title)}\u201D` })
        ] }, 'dr-title'),
        jsx('div', { className: 'bsm-dialogNote', children:
          'Mints a new generation of this bot\u2019s canonical lane: fail-closed title probe first (session.list { title, include_hidden }), then the titled hidden create (parent = the current generation, idempotency key, one warm-up retry). ' +
          'The old generation stays reachable and is marked superseded — nothing is archived or deleted.' }, 'dr-note1'),
        jsx('div', { className: 'bsm-dialogNote', children:
          'If the gateway resolves the titled create to the current chat (a live lane head still holds the title), the rotation refuses honestly and nothing changes.' }, 'dr-note2')
      ] })
    : jsxs(Fragment, { children: [
        jsxs('div', { className: 'bsm-dialogRow', children: [
          'Session: ',
          jsx('span', { className: 'bsm-idText', children: String(pending.id) })
        ] }, 'dr-id'),
        unarchive
          ? jsx('div', { className: 'bsm-dialogNote', children:
              'archived: false — lineage-wide; the archived lineage re-appears. Available for archived rows; cold stored rows are legal targets.' }, 'dr-note')
          : jsx('div', { className: 'bsm-dialogNote', children:
              'session.archive is LINEAGE-WIDE (soft-hide; messages kept). If this lineage contains a canonically-titled Bot-Chat row, the SAME write retires that title and un-hides the whole lineage (P1-3) — documented side effect of archiving a topic session.' }, 'dr-note')
      ] })
  return jsx(ConfirmDialog, {
    open: true,
    onClose: close,
    destructive: rotate ? false : !unarchive,
    onConfirm: rotate ? () => runRotation(pending) : () => runArchive(pending),
    title,
    confirmLabel: rotate ? 'Mint new generation' : (unarchive ? 'Unarchive' : 'Archive'),
    children: details
  }, `bsm-dialog-${pending.id}-${pending.kind}`)
}

/** A2/A3 action buttons for one session row. Bot-lane rows keep the archive
 * affordance rendered DISABLED with the verbatim lane reason (A3 rule 1 —
 * rotation replaces it); the rotate affordance appears on the CURRENT lane
 * head only. Topic/worker rows gate on the served R2 status; an already
 * archived row (R4′ flag) shows Unarchive. Pure rendering — the two
 * handlers own the flow. */
function RowActions({ row, onRotate, onArchive, rotateAbsent, archiveAbsent }) {
  const acts = []
  if (row.kind === 'bot') {
    if (!row.superseded) {
      const rotReason = rotateActionReason(rotateAbsent, row)
      acts.push(jsx('button', {
        type: 'button',
        className: 'bsm-act',
        disabled: Boolean(rotReason),
        title: rotReason || `mint a new generation of ${row.botProfile || 'this bot'}\u2019s canonical lane (lane rotation, the /new mechanic)`,
        onClick: ev => { ev.stopPropagation(); onRotate(row) },
        children: '\u23ED New session'
      }, `${ID}-rot-${row.id}`))
    }
    acts.push(jsx('button', {
      type: 'button',
      className: 'bsm-act',
      disabled: true, // A3 rule 1, verbatim — on EVERY row of a bot-chat lane
      title: A3_LANE_REASON + (row.superseded ? ' (superseded generation of the lane)' : ''),
      children: 'Archive'
    }, `${ID}-barch-${row.id}`))
  } else if (row.kind === 'topic' || row.kind === 'worker') {
    const guard = archiveGuard({ chatStatus: row.chatStatus, archived: row.archived })
    const reason = archiveAbsent
      ? 'session.archive not supported on this gateway (update needed)'
      : guard.reason
    acts.push(jsx('button', {
      type: 'button',
      className: 'bsm-act',
      disabled: archiveAbsent || guard.disabled,
      title: reason || (row.archived
        ? 'un-archive (archived: false) — lineage-wide; stays available'
        : 'archive this session (lineage-wide soft-hide; side effect documented in the dialog)'),
      onClick: ev => { ev.stopPropagation(); onArchive(row) },
      children: guard.label
    }, `${ID}-arch-${row.id}`))
  }
  return jsx('span', { className: 'bsm-acts', children: acts }, `${ID}-acts-${row.id}`)
}
/* The rotate button's reason: absence of the mint-flow shape outranks the
 * mid-turn freeze (the freeze text stays for an unabsent gateway only). */
function rotateActionReason(rotateAbsent, row) {
  if (rotateAbsent) return 'rotation not supported on this gateway (update needed) — never mints without a successful title probe'
  return rotateGuard(row.chatStatus)
}

/* ── Group + row components ────────────────────────────────────────────────── */

function GroupHeader({ id, icon, label, count, extra }) {
  const openMap = useValue($groupsOpen) || {}
  const open = openMap[id] !== false
  return jsxs('button', {
    type: 'button',
    className: 'bsm-groupHead',
    onClick: () => {
      const next = Object.assign({}, $groupsOpen.get() || {})
      next[id] = !open
      $groupsOpen.set(next)
    },
    title: 'collapse / expand group',
    children: [
      jsx(DisclosureCaret, { open }),
      jsx('span', { className: 'bsm-groupIcon', children: icon }),
      jsx('span', { className: 'bsm-groupLabel', children: label }),
      jsx('span', { className: 'bsm-groupCount', children: String(count) }),
      extra ? jsx('span', { className: 'bsm-groupExtra', ...extra }) : null
    ]
  }, id)
}

function ChildrenList({ parentId, parentProfile }) {
  const q = useQuery({
    queryKey: subagentListKey(parentId),
    queryFn: () => fetchSubagentList(parentId),
    refetchInterval: POLL_MS,
    retry: 1
  })
  if (q.error) {
    return jsx('div', { className: 'bsm-subError', title: String(q.error.message || q.error).slice(0, 160), children: 'subagent.list unavailable on this gateway' })
  }
  const kids = q.data && q.data.subagents
  if (!kids || !kids.length) {
    return jsx('div', { className: 'bsm-subEmpty', children: q.isLoading ? 'loading children…' : 'no live children on this gateway' })
  }
  return jsx('div', { className: 'bsm-children', children: kids.map((k, i) => {
    const label = String(k.goal || k.subagent_id || 'child')
    const openable = Boolean(k.child_session_id)
    const openChild = () => {
      if (!openable) return
      haptic('tap')
      host.openSession(String(k.child_session_id), parentProfile ? { profile: parentProfile } : undefined)
        .catch(err => host.notifyError(err, 'Open failed'))
    }
    return jsxs('div', {
      className: 'bsm-child',
      role: openable ? 'button' : undefined,
      tabIndex: openable ? 0 : undefined,
      onClick: openable ? openChild : undefined,
      onKeyDown: openable ? ev => { if (ev.key === 'Enter') openChild() } : undefined,
      title: openable ? `opens child session ${k.child_session_id}` : 'no stored session yet (child_session_id is None)',
      children: [
        jsx('span', { className: 'bsm-childGoal', children: label }),
        jsx(Badge, { variant: 'outline', size: 'xs', title: 'subagent status', children: String(k.status || '') })
      ]
    }, `${ID}-c-${String(k.subagent_id || i)}`)
  }) })
}

function SessionRowView({ row, selected, onSelect, subRoster, onToggleChildren, onRotate, onArchive, rotateAbsent, archiveAbsent, chipOpen }) {
  const id = row.id
  const openable = row.kind !== 'room'
  const open = () => {
    if (!openable) return
    // A1 guard tip-first (P1-4): the compressed lineage's tip is the openable
    // stored session, never the root. A row from a foreign connection (this
    // build's roster never produces one) stays disabled with the A1 reason.
    if (row.connId && row.connId !== connScope()) {
      if (host.notify) host.notify({ kind: 'info', message: CROSS_CONN_OPEN_REASON })
      return
    }
    haptic('tap')
    const profile = row.botProfile || undefined
    host.openSession(row.tipId || id, profile ? { profile } : undefined).catch(err => host.notifyError(err, 'Open failed'))
  }
  const counts = subRoster && subRoster.get(String(row.id))
  // children:n chips belong to TOPIC rows only (design §3: children render
  // nested under their parent topic row; R6 covers live children, P2-3).
  const chipCount = row.kind === 'topic'
    ? (row.childCount || (counts ? counts.subagents + counts.background : 0))
    : 0
  return jsxs('div', {
    className: cn('bsm-row', selected && 'on', row.hidden && 'hidden-chat', row.archived && 'archived'),
    role: 'button',
    tabIndex: 0,
    title: openable ? 'click selects · double-click / Enter opens · buttons stop the click' : 'click selects (rooms open via the Bots pane — out of Phase-1 scope)',
    onClick: () => onSelect(row),
    onDoubleClick: openable ? open : undefined,
    onKeyDown: ev => {
      if (ev.key === 'Enter' && openable) open()
    },
    children: [
      row.projectHint && row.projectHint.label ? jsx('i', {
        className: 'bsm-projDot',
        style: { background: profileColorSoft(String(profileColor(row.projectHint.label) || 'var(--ui-accent)'), 60) },
        title: `project: ${row.projectHint.label}`
      }) : jsx('i', { className: 'bsm-projDot bsm-projDot-none' }),
      jsxs('div', { className: 'bsm-rowMain', children: [
        jsxs('div', { className: 'bsm-rowTop', children: [
          jsx('span', { className: 'bsm-rowTitle', title: row.subtitle ? `${row.title} — ${row.subtitle}` : row.title, children: row.title || row.id }),
          row.kind === 'bot' && row.workerActive ? jsx(Badge, { variant: 'outline', size: 'xs', title: 'freshest kanban/tool worker alive (<150s)', children: '⚙ worker' }) : null
        ] }),
        jsxs('div', { className: 'bsm-rowSub', children: [
          row.botProfile ? jsx('span', { className: 'bsm-chip', children: row.botProfile }) : null,
          row.superseded ? jsx('span', { className: 'bsm-chip bsm-chip-dim', title: 'old generation of the canonical lane (A2 rail: never archived by the rotation)', children: 'superseded' }) : null,
          row.source && row.kind !== 'bot' ? jsx('span', { className: 'bsm-chip-bare', children: row.source }) : null,
          row.lastActive ? jsx('span', { children: relativeTime(toMs(row.lastActive) || Date.now()) }) : (row.startedAt ? fmtDateTime.format(toMs(row.startedAt)) : ''),
          row.compressed ? jsx('span', { className: 'bsm-chip bsm-chip-dim', title: 'compressed lineage (R4′, project-scoped)', children: 'compressed' }) : null,
          row.archived ? jsx('span', { className: 'bsm-chip bsm-chip-dim', title: 'archived (R4′, project-scoped)', children: 'archived' }) : null
        ] })
      ] }),
      chipCount > 0 ? jsx('button', {
        type: 'button',
        className: cn('bsm-childChip', chipOpen && 'on'),
        title: 'live children (subagents + background processes) — expand/collapse',
        onClick: ev => { ev.stopPropagation(); onToggleChildren(row.id) },
        children: `↳ ${chipCount}`
      }) : null,
      onRotate && onArchive
        ? jsx(RowActions, { row, onRotate, onArchive, rotateAbsent, archiveAbsent }, `${ID}-ra-${id}`)
        : null,
      jsx(BadgeFor, { badge: row.badge, blocked: false })
    ]
  }, `${ID}-r-${id}`)
}

/* ── Filter bar ────────────────────────────────────────────────────────────── */

function FilterBar({ profiles, projects }) {
  const fBot = useValue($fBot)
  const fSource = useValue($fSource)
  const fProject = useValue($fProject)
  const sort = useValue($sort)
  const showWorkers = useValue($showWorkers)

  const setBot = labels => {
    $fBot.set(labels)
    saveStorage('filter.bot', labels)
  }
  const toggleBot = label => {
    const next = fBot.includes(label) ? fBot.filter(x => x !== label) : [...fBot, label]
    setBot(next)
  }
  const chip = (label, active, onToggle, title) => jsx('button', {
    type: 'button',
    key: label || 'all',
    className: cn('bsm-fbtn', active && 'on'),
    title,
    onClick: () => { haptic('tap'); onToggle() },
    children: label || 'all'
  })

  const botLabels = profiles.map(p => p.display_name || p.name).filter(Boolean)
  const visibleBots = fBot.filter(l => botLabels.includes(l))

  return jsxs('div', { className: 'bsm-filters', children: [
    jsxs('div', { className: 'bsm-frow', children: [
      jsx('span', { className: 'bsm-fk', children: 'Bot' }),
      chip('all', visibleBots.length === 0, () => setBot([])),
      botLabels.map(l => chip(l, fBot.includes(l), () => toggleBot(l), l))
    ] }),
    jsxs('div', { className: 'bsm-frow', children: [
      jsx('span', { className: 'bsm-fk', children: 'Quelle' }),
      chip('all', fSource === '', () => { $fSource.set(''); saveStorage('filter.source', '') }),
      chip('cron', fSource === 'cron', () => { $fSource.set('cron'); saveStorage('filter.source', 'cron') }, 'cron worker sessions'),
      projects.length ? jsx('span', { className: 'bsm-fsep' }) : null,
      projects.length ? jsx('span', { className: 'bsm-fk', children: 'Projekt' }) : null,
      projects.length ? chip('all', fProject === '', () => { $fProject.set(''); saveStorage('filter.project', '') }) : null,
      projects.slice(0, 4).map(p => {
        const label = (p.name || p.slug || p.id).slice(0, 14)
        return chip(label, fProject === p.id, () => {
          const next = $fProject.get() === p.id ? '' : p.id
          $fProject.set(next)
          saveStorage('filter.project', next)
        }, `project ${p.name || p.slug} (folder-scoped)`)
      }),
      projects.length > 4 ? jsx('span', { className: 'bsm-dim', children: `+${projects.length - 4} more` }) : null
    ] }),
    jsxs('div', { className: 'bsm-frow', children: [
      jsx('span', { className: 'bsm-fk', children: 'Sort' }),
      chip('activity', sort === 'lastActive', () => { $sort.set('lastActive'); saveStorage('sort', 'lastActive') }, 'default: last activity ( PROJECT.md )'),
      chip('started', sort === 'started', () => { $sort.set('started'); saveStorage('sort', 'started') }),
      jsx('span', { className: 'bsm-fsep' }),
      jsx('span', { className: 'bsm-fk', children: 'Workers' }),
      jsx(Switch, {
        checked: showWorkers,
        onCheckedChange: v => { $showWorkers.set(Boolean(v)); saveStorage('show_workers_group', Boolean(v)) }
      })
    ] })
  ] })
}

/* ── The pane ─────────────────────────────────────────────────────────────── */

let SAVE = null
function saveStorage(key, val) {
  if (SAVE) {
    try { SAVE(key, val) } catch { /* storage door absent — state stays in-memory */ }
  }
}

/* ── Phase-2 action flows (design §5) ─────────────────────────────────────── */

/** P2-5 routing: probe + create carry the `profile` param and route
 * host-scoped through the bot's authority (hermes-bots requestForBot
 * semantics, routing.ts) — the probe never runs as an anonymous call over
 * the viewer's own connection. Cross-connection routes stay D-09-deferred:
 * this plugin's roster is active-gateway-scoped, and a row from a foreign
 * connection never reaches this path (its open affordance is disabled with
 * the A1 reason). */
function botRouteRequest(profileName, verb, params) {
  const next = Object.assign({}, params)
  if (profileName) next.profile = String(profileName)
  return host.request(verb, next)
}

const ROTATE_SHAPE_REFUSED = 'rotation not supported on this gateway (update needed) — never mints without a successful title probe'

/** A2 — Neue Session je Bot (lane rotation, the /new mechanic). Runs ONLY on
 * confirm. Fail-closed throughout:
 *  1. title probe `session.list { title, include_hidden }` — the SAME
 *     resolver `session.resume title=` uses (gateway session_controls), so a
 *     live canonical chat answers here instead of being re-minted, and a
 *     deliberately archived holder is skipped (the store's own release path);
 *     a probe FAILURE never mints (one retry through the warm-up window,
 *     P2-5, same idempotency intent — no duplicate row);
 *  2. `session.create { title, hidden, parent_session_id, idempotency_key }`
 *     — the store owns the title-collision refusal and the release-on-retire
 *     flow; the plugin never archives to free the name.
 * TOCTOU honest note (design §5): the guard was snapshot-checked at click;
 * between check and create the chat can open a turn — the mint flow does not
 * touch the running conversation, so no extra fence is added. */
async function runRotation(pending) {
  const { profile, title, currentGenId, botLabel, idempotencyKey } = pending
  const conn = connScope()
  if (isVerbAbsent(conn, 'session.list.title')) throw new Error(ROTATE_SHAPE_REFUSED)
  const probeParams = { title: String(title), include_hidden: true, limit: ROTATE_PROBE_LIMIT }
  let probe
  try {
    probe = await botRouteRequest(profile, 'session.list', probeParams)
  } catch (err) {
    if (isAbsentError(err)) {
      markAbsent(conn, 'session.list.title')
      throw new Error(ROTATE_SHAPE_REFUSED)
    }
    // P2-5: the first RPC cold-spawns the bot's backend and can lose that
    // race — exactly ONE retry inside the warm-up window, then fail-closed.
    await new Promise(resolve => setTimeout(resolve, WARMUP_RETRY_MS))
    try {
      probe = await botRouteRequest(profile, 'session.list', probeParams)
    } catch (err2) {
      throw new Error(
        `rotation probe failed after warm-up retry — never mints (fail-closed): ` +
        String((err2 && err2.message) || err2).slice(0, 160)
      )
    }
  }
  // Probe SUCCESS is the only gate that passes; the reply (if any) names the
  // current titled holder — information, never a fork trigger.
  void probe
  if (isVerbAbsent(conn, 'session.create.titled')) throw new Error(ROTATE_SHAPE_REFUSED)
  let reply
  try {
    reply = await botRouteRequest(profile, 'session.create', {
      title: String(title),
      hidden: true,
      parent_session_id: String(currentGenId),
      idempotency_key: String(idempotencyKey)
    })
  } catch (err) {
    if (isAbsentError(err)) {
      markAbsent(conn, 'session.create.titled')
      throw new Error(ROTATE_SHAPE_REFUSED)
    }
    if (/already in use/i.test(String((err && err.message) || err))) {
      // Title-collision refusal, verbatim mechanic: the holder keeps the name.
      throw new Error(
        `rotation refused — title still held: ${String((err && err.message) || err).slice(0, 160)} ` +
        `(nothing minted, nothing archived)`
      )
    }
    throw err
  }
  const cls = classifyCreateReply(reply, currentGenId)
  if (!cls.minted) {
    // Gateway ADOPTED the current titled generation (anti-fork resolver):
    // the lane did not rotate. Honest no-op — a live lane head holds the
    // title, and this action never archives it to free it (A3 rail).
    throw new Error(
      `no rotation happened — this gateway resolved the titled create to the CURRENT chat ` +
      `(${cls.runtime || currentGenId}); a live lane head still holds the title ` +
      `("${String(title)}"), and rotation never archives it (A3). Nothing was minted or changed.`
    )
  }
  let newId = cls.newId
  if (!newId && cls.runtime) {
    // Lazy row: the titled create already wrote the title server-side
    // (title_new_session inside _create) — the re-probe finds the new row
    // (the findCreatedRow mirror of the mint flow).
    await new Promise(resolve => setTimeout(resolve, WARMUP_RETRY_MS))
    const again = await botRouteRequest(profile, 'session.list', probeParams)
    const ids = asArray(again && again.sessions).map(row => tipIdOf(row)).filter(Boolean)
    newId = ids.find(id => id !== String(currentGenId)) || null
    if (!newId) {
      throw new Error(
        'gateway minted a lazy row with no stored id and the title re-probe found none — ' +
        'not guessing (fail-closed); the row stays untitled until a prompt persists it'
      )
    }
  }
  // Rail 3: invalidate R1/R3 (+R2/stored), open the new chat, and keep the
  // old generation rendered in Bot-Chats marked superseded (never archived).
  const next = addSuperseded($superseded.get(), botLabel || profile, currentGenId)
  $superseded.set(next)
  saveStorage('superseded', next)
  queryClient.invalidateQueries({ queryKey: [ID, 'live'] })
  queryClient.invalidateQueries({ queryKey: [ID, 'roster'] })
  queryClient.invalidateQueries({ queryKey: [ID, 'active'] })
  queryClient.invalidateQueries({ queryKey: [ID, 'stored'] })
  $pending.set(null)
  host.openSession(newId, profile ? { profile } : undefined)
    .catch(err => host.notifyError(err, `New generation ${newId} is minted; the open failed`))
  if (host.notify) {
    host.notify({
      kind: 'success',
      message: `New generation ${newId} minted for ${botLabel || profile} — ` +
        `${currentGenId} stays reachable (superseded, never archived)`
    })
  }
  haptic('tap')
}

/** A3 — lineage-wide archive / un-archive (`session.archive`, soft-hide,
 * messages kept). Cold stored rows are legal targets (session_mutations read
 * gating); a permission error is never masked as absence (§2 rule). */
async function runArchive(pending) {
  const conn = connScope()
  const params = { session_id: String(pending.id), archived: pending.archived !== false }
  if (pending.profile) params.profile = String(pending.profile)
  let res
  try {
    res = await host.request('session.archive', params)
  } catch (err) {
    if (isAbsentError(err)) {
      markAbsent(conn, 'session.archive')
      throw new Error('session.archive not supported on this gateway (update needed)')
    }
    throw err
  }
  void res // { archived, session_key } as served
  queryClient.invalidateQueries({ queryKey: [ID, 'live'] })
  queryClient.invalidateQueries({ queryKey: [ID, 'stored'] })
  queryClient.invalidateQueries({ queryKey: [ID, 'tree'] })
  queryClient.invalidateQueries({ queryKey: [ID, 'active'] })
  $pending.set(null)
  haptic('tap')
  if (host.notify) {
    host.notify({
      kind: 'success',
      message: pending.archived === false
        ? `Unarchived "${pending.title || pending.id}" (lineage-wide; the archived lineage re-appears)`
        : `Archived "${pending.title || pending.id}" — lineage-wide soft-hide; a lineage holding ` +
          `the canonical title is un-hidden by the same write (P1-3)`
    })
  }
}

function PaneRoot() {
  const conn = connScope()
  const fBot = useValue($fBot)
  const fSource = useValue($fSource)
  const fProject = useValue($fProject)
  const showWorkers = useValue($showWorkers)
  const selected = useValue($selected)
  const expanded = useValue($expanded)
  const pending = useValue($pending) // A2/A3 confirm state (A1 polish: a selection clears it)
  const supersededMap = useValue($superseded) // A2 rail 3 bookkeeping (persisted)
  // Action-shape absence per (gateway, verb), cached this pane session: the
  // affordances degrade before any click once this gateway refused them.
  const rotateAbsent = isVerbAbsent(conn, 'session.list.title') || isVerbAbsent(conn, 'session.create.titled')
  const archiveAbsent = isVerbAbsent(conn, 'session.archive')
  const nowMs = Date.now()

  // Feeds. R1/R2/R3 at the roster cadence (5 s); stored/tree/roster on
  // sessions.changed only (stale); rooms at 10 s (R8 cadence).
  const liveQ = useQuery({ queryKey: sessionsKey(), queryFn: fetchLiveSessions, refetchInterval: POLL_MS, retry: 1 })
  const actQ = useQuery({ queryKey: activeListKey(), queryFn: fetchActiveList, refetchInterval: POLL_MS, retry: 1 })
  const rosterQ = useQuery({ queryKey: rosterKey(), queryFn: fetchRoster, refetchInterval: POLL_MS, retry: 1 })
  const storedQ = useQuery({ queryKey: storedKey(), queryFn: fetchStoredPage, refetchInterval: false, retry: 1 })
  const treeQ = useQuery({ queryKey: treeKey(), queryFn: fetchProjectTree, refetchInterval: false, retry: 1 })
  const subRosterQ = useQuery({ queryKey: subagentRosterKey(), queryFn: fetchSubagentRoster, refetchInterval: POLL_MS, retry: 1 })
  const projListQ = useQuery({ queryKey: projectKey(), queryFn: fetchProjects, refetchInterval: PROJLIST_STALE_MS, retry: 1 })
  const roomsQ = useQuery({ queryKey: [ID, 'rooms', conn], queryFn: fetchRooms, refetchInterval: 10000, retry: 1 })

  const built = buildSessionRows({
    live: liveQ.data,
    active: actQ.data,
    stored: storedQ.data,
    projectStored: asArray(treeQ.data),
    roster: rosterQ.data,
    subRoster: subRosterQ.data,
    superseded: supersededMap
  })

  /* Selection default (P2-6): SDK focused atom wins, then the R2 `current`
   * row; the persisted key only survives when the target still exists. */
  const focusedNow = (() => {
    const raw = host && host.state && host.state.focusedStoredSessionId
    const v = raw ? raw.get() : null
    return v ? String(v) : null
  })()
  const effectiveSelected = selected || focusedNow || (() => {
    const cur = asArray(actQ.data && actQ.data.sessions).find(r => r.current)
    return cur ? String(cur.id) : null
  })()

  const allRows = [...built.botRows, ...built.topicRows, ...built.workerRows]
  const selectedRow = effectiveSelected
    ? allRows.find(r => r.id === effectiveSelected || (r.tipId && r.tipId === effectiveSelected)) || null
    : null

  /* Selection default + stale cleanup (P2-6 / design §1 persistence). */
  useEffect(() => {
    const cur = $selected.get()
    if (cur) {
      const known = allRows.some(r => r.id === String(cur)) ||
        asArray(roomsQ.data && roomsQ.data.rooms).some(r => r && r.room_id === String(cur))
      if (known) return
      $selected.set(null) // stale id (row gone / room disbanded) — fall through to the default
    }
    const firstCurrent = asArray(actQ.data && actQ.data.sessions).find(r => r.current)
    const next = focusedNow || (firstCurrent ? String(firstCurrent.id) : null)
    if (next) {
      $selected.set(String(next))
      saveStorage('selectedSessionId', String(next))
    }
    // deps: feed identities — selection follows focus/feed arrival, never its own write
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusedNow, selected, liveQ.data, actQ.data, roomsQ.data, rosterQ.data])

  /* R4 picker row + R4′ project row for the SELECTION (§4 fallback chains). */
  const selId = String(effectiveSelected || '')
  const pickerRow = selId ? (built.pickerRows.get(selId) || null) : null
  const projRow = selId ? projectRowFor(asArray(treeQ.data), selId) : null

  /* R5 — once per selection, never in a loop (§4 rule 1). */
  const infoQ = useQuery({
    queryKey: infoKey(selId),
    queryFn: () => fetchSessionInfo(selId),
    enabled: Boolean(selId),
    refetchInterval: false,
    staleTime: 10000,
    retry: 1
  })
  const info = infoQ.data || null

  /* Project chain per §4 / P1-1: R5.project → R5.cwd → R4′ git_repo_root‖cwd
   * (project-owned rows) → R4.cwd → projects.for_cwd. */
  const viaR5 = info && info.project && {
    id: info.project.id,
    slug: info.project.slug,
    name: info.project.name,
    primary_path: info.project.primary_path
  }
  const cwdFallback = (info && info.cwd) || (projRow && (projRow.gitRepoRoot || projRow.cwd)) || (pickerRow && pickerRow.cwd) || (info && info.cwd) || null
  const needForCwd = !viaR5 && !projRow && Boolean(cwdFallback)
  const forCwdQ = useQuery({
    queryKey: forCwdKey(cwdFallback || ''),
    queryFn: () => resolveProjectForCwd(cwdFallback),
    enabled: needForCwd,
    refetchInterval: false,
    staleTime: 60000,
    retry: 1
  })

  const projects = asArray(projListQ.data && projListQ.data.projects)
  const labelProject = p => {
    if (!p) return null
    const row = projects.find(x => (p.id && x.id === p.id) || (p.slug && x.slug === p.slug)) || null
    return row || (p.id ? { id: p.id, slug: p.slug || null, name: p.name || p.slug || p.id, board_slug: null, archived: false, folders: [] } : null)
  }
  const resolved = viaR5 ? labelProject(viaR5) : projRow ? labelProject(projRow.project) : (forCwdQ.data && forCwdQ.data.project) || null
  // P2-2: distinguish "no project" from "project archived" when a label exists.
  const archivedKnown = !resolved && cwdFallback
    ? projects.filter(p => p.archived && locationMatchesProject(p, [cwdFallback]))[0] || null
    : null
  const boardSlug = resolved ? resolved.board_slug : null

  const fields = resolveWidgetFields({
    row: selectedRow,
    info,
    picker: pickerRow,
    project: resolved ? { info: resolved, projRow } : null
  })
  // R3 enrichment of the Bot(s) label for topic rows (§4: R5.profile_name →
  // matching R3 display_name).
  if (fields.botLabel !== DASH && selectedRow && selectedRow.kind === 'topic') {
    const match = built.profiles.find(p => p.name === (info && info.profile_name))
    if (match && match.display_name) fields.botLabel = match.display_name
    else if (info && info.profile_name) fields.botLabel = info.profile_name
  }

  /* Filters + sort (design §3 toolbar). */
  const projectOptions = projects.filter(p => !p.archived)
  const filtered = {
    bot: built.botRows.filter(r => !fBot.length || fBot.includes(r.botProfile)),
    topic: built.topicRows.filter(r => {
      if (fSource && (r.source || '') !== fSource) return false
      if (fBot.length && !(r.botProfile && fBot.includes(r.botProfile))) return false
      if (fProject) {
        const proj = projects.find(x => x.id === fProject)
        if (proj && !locationMatchesProject(proj, r.locations)) return false
      }
      return true
    }),
    worker: built.workerRows.filter(r => {
      if (fSource && (r.source || '') !== fSource) return false
      if (fProject) {
        const proj = projects.find(x => x.id === fProject)
        if (proj && !locationMatchesProject(proj, r.locations)) return false
      }
      return true
    })
  }
  const botFiltered = sortRows(filtered.bot)
  const topicFiltered = sortRows(filtered.topic)
  const workerFiltered = sortRows(filtered.worker)
  const rooms = asArray(roomsQ.data && roomsQ.data.rooms).filter(r => r && !r.disbanded_at)
  const roomsFiltered = rooms

  const onSelect = row => {
    haptic('tap')
    $selected.set(row.id)
    saveStorage('selectedSessionId', row.id)
    // A1 polish: selection hygiene — a stale/in-context confirm never
    // survives a focus change.
    if ($pending.get()) $pending.set(null)
  }
  const onRotate = row => {
    // Rail 2: the confirm opens here; RPCs fire ONLY from its onConfirm.
    haptic('tap')
    const profile = row.profileName || row.botProfile || row.id
    $pending.set({
      kind: 'rotate',
      id: row.id,
      currentGenId: row.tipId || row.id, // tip-first (P1-4)
      title: row.subtitle || CANONICAL_TITLE_FALLBACK, // the lane's canonical title
      profile,
      botLabel: row.botProfile || profile,
      idempotencyKey: `bsm-a2:${profile}:${row.tipId || row.id}:${Date.now().toString(36)}`
    })
  }
  const onArchive = row => {
    haptic('tap')
    $pending.set({
      kind: 'archive',
      id: String(row.id), // session.archive resolves live runtime first, else stored id / key / title
      title: row.title || row.id,
      profile: row.kind === 'bot' ? (row.profileName || row.botProfile || null) : null,
      archived: row.archived ? false : true
    })
  }
  const onToggleChildren = id => {
    const next = Object.assign({}, $expanded.get() || {})
    if (next[id]) Reflect.deleteProperty(next, id)
    else next[id] = true
    $expanded.set(next)
  }

  const anyMainError = liveQ.error
  const groupsOpenMap = useValue($groupsOpen) || {}
  const groupOpen = gid => groupsOpenMap[gid] !== false

  return jsxs('div', { className: 'bsm-pane', children: [
    jsx('style', { children: CSS }),
    jsx(ActionDialogHost, { pending }), // A2/A3 confirm dialog element (renders before any action fires)
    jsx(RosterHint, { roster: built.profiles }),
    jsxs('div', { className: 'bsm-widgetWrap', children: [
      infoQ.error && infoUnavailableChipWanted(fields) ? jsxs('div', { className: 'bsm-widgetNote', children: [
        // §5 info-chip polish: rendered ONLY when every widget source (infoQ +
        // picker/projRow + Roster) delivered an empty field — filled fallbacks
        // keep this chip away and the unavailable fields quietly at `—`.
        'session.info unavailable — ',
        jsx('button', { type: 'button', className: 'bsm-retry', onClick: () => infoQ.refetch(), children: 'retry' })
      ] }) : null,
      jsx(WidgetBlock, {
        selection: selectedRow
          ? {
              row: selectedRow,
              fields,
              project: resolved || archivedKnown
                ? Object.assign(resolved ? { board_slug: boardSlug, slug: resolved.slug } : { board_slug: null, slug: null }, { archivedKnown: Boolean(archivedKnown) })
                : null,
              boardLinkHint: archivedKnown
                ? { text: 'project archived — no link (P2-2)', reason: `project "${archivedKnown.name || archivedKnown.slug}" is archived; projects.for_cwd answers null (include_archived=False)` }
                : null
            }
          : null,
        nowMs
      })
    ] }),
    jsx(FilterBar, { profiles: built.profiles, projects: projectOptions }),
    jsx('div', { className: 'bsm-list', children: anyMainError
      ? jsxs('div', { className: 'bsm-mainError', children: [
          jsx(ErrorState, { title: 'Session feed failed', description: String(anyMainError.message || anyMainError).slice(0, 200) }),
          jsx('button', { type: 'button', className: 'bsm-retry', onClick: () => liveQ.refetch(), children: '↻ retry' })
        ] })
      : jsxs(Fragment, { children: [
          /* 📌 Rooms (R7+R8) — omitted when the gateway hosts none. */
          roomsQ.error
            ? jsxs('div', { className: 'bsm-hint', children: ['rooms feed failed — ', jsx('button', { type: 'button', className: 'bsm-retry', onClick: () => roomsQ.refetch(), children: 'retry' })] })
            : (roomsFiltered.length && groupOpen('rooms')
                ? jsx(RoomsGroup, { rooms: roomsFiltered, conn, onSelect })
                : null),
          /* 💬 Bot-Chats — the plugin's core lift: hidden chats made visible. */
          jsxs('div', { className: 'bsm-group', children: [
            jsx(GroupHeader, {
              id: 'bots', icon: '💬', label: 'Bot-Chats',
              count: botFiltered.length,
              extra: built.hints.hiddenNotListed ? { title: 'hidden chats not listed on this gateway (update needed)', children: ' ⚠' } : null
            }),
            groupOpen('bots') ? jsxs(Fragment, { children: [
              built.hints.hiddenNotListed ? jsx('div', { className: 'bsm-hint', children: 'hidden chats not listed on this gateway (update needed)' }) : null,
              botFiltered.length
                ? botFiltered.map(r => jsx(SessionRowView, {
                    row: r,
                    selected: effectiveSelected === r.id,
                    onSelect,
                    chipOpen: Boolean((expanded || {})[r.id]),
                    onRotate,
                    onArchive,
                    rotateAbsent,
                    archiveAbsent,
                    subRoster: built.childCounts,
                    onToggleChildren
                  }, `${ID}-b-${r.id}`))
                : jsx('div', { className: 'bsm-hint', children: rosterQ.error ? `roster failed — ${String(rosterQ.error.message || rosterQ.error).slice(0, 120)}` : 'no bot roster on this gateway' })
            ] }) : null
          ] }, 'grp-bots'),
          /* 🗂 Topic-Sessions (+ archived sub-group from R4′ when project-scoped). */
          jsxs('div', { className: 'bsm-group', children: [
            jsx(GroupHeader, { id: 'topics', icon: '🗂', label: 'Topic-Sessions', count: topicFiltered.length }),
            groupOpen('topics') ? jsxs(Fragment, { children: [
            storedQ.error ? jsxs('div', { className: 'bsm-hint', children: [
              'stored enrichment failed — ',
              jsx('button', { type: 'button', className: 'bsm-retry', onClick: () => storedQ.refetch(), children: 'retry' })
            ] }) : null,
            built.hints.storedDegraded ? jsx('div', { className: 'bsm-hint', title: 'transport gate, not a data absence (P1-2) — nothing is retried', children: 'stored enrichment unavailable — archived/compressed rows not listed' }) : null,
            topicFiltered.filter(r => !r.archived).length
              ? topicFiltered.filter(r => !r.archived).map(r => jsx(ChildrenWrap, {
                  row: r,
                  effectiveSelected,
                  built,
                  expanded,
                  onToggleChildren,
                  onSelect,
                  onRotate,
                  onArchive,
                  rotateAbsent,
                  archiveAbsent
                }, `${ID}-t-${r.id}`))
              : jsx('div', { className: 'bsm-hint', children: (fBot.length || fSource || fProject) ? 'nothing matches the filters' : 'no open topic sessions' }),
            topicFiltered.filter(r => r.archived).length
              ? jsxs('div', { className: 'bsm-archSub', children: [
                  jsxs('div', { className: 'bsm-archHead', title: 'archived rows render only when the project is known (R4′, project-scoped — P1-1)', children: ['Archived (', String(topicFiltered.filter(r => r.archived).length), ')'] }),
                  topicFiltered.filter(r => r.archived).map(r => jsx(SessionRowView, {
                    row: r,
                    selected: effectiveSelected === r.id,
                    onSelect,
                    onRotate,
                    onArchive,
                    rotateAbsent,
                    archiveAbsent,
                    subRoster: built.childCounts,
                    onToggleChildren
                  }, `${ID}-ta-${r.id}`))
                ] })
              : null
            ] }) : null
          ] }, 'grp-topics'),
          /* ⚙️ Workers — collapsed by default (PROJECT.md; D-05 persisted toggle). */
          showWorkers && groupOpen('workers')
            ? jsxs('div', { className: 'bsm-group', children: [
                jsx(GroupHeader, { id: 'workers', icon: '⚙️', label: 'Workers', count: workerFiltered.length }),
                workerFiltered.length
                  ? workerFiltered.map(r => jsx(SessionRowView, {
                      row: r,
                      selected: effectiveSelected === r.id,
                      onSelect,
                      onRotate,
                      onArchive,
                      rotateAbsent,
                      archiveAbsent,
                      subRoster: built.childCounts,
                      onToggleChildren
                    }, `${ID}-w-${r.id}`))
                  : jsx('div', { className: 'bsm-hint', children: 'no cron/worker rows in the feeds' })
              ] }, 'grp-workers')
            : null
        ] })
    })
  ] })
}

/** Topic rows with expandable live children (R6; live parents only, P2-3). */
function ChildrenWrap({ row, effectiveSelected, built, expanded, onToggleChildren, onSelect, onRotate, onArchive, rotateAbsent, archiveAbsent }) {
  const open = Boolean((expanded || {})[row.id]) && row.childCount > 0
  return jsxs('div', { children: [
    jsx(SessionRowView, {
      row,
      selected: effectiveSelected === row.id,
      onSelect,
      chipOpen: open,
      onRotate,
      onArchive,
      rotateAbsent,
      archiveAbsent,
      subRoster: built.childCounts,
      onToggleChildren
    }),
    open ? jsxs(Fragment, { children: [
      jsx(ChildrenList, { parentId: row.id, parentProfile: row.botProfile || null }),
      jsx('div', { className: 'bsm-childNote', title: 'the children:n chip counts live child processes incl. background work (P2-3)', children: 'R6 — live children only; other sessions\u2019 children never leak' })
    ] }) : null
  ] }, `${ID}-tw-${row.id}`)
}

/** P2-4 host-scoped roster check: the roster triads are host-scoped; when the
 * pane's connection is a registered remote we say so instead of silently
 * shrinking the Bot-Chats group. */
function RosterHint({ roster }) {
  const conn = connScope()
  if (conn === LOCAL_SCOPE) return null
  const n = asArray(roster).length
  if (n > 1) {
    return jsx('div', { className: 'bsm-rosterHint', title: 'P2-4: triads are host-scoped; this connection is a registry source', children: `roster on this connection: ${n} profile(s) — remote builds serve the socket's home profile` })
  }
  return jsx('div', { className: 'bsm-rosterHint', title: 'P2-4: triads are host-scoped; this connection is a registry source', children: 'roster limited to the socket\u2019s home profile' })
}

function RoomsGroup({ rooms, conn, onSelect }) {
  return jsxs('div', { className: 'bsm-group', children: [
    jsx(GroupHeader, { id: 'rooms', icon: '📌', label: 'Rooms', count: rooms.length }),
    jsx('div', { className: 'bsm-roomList', children: rooms.slice(0, 12).map(room => jsx(RoomRowView, { room, onSelect }, `${ID}-rr-${room.room_id}`)) })
  ] }, 'grp-rooms')
}

function RoomRowView({ room, onSelect }) {
  const q = useQuery({
    queryKey: roomKey(room.room_id),
    queryFn: () => fetchRoomState(room.room_id),
    refetchInterval: 10000,
    retry: 1
  })
  const state = (q.data && q.data.driver_status) || null
  const badge = state ? deriveBadge({ driverStatus: state }) : null
  return jsxs('div', {
    className: cn('bsm-row bsm-roomRow'),
    role: 'button',
    tabIndex: 0,
    title: 'click selects · room links are always — (D-06)',
    onClick: () => onSelect({ id: room.room_id, kind: 'room', title: room.name, createdAt: room.created_at, updatedAt: room.updated_at, members: asArray(room.members), driverStatus: state }),
    onKeyDown: () => {},
    children: [
      jsx('i', { className: 'bsm-projDot bsm-projDot-none' }),
      jsxs('div', { className: 'bsm-rowMain', children: [
        jsx('div', { className: 'bsm-rowTop', children: jsx('span', { className: 'bsm-rowTitle', title: room.name, children: room.name || room.room_id }) }),
        jsxs('div', { className: 'bsm-rowSub', children: [
          jsx(RoomMembershipA4, { room, driverState: state }),
          room.latest_seq != null ? jsx('span', { children: `seq ${room.latest_seq}` }) : null
        ] })
      ] }),
      jsx(BadgeFor, { badge, blocked: Boolean(state && state.blocked) })
    ]
  }, `${ID}-rr-${room.room_id}`)
}

/** A4 — invite/remove affordances per member row of the room roster. The
 * member-update method does not exist on today's gateway (D-08), so EVERY
 * affordance renders DISABLED with the verbatim reason + the specific
 * blocking driver_status detail (the FROZEN disabled-state summary); the
 * `groups.capabilities.methods` detect is consulted per connection — a
 * future advertised method is named honestly and still not fired. */
function RoomMembershipA4({ room, driverState }) {
  const conn = connScope()
  const capsQ = useQuery({
    queryKey: [ID, 'g-caps', conn],
    queryFn: fetchGroupCapabilities,
    refetchInterval: false,
    staleTime: 60000,
    retry: 1
  })
  const methods = capsQ.data && capsQ.data.methods != null ? capsQ.data.methods : null
  const reason = memberChangeReason({ methods, driverStatus: driverState }) +
    (capsQ.data && capsQ.data.unavailable ? ' · groups.capabilities not answered (feature-detect degraded)' : '')
  const members = asArray(room.members)
  const memberButtons = members.slice(0, 6).map((m, i) => {
    const label = typeof m === 'string' ? m : String((m && (m.display_name || m.profile || m.handle)) || m.member_id || '?')
    return jsx('button', {
      type: 'button',
      className: 'bsm-act bsm-act-dim',
      disabled: true, // A4 contract: never wired while no member-update method exists
      title: `remove ${label} — ${reason}`,
      onClick: ev => ev.stopPropagation(), // disabled: never fires
      children: `✕ ${label}`
    }, `${ID}-rm-${room.room_id}-${i}`)
  })
  return jsxs('span', { className: 'bsm-roomA4', children: [
    memberButtons.length ? memberButtons : null,
    members.length > 6 ? jsx('span', { className: 'bsm-dim', title: 'further members carry the same disabled invite/remove affordances', children: `+${members.length - 6}` }) : null,
    jsx('button', {
      type: 'button',
      className: 'bsm-act bsm-act-dim',
      disabled: true, // A4 contract (see above)
      title: `invite a bot into this room — ${reason}`,
      onClick: ev => ev.stopPropagation(),
      children: '+ invite'
    }, `${ID}-ri-${room.room_id}`)
  ] })
}

/* ── Status-bar chip (room/bot running count; design §1) ──────────────────── */

function RunningChip() {
  const conn = connScope()
  const actQ = useQuery({ queryKey: activeListKey(), queryFn: fetchActiveList, refetchInterval: POLL_MS, retry: 1 })
  const roomsQ = useQuery({ queryKey: [ID, 'rooms', conn], queryFn: fetchRooms, refetchInterval: 10000, retry: 1 })
  const activeRows = asArray(actQ.data && actQ.data.sessions).filter(r => r.status === 'working' || r.status === 'starting')
  const roomRows = asArray(roomsQ.data && roomsQ.data.rooms).filter(r => r && !r.disbanded_at)
  const runningCount = activeRows.length + roomRows.length
  const focus = () => {
    haptic('tap')
    if (typeof host.revealPane === 'function') host.revealPane(PANE_ID)
    else if (host.notify) host.notify({ kind: 'info', message: 'Open the Bot Sessions pane from the left rail.' })
  }
  return jsxs('button', {
    type: 'button',
    className: 'bsm-chipStatus',
    onClick: focus,
    title: `Bot Sessions — ${runningCount} running (click focuses the pane)`,
    children: [
      jsx(StatusDot, { tone: runningCount > 0 ? 'good' : 'muted' }),
      jsxs('span', { children: [runningCount, ' ▶'] })
    ]
  })
}

/* ── Plugin registration ──────────────────────────────────────────────────── */

export default {
  id: ID,
  name: 'Bot Session Manager',
  register(ctx) {
    // Persisted keys (design §1; plugin.yaml/config_schema is NOT Phase 1,
    // P1-5) — hydrated once, saved on change.
    SAVE = (key, val) => { try { ctx.storage.set(key, val) } catch { /* absent */ } }
    const seed = () => {
      try {
        const fb = ctx.storage.get('filter.bot', [])
        if (Array.isArray(fb) && fb.length) $fBot.set(fb)
        const fso = ctx.storage.get('filter.source', '')
        if (fso) $fSource.set(String(fso))
        const fp = ctx.storage.get('filter.project', '')
        if (fp) $fProject.set(String(fp))
        const so = ctx.storage.get('sort', 'lastActive')
        if (so === 'started') $sort.set('started')
        $showWorkers.set(Boolean(ctx.storage.get('show_workers_group', false)))
        const sel = ctx.storage.get('selectedSessionId', null)
        if (sel) $selected.set(String(sel))
        const sup = ctx.storage.get('superseded', {})
        if (sup && typeof sup === 'object' && !Array.isArray(sup)) $superseded.set(sup)
      } catch { /* older hosts without this door keep defaults */ }
    }
    seed()

    // Left pane (design §1: placement left, ≈320px, title Bot Sessions).
    ctx.register({
      id: 'pane',
      area: PANES_AREA,
      title: 'Bot Sessions',
      data: { placement: 'left', width: '320px' },
      render: () => jsx(PaneRoot, {})
    })

    // Status bar chip: room/bot running count.
    ctx.register({
      id: 'chip',
      area: STATUSBAR_AREAS.right,
      order: 130,
      render: () => jsx(RunningChip, {})
    })

    // Palette command: focus the pane.
    ctx.register({
      id: 'command',
      area: PALETTE_AREA,
      data: {
        id: `${ID}.focus`,
        label: 'Bot Sessions: focus pane',
        keywords: ['bot', 'sessions', 'pane', 'manager'],
        run: () => {
          if (typeof host.revealPane === 'function') host.revealPane(PANE_ID)
          else if (host.notify) host.notify({ kind: 'info', message: 'Open the Bot Sessions pane from the left rail.' })
        }
      }
    })

    // Gateway events (contracts events.py:890/911): state.db moves refresh the
    // session feeds; a rooms change accelerates the rooms cadence.
    host.onEvent('sessions.changed', () => {
      queryClient.invalidateQueries({ queryKey: [ID, 'live'] })
      queryClient.invalidateQueries({ queryKey: [ID, 'stored'] })
      queryClient.invalidateQueries({ queryKey: [ID, 'tree'] })
      queryClient.invalidateQueries({ queryKey: [ID, 'sub-roster'] })
      queryClient.invalidateQueries({ queryKey: [ID, 'active'] })
    })
    host.onEvent('groups.changed', () => {
      queryClient.invalidateQueries({ queryKey: [ID, 'rooms'] })
      queryClient.invalidateQueries({ queryKey: [ID, 'room'] })
      queryClient.invalidateQueries({ queryKey: [ID, 'g-caps'] }) // A4 detect rides the same cadence
    })
  }
}

export const __test = {
  tipIdOf,
  deriveBadge,
  workerActiveAt,
  buildSessionRows,
  resolveWidgetFields,
  locationMatchesProject,
  collectTreeRows,
  isAbsentError,
  projectRowFor,
  /* Phase 2 (§5). */
  isMidTurnStatus,
  rotateGuard,
  archiveGuard,
  memberChangeReason,
  classifyCreateReply,
  addSuperseded,
  supersededIdSet,
  infoUnavailableChipWanted
}

/* Scoped pane styles — theme variables only (never hardcoded colors). */
const CSS = `
.bsm-pane { height: 100%; display: flex; flex-direction: column; gap: 4px; padding: 8px 10px; font-size: 12px; line-height: 1.4; color: var(--ui-text-primary, inherit); }
.bsm-rosterHint { font-size: 10px; color: var(--ui-text-quaternary); padding: 0 2px 2px; }
.bsm-widgetWrap { border: 1px solid var(--ui-stroke-secondary); border-radius: 8px; padding: 8px; background: color-mix(in oklch, var(--ui-accent) 4%, transparent); }
.bsm-widgetTitle { font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bsm-widgetHead { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
.bsm-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 10px; }
.bsm-fieldLabel { font-size: 9px; letter-spacing: .07em; text-transform: uppercase; color: var(--ui-text-quaternary); }
.bsm-fieldValue { font-size: 11px; color: var(--ui-text-secondary); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bsm-id { display: inline-flex; align-items: center; gap: 4px; }
.bsm-idText { font-family: ui-monospace, monospace; overflow: hidden; text-overflow: ellipsis; }
.bsm-link { color: var(--ui-accent); text-decoration: none; cursor: pointer; font-size: 11px; overflow: hidden; text-overflow: ellipsis; display: inline-block; max-width: 100%; }
.bsm-link:hover { text-decoration: underline; }
.bsm-dim { color: var(--ui-text-quaternary); }
.bsm-chip { display: inline-block; border: 1px solid var(--ui-stroke-secondary); border-radius: 99px; padding: 0 6px; font-size: 10px; color: var(--ui-text-secondary); }
.bsm-chip-dim { color: var(--ui-text-quaternary); }
.bsm-chip-bare { color: var(--ui-text-quaternary); font-size: 10px; }
.bsm-widgetNote { font-size: 10px; color: var(--ui-text-quaternary); margin-top: 4px; }
.bsm-widgetMembers { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.bsm-member { display: inline-flex; align-items: center; gap: 4px; border: 1px solid var(--ui-stroke-secondary); border-radius: 99px; padding: 1px 7px; font-size: 10px; color: var(--ui-text-secondary); }
.bsm-memberDot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; }
.bsm-boardCell { display: inline-flex; align-items: baseline; gap: 6px; min-width: 0; max-width: 100%; }
.bsm-boardPath { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.bsm-filters { display: flex; flex-direction: column; gap: 3px; padding: 2px 0; }
.bsm-frow { display: flex; flex-wrap: wrap; align-items: center; gap: 3px; }
.bsm-fk { font-size: 9px; letter-spacing: .07em; text-transform: uppercase; color: var(--ui-text-quaternary); margin-right: 1px; }
.bsm-fsep { width: 1px; height: 12px; background: var(--ui-stroke-secondary); display: inline-block; margin: 0 3px; }
.bsm-fbtn { font: inherit; font-size: 10px; padding: 1px 8px; border-radius: 99px; border: 1px solid var(--ui-stroke-secondary); background: transparent; color: var(--ui-text-secondary); cursor: pointer; }
.bsm-fbtn.on { color: var(--ui-accent); border-color: color-mix(in oklch, var(--ui-accent) 50%, var(--ui-stroke-secondary)); }
.bsm-list { flex: 1 1 auto; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; padding-right: 2px; }
.bsm-group { display: flex; flex-direction: column; gap: 2px; }
.bsm-groupHead { display: flex; align-items: center; gap: 5px; font: inherit; background: transparent; border: 0; padding: 3px 2px; color: var(--ui-text-secondary); cursor: pointer; text-align: left; }
.bsm-groupLabel { font-weight: 600; font-size: 11px; }
.bsm-groupCount { color: var(--ui-text-quaternary); font-size: 10px; }
.bsm-groupExtra { color: var(--ui-text-warn, var(--ui-accent)); }
.bsm-hint { font-size: 10px; color: var(--ui-text-quaternary); padding: 2px 24px; }
.bsm-row { display: flex; align-items: center; gap: 6px; padding: 4px 6px; border-radius: 6px; cursor: pointer; border: 1px solid transparent; }
.bsm-row:hover { background: color-mix(in oklch, var(--ui-accent) 6%, transparent); }
.bsm-row.on { border-color: color-mix(in oklch, var(--ui-accent) 45%, var(--ui-stroke-secondary)); background: color-mix(in oklch, var(--ui-accent) 8%, transparent); }
.bsm-row.hidden-chat .bsm-rowTitle { font-style: italic; }
.bsm-row.archived .bsm-rowTitle { text-decoration: line-through; text-decoration-color: var(--ui-stroke-secondary); }
.bsm-projDot { width: 8px; height: 8px; border-radius: 3px; flex: 0 0 auto; }
.bsm-projDot-none { background: var(--ui-stroke-secondary); opacity: .5; }
.bsm-rowMain { flex: 1 1 auto; min-width: 0; }
.bsm-rowTop { display: flex; align-items: center; gap: 5px; min-width: 0; }
.bsm-rowTitle { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bsm-rowSub { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; font-size: 10px; color: var(--ui-text-quaternary); }
.bsm-childChip { font: inherit; font-size: 10px; color: var(--ui-text-secondary); border: 1px solid var(--ui-stroke-secondary); background: transparent; border-radius: 99px; padding: 0 7px; cursor: pointer; flex: 0 0 auto; }
.bsm-childChip.on { color: var(--ui-accent); border-color: color-mix(in oklch, var(--ui-accent) 50%, var(--ui-stroke-secondary)); }
.bsm-children { display: flex; flex-direction: column; gap: 2px; margin: 0 0 2px 22px; padding: 3px 4px; border-left: 2px solid var(--ui-stroke-secondary); }
.bsm-child { display: flex; align-items: center; gap: 5px; font-size: 10px; color: var(--ui-text-secondary); padding: 2px 4px; border-radius: 4px; }
.bsm-child[role="button"] { cursor: pointer; }
.bsm-child[role="button"]:hover { color: var(--ui-accent); }
.bsm-childGoal { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1 1 auto; }
.bsm-subEmpty, .bsm-subError { font-size: 10px; color: var(--ui-text-quaternary); margin: 0 0 2px 22px; }
.bsm-childNote { font-size: 9px; color: var(--ui-text-quaternary); margin: 0 0 2px 22px; }
.bsm-archSub { margin: 2px 0 0 12px; display: flex; flex-direction: column; gap: 1px; }
.bsm-archHead { font-size: 10px; color: var(--ui-text-quaternary); padding: 2px 6px; }
.bsm-roomRow .bsm-rowSub { font-size: 10px; }
.bsm-chipStatus { display: inline-flex; align-items: center; gap: 5px; font: inherit; font-size: 11px; background: transparent; border: 0; color: var(--ui-text-tertiary); cursor: pointer; padding: 0 4px; }
.bsm-retry { font: inherit; font-size: 10px; background: transparent; border: 1px solid var(--ui-stroke-secondary); color: var(--ui-text-secondary); border-radius: 6px; padding: 1px 8px; cursor: pointer; }
.bsm-retry:hover { color: var(--ui-accent); border-color: color-mix(in oklch, var(--ui-accent) 50%, var(--ui-stroke-secondary)); }
/* Phase-2 action affordances + A4 member chips. */
.bsm-acts { display: inline-flex; flex: 0 0 auto; gap: 3px; align-items: center; }
.bsm-act { font: inherit; font-size: 10px; padding: 1px 7px; border-radius: 99px; border: 1px solid var(--ui-stroke-secondary); background: transparent; color: var(--ui-text-secondary); cursor: pointer; }
.bsm-act:hover:not(:disabled) { color: var(--ui-accent); border-color: color-mix(in oklch, var(--ui-accent) 50%, var(--ui-stroke-secondary)); }
.bsm-act:disabled { cursor: not-allowed; opacity: .55; color: var(--ui-text-quaternary); }
.bsm-act-dim { font-size: 9px; padding: 0 6px; color: var(--ui-text-quaternary); }
.bsm-roomA4 { display: inline-flex; flex-wrap: wrap; gap: 3px; align-items: center; min-width: 0; }
/* A2/A3 confirm dialog detail rows (scoped to the pane's dialog markup). */
.bsm-dialogRow { display: flex; gap: 6px; font-size: 12px; align-items: baseline; margin: 2px 0; }
.bsm-dialogNote { font-size: 11px; color: var(--ui-text-tertiary); margin: 6px 0; white-space: pre-wrap; }
.bsm-idle { font-size: 11px; color: var(--ui-text-tertiary); }
`
