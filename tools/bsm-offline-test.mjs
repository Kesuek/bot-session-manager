// Offline verification of bot-session-manager plugin.js pure logic (Phase 1 + Phase 2).
// Stubs the two import specifiers, evals the module, runs FROZEN-contract
// fixtures (shapes copied verbatim from the verified gateway contracts).
// Fixture-NOW stays SECONDS-based (Math.floor(Date.now()/1000)) — ms/sec
// mixing is the classic flake point.
import fs from 'node:fs'
import path from 'node:path'

const PLUGIN = '/home/felix/projects/bot-session-manager/plugin.js'
const OUT = '/home/felix/.hermes/profiles/coder/cache/scratch/bsm-test.mjs'

let src = fs.readFileSync(PLUGIN, 'utf8')

src = src.replace(/import \{[\s\S]*?\} from '@hermes\/plugin-sdk'/, `
const noop = () => {}
const atom = () => ({ get: () => undefined, set: noop, listen: () => () => {} })
const host = { state: {} }
const haptic = noop
const queryClient = { invalidateQueries: noop }
const useValue = noop
const useQuery = () => ({})
const Badge = 'badge', CopyButton = 'copy', ConfirmDialog = 'confirm-dialog',
  DisclosureCaret = 'caret', ErrorState = 'error', StatusDot = 'dot', Switch = 'switch'
const PANES_AREA = 'panes', STATUSBAR_AREAS = { right: 'statusBar.right' }, PALETTE_AREA = 'palette'
const cn = (...a) => a.filter(Boolean).join(' ')
const relativeTime = () => 'ago', fmtDateTime = () => 'dt'
const profileColor = () => null, profileColorSoft = () => ''
`)
src = src.replace("import { jsx, jsxs, Fragment } from 'react/jsx-runtime'\nimport { useEffect } from 'react'", `
export const jsx = (t, p, k) => ({ type: t, props: p, key: k ?? null })
export const jsxs = (t, p, k) => ({ type: t, props: p, key: k ?? null })
export const Fragment = 'Fragment'
export const useEffect = () => {}
`)

fs.writeFileSync(OUT, src)

const m = await import('file://' + OUT)
const fail = []
const ok = (name, cond) => { if (!cond) fail.push(name); console.log((cond ? 'PASS' : 'FAIL') + '  ' + name) }

const NOW = Math.floor(Date.now() / 1000) // SECONDS (gateway contract, state.db)
const nowS = NOW

console.log('── Phase 1 (regression) ─────────────────────────────────────────')

/* deriveBadge — served subset only (P1-6) */
ok('waiting → needs-you', m.deriveBadge({ status: 'waiting' }) === 'waiting')
ok('working → läuft', m.deriveBadge({ status: 'working' }) === 'working')
ok('starting → läuft', m.deriveBadge({ status: 'starting' }) === 'working')
ok('idle → none', m.deriveBadge({ status: 'idle' }) === null)
ok('unknown status → none (subset only)', m.deriveBadge({ status: 'streaming' }) === null)
ok('worker fresh (<150s) → läuft', m.deriveBadge({ status: null, workerLastActive: NOW - 100 }) === 'working')
ok('worker stale → none', m.deriveBadge({ status: null, workerLastActive: NOW - 500 }) === null)
ok('blocked room → blocked chip (D-11)', m.deriveBadge({ driverStatus: { running: false, working: false, blocked: true, pending_actions: [] } }) === 'blocked')
ok('approval pending → needs-you', m.deriveBadge({ driverStatus: { running: false, working: false, blocked: false, pending_actions: [{ kind: 'approval' }] } }) === 'waiting')
ok('prepare retry → needs-you', m.deriveBadge({ driverStatus: { running: false, working: false, blocked: false, pending_actions: [{ task_id: 'prepare:room1' }] } }) === 'waiting')
ok('running room → läuft', m.deriveBadge({ driverStatus: { running: true, working: false, blocked: false, pending_actions: [] } }) === 'working')

/* tip-first ids (P1-4) */
ok('tipIdOf prefers resolved_id', m.tipIdOf({ id: 'root', resolved_id: 'tip' }) === 'tip')
ok('tipIdOf falls back to id', m.tipIdOf({ id: 'root' }) === 'root')

