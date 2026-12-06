# Stub-Scaffold spec — bot-session-manager Phase 2 (implementation)

Mechanically executable scaffold list for the implementer (cards t_32ce345e → T-002/T-003/T-004).
Every file below is created fresh; bodies marked `throw` are honest `Error('not implemented (Phase 2)')`
stubs — the FROZEN signatures come from `docs/design/design.md` §2/§4.

## Create in `~/projects/bot-session-manager/`

### 1. `plugin.js` (single ESM file, disk door)

```js
/** bot-session-manager — desktop plugin (Phase 1: read-only).
 *  Imports allowed: @hermes/plugin-sdk, react, react/jsx-runtime ONLY.
 *  FROZEN data contracts: docs/design/design.md §2 (R1..R10), §3 row model, §4 widget mapping.
 *  Constants (FROZEN): ACTIVE_WINDOW_S=90, WORKER_ACTIVE_WINDOW_S=150, POLL_MS=5000. */
import {
  host, haptic, useValue, atom, computed, queryClient, useQuery, useQueryClient,
  Badge, Button, CopyButton, Codicon, ConfirmDialog, DropdownMenu, EmptyState, ErrorState,
  Kbd, ScrollArea, SearchField, SegmentedControl, Separator, Skeleton, StatusDot, Switch,
  Tabs, Tip, Tooltip, LogView, cn, icons, relativeTime, fmtDateTime, profileColor
} from '@hermes/plugin-sdk'
import { jsx, jsxs, Fragment } from 'react/jsx-runtime'

export const ACTIVE_WINDOW_S = 90
export const WORKER_ACTIVE_WINDOW_S = 150
export const POLL_MS = 5000

/** Query keys, all prefixed by host.state.connectionId.get() (design §1). */
export function sessionsKey() { return ['bot-sessions', 'live', host.state.connectionId.get()] }
export function activeListKey() { return ['bot-sessions', 'active', host.state.connectionId.get()] }
export function rosterKey() { return ['bot-sessions', 'roster', host.state.connectionId.get()] }
export function storedKey() { return ['bot-sessions', 'stored', host.state.connectionId.get()] }
export function roomKey(roomId) { return ['bot-sessions', 'room', host.state.connectionId.get(), roomId] }
export function subagentRosterKey() { return ['bot-sessions', 'sub-roster', host.state.connectionId.get()] }
export function projectKey() { return ['bot-sessions', 'projects', host.state.connectionId.get()] }

/** R1..R10 fetchers — signatures FROZEN to design §2; bodies per the doc's exact params. */
export async function fetchLiveSessions() { throw new Error('R1: implement per design §2 R1') }
export async function fetchActiveList() { throw new Error('R2: implement per design §2 R2') }
export async function fetchRoster() { throw new Error('R3: implement per design §2 R3') }
export async function fetchStoredPage() { throw new Error('R4: implement per design §2 R4 (picker leg)') }
export async function fetchProjectStoredRows(projectId) { throw new Error('R4′: implement per design §2 R4′ (projects.project_sessions, project-scoped)') }
export async function fetchSessionInfo(sessionId) { throw new Error('R5: implement per design §2 R5') }
export async function fetchSubagentRoster() { throw new Error('R6 companion: implement per design §2 R6') }
export async function fetchRooms() { throw new Error('R7: implement per design §2 R7') }
export async function fetchRoomState(roomId) { throw new Error('R8: implement per design §2 R8') }
export async function resolveProjectForCwd(cwd) { throw new Error('R9: implement per design §2 R9') }
export async function fetchProjects() { throw new Error('R10: implement per design §2 R10') }

/** Row model build (design §3, FROZEN shape). Pure function: no IO.
 *  `projectStored` = R4′ rows (StoredSessionRow facts, project-scoped only). */
export function buildSessionRows({ live, active, stored, projectStored, roster, subRoster }) {
  throw new Error('rows: implement per design §3')
}
/** Badge derivation (design §2 R2/R3/R8). Pure. */
export function deriveBadge({ status, workerLastActive, driverStatus, now }) {
  throw new Error('badge: implement per design §3')
}
/** Widget field resolution incl. R9 chain + no-guess rule (design §4 table). Pure. */
export function resolveWidgetFields({ row, info, picker, project }) {
  throw new Error('widget fields: implement per design §4 table')
}

export default {
  id: 'bot-session-manager',
  name: 'Bot Session Manager',
  register(ctx) {
    ctx.register({
      id: 'pane',
      area: 'panes',
      title: 'Bot Sessions',
      data: { placement: 'left', width: '320px' },
      render: () => { throw new Error('WidgetPane: implement per design §3/§4') }
    })
    ctx.register({
      id: 'chip',
      area: 'statusBar.right',
      order: 130,
      render: () => { throw new Error('chip: running count per design §1') }
    })
    ctx.register({
      id: 'command',
      area: 'PALETTE_AREA',
      run: () => { throw new Error('palette: navigate/focus pane per design §1') }
    })
  }
}
```

UI components in `jsx()/jsxs()` (NOT JSX syntax). Components: `WidgetPane` (widget block +
toolbar + list), `RoomGroup`, `BotChatGroup`, `TopicGroup`, `WorkersGroup` (collapsed),
`SessionRow`, `SubagentChildren`, `WidgetBlock`, `FilterBar`. Filter/sort/selection state via
`atom` + `ctx.storage` (`filter.bot`, `filter.source`, `filter.project`, `sort`, `showHidden`,
`selectedSessionId`).

### 2. `plugin.yaml` — NONE in Phase 1 (adjudication P1-5)

The standalone desktop door (`~/.hermes/desktop-plugins/<id>/`) loads ONLY `plugin.js`
(two-door contract, `references/desktop-plugins.md:10-24`); a bare `plugin.yaml` there
participates in nothing. Identity metadata already lives in the default export (`id`, `name`).
Runtime config persists via `ctx.storage` keys (`show_workers_group`, design §1) — no
`config_schema`. The agent-plugin package (plugin.yaml + Python counts backend) is a Phase-2
design item (D-07).

### 3. `README.md`

Sections: what it is (1 ¶), Phase 1 features (4 bullets from design §3/§4), deploy/rollback
(design §6.3/§6.7 verbatim), verify checklist (design §6.6 verbatim), Phase-2 contract pointer
(`docs/design/design.md §5`), limitation note (no card counts yet / D-07, no cross-gateway
union / D-09, no member-update RPC / D-08).

## Files to touch afterwards

- `TASKS.md`: T-002/T-003/T-004 → done with 1-line summary + commit hash.
- `docs/design/design.md`: header only — FROZEN marker per adjudication card t_a6ca7670
  (NOT by the implementer; it is already adjudicated by then).

## Files NOT to touch

- `~/.hermes/hermes-agent/**` (core, any file) — no exception.
- `~/.hermes/desktop-plugins/iowap/**`, `~/.hermes/desktop-plugins/project-board-plugin/**`
  (other plugins).
- `~/.hermes/kanban/boards/**` (never write; read-only backend is DEFERRED — D-07).
- `PROJECT.md`, `CONTEXT.md` (read-only spec sources).
- Live processes: no `hermes serve`/gateway restart, no app restart (activation = Ctrl+K →
  Reload desktop plugins).

## Deploy step (after commit)

```bash
node --check plugin.js                    # must pass pre-deploy
mkdir -p ~/.hermes/desktop-plugins/bot-session-manager/
cp -r ~/projects/bot-session-manager/plugin.js ~/projects/bot-session-manager/README.md \
  ~/.hermes/desktop-plugins/bot-session-manager/   # NO plugin.yaml — adjudication P1-5 (design §6.2)
sha256sum plugin.js ~/.hermes/desktop-plugins/bot-session-manager/plugin.js   # must match; report both
```