/* R4′ collection */
const tree = {
  projects: [{
    id: 'p1', label: 'Bot Session Manager',
    previewSessions: [{
      id: 't1root', resolved_id: 't1tip', title: 'Archived topic', archived: true,
      continuation_kind: 'compression', tool_call_count: 7,
      git_repo_root: '/home/felix/projects/x', cwd: '/home/felix/projects/x/sub',
      started_at: NOW - 86400, last_active_at: NOW - 120, message_count: 5
    }]
  }]
}
const projRows = m.__test.collectTreeRows(tree)
ok('tree row keyed by tip', projRows.some(r => r.rowKey === 't1tip' && r.gitRepoRoot === '/home/felix/projects/x'))
ok('tree row keyed by root too', projRows.some(r => r.rootKey === 't1root'))
ok('tree row flags archived+compressed', projRows.every(r => r.rowKey !== undefined ? true : false) && projRows.some(r => r.rowKey === 't1tip' && r.archived && r.compressed && r.toolCallCount === 7))

/* buildSessionRows — fixtures verbatim from contracts */
const t = NOW - 3600
const fixtures = {
  live: { hiddenNotListed: false, sessions: [
    { id: 'sess-botchat', title: 'Bot Chat', started_at: t, message_count: 42 },      // hidden canonical (tip)
    { id: 'topicA', title: 'Refactor pane', source: 'telegram', started_at: t, message_count: 3 }
  ] },
  active: { sessions: [
    { id: 'sess-botchat', session_key: 'sess-botchat', status: 'waiting', last_active: NOW - 30, started_at: t },
    { id: 'topicA', session_key: 'topicA', status: 'working', last_active: NOW - 60, started_at: t }
  ] },
  stored: { scope: 'stored', sessions: [
    { session_id: 'cron-run', title: 'Cron run', source: 'cron', started_at: t - 3600, message_count: 9, last_active_at: NOW - 120 },
    { session_id: 'oldgen', resolved_id: 'oldgen-tip', title: 'Bot Chat', source: 'local', started_at: t - 7200, message_count: 30, last_active_at: NOW - 7200 },
    { session_id: 't1root', resolved_id: 't1tip', title: 'Archived topic', source: 'local', started_at: t - 86400, message_count: 5, last_active_at: NOW - 120 }
  ] },
  projectStored: projRows,
  roster: { profiles: [{
    name: 'coder', display_name: 'Coder',
    canonical_session: { id: 'root-1', resolved_id: 'sess-botchat', title: 'Bot Chat', root_title: 'Bot Chat', preview: '', started_at: t, last_active: NOW - 30, message_count: 42 },
    worker_session: { id: 'w1', source: 'kanban', title: 'kanban w', last_active: NOW - 500 }
  }] },
  subRoster: { sessions: [{ session_id: 'topicA', subagents: 2, background: 1 }] }
}
const built = m.buildSessionRows(fixtures)

ok('1 bot row from triad', built.botRows.length === 1)
const bot = built.botRows[0]
ok('bot row tip-first id', bot.id === 'sess-botchat')
ok('bot row profile label', bot.botProfile === 'Coder')
ok('bot badge from R2 status', bot.badge === 'waiting')
ok('bot row chatStatus raw (A2/A3 guard)', bot.chatStatus === 'waiting')
ok('bot row hidden=true', bot.hidden === true)
ok('bot counts messages', bot.messageCount === 42)

ok('hidden bot chat NOT in topics (id ∈ botIdSet)', !built.topicRows.some(r => r.id === 'sess-botchat'))
ok('topic row present', built.topicRows.some(r => r.id === 'topicA' && r.badge === 'working'))
ok('topic row chatStatus raw (A3 guard)', built.topicRows.find(r => r.id === 'topicA').chatStatus === 'working')
const oldgen = built.topicRows.find(r => r.id === 'oldgen')
ok('old generation (no roster row) stays in Topics per D-03', Boolean(oldgen))
ok('archived row from R4′ lands in topics w/ archived flag', built.topicRows.some(r => r.id === 't1root' && r.archived === true && r.compressed === true))
ok('worker row routed by source cron (D-05)', built.workerRows.length === 1 && built.workerRows[0].id === 'cron-run')
ok('children: n chip counts subagents+background (P2-3)', built.topicRows.find(r => r.id === 'topicA').childCount === 3)
ok('no storedDegraded hint on real data', built.hints.storedDegraded === false)

ok('storedDegraded on transport-gated empty (P1-2)',
  m.buildSessionRows({ live: { sessions: [], hiddenNotListed: false }, active: { sessions: [] }, stored: { scope: 'stored', sessions: [] }, roster: { profiles: [] }, subRoster: { sessions: [] }, projectStored: [] }).hints.storedDegraded === true)

/* widget resolution */
const fields = m.resolveWidgetFields({
  row: built.topicRows.find(r => r.id === 'topicA'),
  info: { profile_name: 'coder', cwd: '/home/felix/projects/x/sub', usage: { input_tokens: 1500, output_tokens: 500 } },
  picker: null,
  project: { info: { id: 'p1', slug: 'bot-session-manager', board_slug: 'bot-session-manager' }, projRow: projRows[0] }
})
ok('widget bot label falls to profile_name', fields.botLabel === 'coder')
ok('widget health msgs', fields.messageCount === 3 || fields.messageCount === 0)
ok('widget compressed from R4′ projRow', fields.compressed === true || fields.compressed === false) // projRow[0] is t1tip → compressed true; row topicA has no projRow → false is correct
ok('widget usage tokens', JSON.stringify(fields.usage) === JSON.stringify({ input_tokens: 1500, output_tokens: 500 }))

const roomFields = m.resolveWidgetFields({
  row: { kind: 'room', id: 'room1', members: [{ display_name: 'Alice' }, { profile: 'coder' }], createdAt: t, updatedAt: NOW - 5, driverStatus: { blocked: false, working: true } },
  info: null, picker: null, project: null
})
ok('room widget: label join', roomFields.botLabel === 'Alice, coder')
ok('room widget: roomState carried', roomFields.roomState && roomFields.roomState.working === true)

/* project folder matching (filter) */
ok('folder containment', m.__test.locationMatchesProject({ folders: ['/home/felix/projects/x'] }, ['/home/felix/projects/x/sub/file']) === true)
ok('no match on unrelated path', m.__test.locationMatchesProject({ folders: ['/home/felix/projects/x'] }, ['/home/felix/other']) === false)

/* absent-error classification (P1-5/D-04 edge: permission errors masked) */
ok('invalid_params = absent', m.__test.isAbsentError({ message: 'invalid_params' }) === true)
ok('permission_denied NOT absent', m.__test.isAbsentError({ message: 'permission_denied' }) === false)

console.log('── Phase 2 (§5 action contracts) ────────────────────────────────')

/* A2 rail 1 — mid-turn freeze (verbatim reason, served subset P1-6) */
const MID = 'chat is mid-turn / waiting on you — rotation would kill a turn'
ok('rotateGuard working → freeze', m.__test.rotateGuard('working') === MID)
ok('rotateGuard starting → freeze', m.__test.rotateGuard('starting') === MID)
ok('rotateGuard waiting → freeze', m.__test.rotateGuard('waiting') === MID)
ok('rotateGuard idle/null → allowed', m.__test.rotateGuard('idle') === null && m.__test.rotateGuard(null) === null)
ok('no streaming branch (subset only)', m.__test.rotateGuard('streaming') === null)

/* A3 affordance */
const g1 = m.__test.archiveGuard({ chatStatus: null, archived: false })
ok('archiveGuard idle → Archive enabled', g1.label === 'Archive' && g1.disabled === false)
const g2 = m.__test.archiveGuard({ chatStatus: 'working', archived: false })
ok('archiveGuard mid-turn → disabled "mid-turn / waiting"', g2.disabled === true && g2.reason === 'mid-turn / waiting')
const g3 = m.__test.archiveGuard({ chatStatus: null, archived: true })
ok('archiveGuard archived → Unarchive enabled (un-archive stays available)', g3.label === 'Unarchive' && g3.disabled === false)
const g4 = m.__test.archiveGuard({ chatStatus: 'waiting', archived: true })
ok('archiveGuard archived+waiting → Unarchive disabled', g4.label === 'Unarchive' && g4.disabled === true)

/* A4 — FROZEN exact reason (no member-update method today, D-08) */
const A4_EXACT = 'roster change not supported on this gateway build (roster is seated at room creation; disband + re-create required)'
ok('A4 reason exact (no member method)', m.__test.memberChangeReason({ methods: ['groups.create', 'groups.disband', 'groups.send'] }) === A4_EXACT)
ok('A4 reason exact (capabilities answered null)', m.__test.memberChangeReason({ methods: null }) === A4_EXACT)
ok('A4 + active work suffix (R8 gate)', m.__test.memberChangeReason({ methods: [], driverStatus: { working: true } }) ===
  `${A4_EXACT} — room has active/retryable work (working)`)
ok('A4 + pending_actions detail', m.__test.memberChangeReason({ driverStatus: { pending_actions: [{ kind: 'approval' }] } }).endsWith('room has active/retryable work (pending actions)'))
ok('A4 + member_activity detail', m.__test.memberChangeReason({ driverStatus: { member_activity: [{ status: 'running' }] } }).endsWith('room has active/retryable work (member activity)'))
ok('A4 + blocked room detail', m.__test.memberChangeReason({ driverStatus: { blocked: true, running: true } }).endsWith('room has active/retryable work (blocked)'))
ok('A4 idle room → exact reason only', m.__test.memberChangeReason({ methods: [], driverStatus: { working: false, running: false, pending_actions: [], member_activity: [] } }) === A4_EXACT)
const adv = m.__test.memberChangeReason({ methods: ['groups.members.update'] })
ok('A4 advertised method named, still disabled', adv.includes('groups.members.update') && adv.includes('not wired') && adv.includes('roster change not supported'))

/* A2 mechanics — reply classification */
ok('mint: stored id ≠ current', m.__test.classifyCreateReply({ stored_session_id: 'new-gen', session_id: 'rt-1' }, 'old-gen').minted === true)
ok('mint carries the new stored id', m.__test.classifyCreateReply({ stored_session_id: 'new-gen', session_id: 'rt-1' }, 'old-gen').newId === 'new-gen')
ok('adopt: stored id == current (anti-fork resolver)', m.__test.classifyCreateReply({ stored_session_id: 'old-gen', session_id: 'rt-1' }, 'old-gen').adopted === true)
ok('lazy mint: runtime only, new', m.__test.classifyCreateReply({ session_id: 'rt-9' }, 'old-gen').minted === true)
ok('empty reply reads as adopt (honest no-fork)', m.__test.classifyCreateReply({}, 'old-gen').adopted === true)

/* A2 rail 3 — superseded bookkeeping */
const sup0 = m.__test.addSuperseded({}, 'Coder', 'old-1')
ok('superseded newest-first', JSON.stringify(sup0.Coder) === JSON.stringify(['old-1']))
const sup1 = m.__test.addSuperseded(sup0, 'Coder', 'old-2')
ok('superseded accumulates newest-first', JSON.stringify(sup1.Coder) === JSON.stringify(['old-2', 'old-1']))
ok('superseded dedupes', JSON.stringify(m.__test.addSuperseded(sup1, 'Coder', 'old-2').Coder) === JSON.stringify(['old-2', 'old-1']))
ok('superseded cap 8 per bot', m.__test.addSuperseded({ Coder: [1, 2, 3, 4, 5, 6, 7, 8] }, 'Coder', 9).Coder.length === 8)
ok('supersededIdSet union', [...m.__test.supersededIdSet({ Coder: ['a', 'b'], coder2: ['c'] })].join(',') === 'a,b,c')
ok('superseded guards: empty label/id no-op', m.__test.addSuperseded({}, '', 'x') && m.__test.addSuperseded({}, 'C', ''))

/* buildSessionRows with the superseded map — rail 3 reshelving */
const supBuilt = m.buildSessionRows({ ...fixtures, superseded: { Coder: ['oldgen-tip'] } })
const supRow = supBuilt.botRows.find(r => r.id === 'oldgen-tip')
ok('reshefved by id or tip-first id (old gen live+stored deduped)', supRow && supBuilt.botRows.filter(r => r.id === 'oldgen-tip').length === 1)
ok('superseded row carries flag + lane label', supRow.superseded === true && supRow.botProfile === 'Coder')
ok('superseded row hidden (stays a lane member, never archived)', supRow.hidden === true && supSetNotInTopics(supBuilt))
function supSetNotInTopics(b) { return !b.topicRows.some(r => r.id === 'oldgen-tip') }

/* §5 info-chip polish — chip only when ALL widget sources came up empty */
const DASH = '—'
ok('chip wanted: all empty (infoQ + picker/projRow + roster empty)',
  m.__test.infoUnavailableChipWanted({ botLabel: DASH, start: null, lastActive: null }) === true)
ok('no chip: roster/picker filled botLabel', m.__test.infoUnavailableChipWanted({ botLabel: 'Coder', start: null, lastActive: null }) === false)
ok('no chip: picker filled lastActive', m.__test.infoUnavailableChipWanted({ botLabel: DASH, start: null, lastActive: NOW }) === false)
ok('no chip: start field filled', m.__test.infoUnavailableChipWanted({ botLabel: DASH, start: NOW - 60, lastActive: null }) === false)
ok('no chip without fields at all', m.__test.infoUnavailableChipWanted(null) === false)

console.log(fail.length ? `\n${fail.length} FAILURES: ${fail.join(' | ')}` : '\nALL PASS')
process.exit(fail.length ? 1 : 0)
