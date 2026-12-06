# Design — `bot-session-manager` Desktop Plugin (Phase 1 + Phase-2 Contracts)

**Status:** DRAFT v1.0 — awaiting third-man review (`t_69c7c5e3`) + adjudication (`t_a6ca7670`).
FROZEN marker lands only via the adjudication card (then this header becomes `FROZEN <date>`).
Doc lives untracked in `docs/design/` until the implementation commits it ("commit with implementation").

**Spec sources (binding):** `PROJECT.md` (Ronny-Spec, gaps, actions, site rules) ·
`CONTEXT.md` (live-verified data basis) · live source reads cited below as `path:line`
(all verified 2026-12-06 against `~/.hermes/hermes-agent/`).

**Language:** English (code/docs convention). German spec terms are kept verbatim where they name features.

---

## 0. Scope & ground rules

- **Phase 1 is read-only.** No action buttons are functional. Deactivated buttons render with a
  disabled state + tooltip reason (Phase 2 wires them).
- **Phase 2 ships decisions only** (§5): signatures + call maps, no implementation, no UI mock-ups.
- **No core changes** under `~/.hermes/hermes-agent/`; no restarts of `hermes serve` / gateway /
  the desktop app from this project. Activation = *Ctrl+K → Reload desktop plugins*.
- Plugin-only surfaces: SDK door `@hermes/plugin-sdk` only. Allowed imports: `@hermes/plugin-sdk`,
  `react`, `react/jsx-runtime`. UI is written with `jsx()/jsxs()` calls — the file is never compiled.
- **Fail-loud principle (from hermes-bots):** a failed lookup must never read as "nothing exists"
  (hermes-bots canonical-chat FAIL-CLOSED rule, `canonical-chat.ts:374-377`). Phase 1 shows error
  rows, not empty groups, when an RPC fails.
- **Nothing is guessed from `$HOME`.** Directory→project→board resolution only through
  `projects.for_cwd` (§4.3). `null` project ⇒ no link, rendered as `—`.

---

## 1. Plugin surface & module layout

| Concern | Decision |
|---|---|
| Plugin `id` | `bot-session-manager` (= folder name) |
| Deploy location | `~/.hermes/desktop-plugins/bot-session-manager/` (disk door), deployed from repo |
| Contributed areas | `panes` (placement `left`, title "Bot Sessions", width ≈ 320 px), `statusBar.right` chip (room/bot running count), `PALETTE_AREA` command "Bot Sessions: focus pane" |
| Pane composition | Widget block (top, fixed) + filter/sort toolbar + grouped list (scroll) |
| State | local `atom`s for filter/sort/selection; React Query for feeds (`useQuery`, `refetchInterval: 5s` max — roster cadence of hermes-bots); no hand-rolled poll loops |
| Persistence | `ctx.storage` keys: `filter.*`, `sort`, `showHidden`, `selectedSessionId` (namespaced by plugin) |
| Connection scoping | every query key prefixed with `host.state.connectionId` (bundled kanban + hermes-bots roster pattern); a gateway switch is a clean cache miss |

Roster liveness constants — **FROZEN** (copied from hermes-bots, cited for consistency):

```
ACTIVE_WINDOW_S = 90        // row-helpers.ts:67 "active now" pulse window
WORKER_ACTIVE_WINDOW_S = 150 // row-helpers.ts:86 kanban/tool worker aliveness
POLL_MS = 5_000             // matches the roster's every-connection-cadence
```

---

## 2. Data layer — exact RPC map (FROZEN)

Desktop talks to the gateway over the JSON-RPC door `host.request(method, params)`.
Method/param sets below are declared in `tui_gateway/contracts/*.py` and served by
`gateway/session_controls.py:255-278` (handlers) / `gateway/session_group_controls.py:14-64`
(groups + profiles). Feature-detect rule for every call: on any
`invalid_params` / method-not-found-class error ⇒ catch, mark the feature *absent for this
gateway*, degrade per the Fallback column, and show a one-line "gateway older than X" hint —
never retry silently more than once, never mask a permission error as absence.

### R1 — Live session feed (includes hidden Bot-Chats)

```js
host.request('session.list', { include_hidden: true, limit: 200 })
```

- Served by `session_controls.py:622-680`; `include_hidden` is a legal param there
  (`session_controls.py:626-633`); hidden/archived rows are kept when the param is truthy
  (`session_controls.py:671`). This is the only door Bot-Chats are visible through
  (CONTEXT.md: they are born hidden; CLI `--all` does not show them).
- Row shape (`sessions.py:218-228`, `SessionListRow`): `{ id, resolved_id?, title, preview,
  started_at, message_count, live_message_count?, source, lineage_root_id? }`.
- Legacy gateways without the param refuse with `invalid_params` → Fallback: retry without the
  param, label the Bot-Chats group "hidden chats not listed on this gateway (update needed)".
- Feature detect (like hermes-bots' full-scan path) — no `session.list` full-scan retries in
  Phase 1 beyond this single fallback.

### R2 — Liveness / badge feed (hidden chats included)

```js
host.request('session.active_list', { current_session_id: host.state.activeSessionId?.get() })
```

- Served by `gateway/session_active_list.py:27-90`; **includes the hidden-chat population on
  purpose** ("hidden chats included", `session_active_list.py:61-63`) — this is the badge source.
- Row shape (`sessions.py:284-296`, `SessionActiveItem`): `{ current, id, last_active,
  message_count, model, preview, session_key, source, started_at, status, title }`.
- `status` ∈ `LiveSessionStatus` = `idle | starting | waiting | working | streaming | resuming`
  (`sessions.py:64-71`). `'waiting'` ⇒ **needs-you** badge (a held question: shared control
  approval or viewer clarify/batch, `session_active_list.py:38-43`); `working | streaming |
  starting` ⇒ **läuft** badge. `idle/resuming` ⇒ no badge.
- The desktop app's own sidebar already consumes this verb (docstring at
  `session_active_list.py:10-12`) — same feed, same semantics.

### R3 — Profile/bot roster (union within the active gateway)

```js
host.request('profiles.list', { include_sessions: true })
```

- Served by `gateway/session_group_controls.py` (`groups.list`-family dispatch → `_profiles`,
  `session_group_controls.py:427ff`), params exact `{ include_sessions }` + optional `profile`.
- Per-profile row: `{ name, path, is_default, model, provider, description, display_name,
  skill_count, has_avatar, …, canonical_session, worker_session, last_session }` where the
  session field triad comes from `_bot_sessions` (`session_group_controls.py:387-396`) — the
  roster's status-dot session is the **canonical Bot Chat** (the forever chat), the
  `worker_session` is the newest kanban/tool worker row.
- **Bot(s) derivation:** Bot = profile row. `display_name` (else `name`) is the label.
- **läuft badge for a bot:** `now - worker_session.last_active < WORKER_ACTIVE_WINDOW_S`
  (hermes-bots `workerActiveAt`, `row-helpers.ts:92-95`) **or** its canonical chat holds an
  `R2` row with status `working/streaming/starting`. Older gateways omit `worker_session` ⇒
  badge stays false (documented degradation, `row-helpers.ts:88-91`).
- Cross-gateway union (multiple `ConnectionId`s à la hermes-bots) is **DEFERRED** (D-09):
  Phase 1 scopes the roster to the active gateway; the widget prints each bot with its
  profile label so mixed profiles stay attributable.

### R4 — Stored page (picker enrichment: cwd / git / pin / archive flags)

```js
// once per pane open + on sessions.changed invalidation; NOT per row
host.request('session.list', { scope: 'stored', include_hidden: true, picker: true, limit: 200 })
```

- Stored legs serve legacy local + messaging lineage rows (`session_controls.py:636-639` →
  `session_listing.stored_picker_sessions:103ff`; native-transport readers only — on a
  non-native reader this answers `{ sessions: [] }`, which Phase 1 accepts as "no enrichment").
- Picker rows carry the facts the listing read from the columns
  (`session_picker_fields.py:26-56`): `preview, cwd, git_repo_root (first row's location),
  workspace, git_branch, last_active_at, pinned, last_reply` — plus base `StoredSessionRow`
  fields (`contracts/common.py:113-145`): `id, title, source, started_at, ended_at,
  last_active, message_count, tool_call_count, is_active, parent_session_id, pinned, unread,
  archived, handoff_*, _lineage_root_id, _lineage_ids, continuation_kind`.
- `continuation_kind === 'compression'` ⇒ the row is a projected compression tip ⇒ **Faden-Health
  shows "compressed"** (§4.6). `archived`/`hidden` flags drive the archived subgroup (§3).

### R5 — Per-session banner info (selected session only, on demand)

```js
host.request('session.info', { session_id })   // params: EXACTLY { session_id } (session_controls.py:615-620)
```

- Returns `SessionLiveInfo` (`contracts/common.py:75-110`) merged with inventory/usage
  (`session_local_inventory.py:192-202`): `source, model, provider, lazy, profile_id,
  profile_name, cwd, edit_approval_policy, launch_request, client, tool_count, tools,
  system_prompt, context_length, usage, project` (`ProjectRef { id, slug, name,
  primary_path }`, `common.py:59-65`).
- Used for the widget's profile label + provenance + `usage`. A stored/lazy session answers the
  lazy shape (no `cwd` when no policy exists — `session_local.py:570-620`): widget falls back to
  the R4 picker row for `cwd`/`git_repo_root`.

### R6 — Subagent children of a session

```js
host.request('subagent.list', { session_id })
```

- Contract `tui_gateway/contracts/profiles_vault_complete_foreign_subagents.py:660-709`:
  `subagents: SubagentSnapshot[]` with `{ subagent_id, parent_id, depth, goal, delegation_id,
  model, started_at, status, tool_count, last_tool, accepting_steer, child_session_id }`.
  "Live children owned by this session; other sessions' children never leak."
- **Clickable target:** `child_session_id` (None until the child owns a stored session —
  render as non-clickable chip with its `goal` until then). Click ⇒
  `host.openSession(child_session_id, { profile: <profile of the parent row> })`.
- Companion bulk view `subagent.roster { profile? }` → per-session
  `{ session_id, subagents, background }` counts (`…foreign_subagents.py:712-730`) — fetched
  once per pane refresh for the per-row "children: n" chip without N×R6 storms.

### R7/R8 — Rooms (📌)

```js
host.request('groups.list',  { limit: 50 })        // params {limit, offset?, include_disbanded?}
host.request('groups.state', { room_id })          // per room, params {room_id}
```

- `groups.list` (`groups_bot_relay.py:187-200`): `{ rooms: Room[], next_offset? }` — full
  `Room` rows (most recently changed first), each `{ room_id, name, members, latest_seq,
  created_at, updated_at, disbanded_at?, … }` (`groups_bot_relay.py:58-77`); disbanded rooms
  carry `disbanded_at` — Phase 1 filters them client-side (`include_disbanded` stays absent).
- `groups.state` → `{ room: Room, driver_status?, context?, change_events?: bool }`
  (`groups_bot_relay.py:218-292`).
  - `Room.members: RoomMember[]` = `{ member_id, profile, handle, display_name, target? }` —
    the room roster incl. the seated Bot profiles (widget "Bot(s)" for rooms).
  - `driver_status` = `{ running, working, blocked, counts, pending_actions,
    member_activity, last_error, … }` — room **läuft** = `working || running`;
    room **needs-you** = any `pending_actions` kind `approval` (or `prepare:<room_id>` Retry).
  - `member_activity[].status` ∈ `queued | running | stopping` per member (`RoomMemberActivity`)
    — per-member chips (läuft) inside a room; absent on older gateways ⇒ per-member badge omitted.

### R9/R10 — Project ⇄ Board resolution (no guessing)

```js
host.request('projects.for_cwd', { cwd })          // → { project: ProjectInfo|null, cwd, branch }
host.request('projects.list',   {})                // → { projects: ProjectInfo[], active_id }
```

- Contracts `tui_gateway/contracts/projects_pets.py:151-164` (`for_cwd`) and `:69-70` (`list`).
- `ProjectInfo` (`projects_pets.py:32-45`): `{ id, slug, name, description?, icon?, color?,
  board_slug, primary_path, archived, created_at, folders[] }`.
- **`board_slug` is the stored Kanban-Board-Slug** — the exact mapping CONTEXT.md demands.
  `project.slug` names the file board (`~/.hermes/projects/<slug>/`, PROJECT.md §Widget-6).
- Resolution precedence for one session: `session.info.project` (live, R5) →
  `R4.git_repo_root` → `R4.cwd` → `R5.cwd` → `projects.for_cwd({ cwd: that } )`.
  `for_cwd` answers `project: null` for anything unowned (incl. `$HOME`) ⇒ **no link.**
- `projects.list` is cached per connection (10 min) to enrich `board_slug`/labels.

### Event subscriptions

- `host.onEvent('sessions.changed', …)` — gateway event `sessions.changed` (contracts
  `events.py:890`: "state.db moved; refetch the session list") ⇒ invalidate R1/R4/R6
  (`subagent.roster`) queries.
- Room/roster freshness: React Query `refetchInterval` at 5 s (R2/R3), rooms at 10 s (R8;
  `groups.changed` push, when `change_events` is true, merely accelerates invalidation).

### Read-only `state.db` alternative (CONTEXT.md §3 requirement)

Not needed for Phase 1: every field the widget/sidebar renders is covered by R1–R10.
It exists as a `DEFERRED` contract inside the optional backend (§4.4, D-07): read-only
SQLite (URI `file:...?mode=ro`, `immutable=0`, no writer handle touched) over
`<profile>/state.db sessions` — columns per `persistence/conversation/sessions.py:154` —
would serve stored `cwd/git_repo_root/parent_session_id` facts for gateways whose
`session.list` lacks `picker` enrichment. Phase 2+ only; never a second write path.

---

## 3. Sidebar layout (§1)

### Row model (FROZEN — one discriminated union)

```js
/**
 * @typedef {Object} SessionRow
 * @property {'topic'|'bot'|'room'|'subagent'|'worker'} kind   // group discriminant (rendered labels below)
 * @property {string} id                    // stored session id (or room_id for rooms)
 * @property {string} title
 * @property {string|null} source           // row source ('subagent'|'cron'|'kanban'|platform…)
 * @property {string|null} botProfile       // profile label(s) for Bot(s) column (rooms: joined labels)
 * @property {number|null} startedAt
 * @property {number|null} lastActive
 * @property {number} messageCount
 * @property {'working'|'waiting'|null} badge
 * @property {boolean} hidden               // from hidden/archived population feeds
 * @property {boolean} archived
 * @property {boolean} compressed           // continuation_kind === 'compression'
 * @property {Array<ChildRow>} children     // subagents only, below
 */
/** @typedef {{ subagentId: string, childSessionId: string|null, goal: string, status: string }} ChildRow */
/** @typedef {{ roomId: string, name: string, members: MemberChip[], badge: 'working'|'waiting'|null }} RoomRow */
```

Groups (top→bottom), each **per CONTEXT.md via `include_hidden`-feeds**:

| Group | Rows | Feed |
|---|---|---|
| 📌 **Rooms** | `RoomRow` per `groups.list` entry (disbanded excluded by default) | R7 + R8 |
| 💬 **Bot-Chats** ("kanonische Bot-Chats") | one row per profile from R3 whose `canonical_session` resolves in R1/R2 (fallback: R4); the widget's Bot(s) = that profile | R1 ∪ R2 ∪ R3 |
| 🗂 **Topic-Sessions** | R1 rows minus the hidden population (matched against R2/R3 ids) minus worker rows (→ workers group, D-05), minus archived; archived sub-group (collapsed) from R4's `archived` rows | R1 + R2 + R4 |
| ⚙️ **Workers** (cron u.ä.) — *collapsed by default* (PROJECT.md: "optionaler Gruppenfilter mit ausblendbarem Default") | R4 stored rows whose `source` names a worker class (`cron` etc.). Gateway ground truth: the internal sources `"kanban", "tool", "oneshot"` (+ `api_server`) are **excluded from BOTH feeds** (`persistence/conversation/sessions.py:131`, `gateway/session_listing.py:59-64`, `session_controls.py:662-670`) — kanban/tool worker *presence* therefore arrives only via R3's `worker_session` row (rendered as a status chip on its bot's row, no separate session rows) and subagent rows only via R6. Worker-session deep links stay Phase-2+ (needs a gateway listing path that does not exist today). | R4 (cron rows) + R3 (worker chip) |

- **Subagent children** render nested under their parent topic row from the R6/
  `subagent.roster` counts; a chevron expands the child list; a child click calls
  `host.openSession(child_session_id, { profile })`. Children of compressed parents attach to
  the row its `_lineage_root_id` names (R4).
- Hidden Bot-Chats are **their own permanent group** (NOT mixed into Topic-Sessions) —
  that is the plugin's core lift per CONTEXT.md ("hidden from the global Sessions tab so they
  live in the Bots pane" → made visible here).
- **Filters** (toolbar): Bot (`profile` multiselect from R3 + room members' profile set) ·
  Quelle (`source` values seen in the feeds) · Projekt (from the widget's resolved project —
  filtering rows whose R4 `cwd/git_repo_root` resolves to the same project; rows without a
  location stay unfiltered). Persistence via `ctx.storage` keys from §1.
- **Default sort:** `lastActive` DESC (R2 `last_active`, fallback R4 `last_active_at`, fallback
  `started_at`) — PROJECT.md's default. Pinned rows (R4 `pinned`) sort first inside their group.
- **Badges** (`Badge` component): `läuft` from R2 status/R3 worker/R8 driver; `needs-you`
  from R2 `waiting`/R8 `pending_actions`; `unseen` count (R3 canonical unread, when present).
- Empty/failed feeds render `EmptyState`/`ErrorState` with a Retry — never an ambiguous blank
  (fail-loud rule, §0).

---

## 4. Metadaten-Widget (§2, exact mapping per field)

Rendered for the selected/active row (`$selectedSessionId` defaulting to R2's `current: true`
row at pane open). Every field has a fallback — the widget never renders a guessed value.

| Widget field | 1st source | Fallbacks (in order) | Empty render |
|---|---|---|---|
| **Bot(s)** | room: `R8.room.members[].profile/display_name` · bot-chat: matching R3 row `display_name‖name` (match on `canonical_session.id` → `resolved_id` chain) · topic/subagent: R5 `profile_name` → that profile's R3 row | `R4.git_branch`-less path: R5 `profile_name` raw · rooms: `groups.list` members | `—` |
| **Session-ID** | R2 `id` / R1 `id` / R4 `id` | row `session_key` · subagent `subagent_id` (chip) | `CopyButton` when present; `—` + no copy |
| **Start** | R1/R2/R4 `started_at` | R3 triad rows `started_at` | `—` |
| **Letzte Aktivität** | R2 `last_active` | R4 `last_active_at` · R4 `last_active` · `started_at` | `—` |
| **Kanban-Link w/ aktive Karten** | §2 R9 chain → `projects.for_cwd` `project.board_slug` | `R5.project.slug` → `projects.list` lookup → its `board_slug` | `—` (no link, no guess); **aktive Kartenzahl DEFERRED** (D-07): ships `—` with tooltip "card counts via optional backend"; link target `host.navigate('/kanban')` |
| **Project-Board-Link** | same `ProjectInfo` → `host.navigate('/project-boards/' + project.slug)` | render path text `~/.hermes/projects/<slug>/` when route absent | `—` |
| **Faden-Health** | `message_count` (R2/R1/R4) + `continuation_kind==='compression'` badge (R4) + `usage` (R5) tokens when present | `tool_call_count` (R4) | `—` |
| **Room extras** (rooms only) | `driver_status.counts`, `member_activity` chips, `context.routing` | `groups.list` member heads | `—` |

Rules (FROZEN):

1. `session.info` is fetched once per selection (R5), never in a loop.
2. Room rows resolve project only if `Room` carries no cwd — rooms have no session cwd: rooms
   always render the `—` link unless a future `Room` source grows one (documented D-06).
3. `$HOME` / unowned dirs ⇒ `projects.for_cwd` answers `project: null` ⇒ both links `—`.
4. Multiple projects own the same folder: `projects.for_cwd`'s own rule is authoritative
   (it picks the stored project whose folders own the cwd; no plugin-side invention).
5. All times render via SDK formatters (`relativeTime` / `fmtDateTime`).

---

## 5. Phase-2 action contracts (§4 — contracts only, FROZEN)

Every contract is **gated by Phase 1 review**; nothing below is implemented in Phase 1.
Phase 1 may render the buttons disabled with a reason tooltip (no handlers wired).

### A1 — Sessionwahl (select & focus a session)

- **UI:** row activation (single click) sets `$selectedSessionId`; "open" affordance (double
  click / `⏎`) executes.
- **Contract:** `host.openSession(storedSessionId, { profile })` — profile = the row's owning
  profile label (R3) when it is a bot chat/room row; omitted for same-profile topic rows.
  `openSession` dials the named profile *without switching chrome-home* (SDK
  `plugin-open-session-plan.ts`: `dialWithoutSwitching`, `keepAllProfilesScope` default true).
- **Guard:** clicking a row for another gateway's connection ⇒ the request routes over that
  connection's profile route (hermes-bots `requestForBot` pattern, `canonical-chat.ts:387-389`);
  Phase 2 must reuse that routing helper's semantics (dial profile by connection), else disable
  the row with reason "cross-connection open not supported yet" (D-09 dependency).

### A2 — Neue Session je Bot (lane rotation, the `/new` mechanic)

- **Semantics (PROJECT.md):** a new generation of the bot's canonical chat; the old generation
  remains reachable as a side/hidden item — nothing is deleted in the rotation step.
- **Mechanic ground truth (verified):** lane rotation is the canonical-chat mint flow — title
  collision refusal ("already in use by session …", `canonical-chat.ts:421`), the
  `release_superseded_bot_chat` behavior, and `parent_session_id` lineage (PROJECT.md;
  `session-branch-tree.ts:23`). Phase 2 **must reuse hermes-bots' canonical-chat create path**
  (module boundary: the plugin calls `session.create { title, hidden: true, parent_session_id,
  idempotency_key }` per `contracts/sessions.py:104-160` only after the fail-closed title probe
  `session.list { title, include_hidden: true }` — a probe failure never mints, never forks).
- **Safety rails (FROZEN):**
  1. `R2` status of the bot's current canonical chat ∈ {`working`, `streaming`, `waiting`} ⇒
     action disabled with reason "chat is mid-turn / waiting on you — rotation would kill a
     turn" (site rule: kein Turn-Kill).
  2. Confirmation dialog naming the CURRENT generation id + the new title.
  3. On success: invalidate R1/R3, open the new chat via `host.openSession`, keep the old
     generation rendered in the Bot-Chats group (marked "superseded", never archived by this
     action).
- **Deferred:** idle/daily auto-rotation parity with `/new` inside the chat composer is NOT a
  plugin action (out of scope; Phase 2 does manual rotation only).

### A3 — Archivierung von Sessions

- **RPC (ground truth):** `session.archive { session_id | session_key, archived: true,
  profile? }` → `{ archived, session_key }` (`contracts/sessions.py:331-355`; soft-hide,
  messages kept, lineage-wide). Un-archive via `archived: false`.
- **Special rule — kanonischer Bot-Chat:** the current canonical lane is **never archived
  directly.** If the selected row is a bot chat whose id matches its profile's
  `R3.canonical_session.id` (resolved through `_lineage_root_id`/`resolved_id` chains), the
  archive affordance is replaced by the **rotation suggestion** (A2) with reason
  "canonical lane: rotate instead of archiving". Archiving IS offered for superseded/old
  generations and side sessions of a lane.
- **Guards:** row `R2.status ∈ {working, streaming, waiting}` ⇒ disabled "mid-turn / waiting".
  Row already `archived` (R4) ⇒ affordance becomes "Unarchive". Cold stored rows are legal
  targets (gateway authorizes archive on read-gated history, `session_mutations.py:53-70`).
- **Non-goal:** `session.delete` / prune stay out of scope (Phase 2 does not render them; the
  PROJECT.md "Prune" line is deferred — see Open Questions).

### A4 — Rooms: Bots einladen / entfernen (capability-gated)

- **Ground truth (verified — supersedes the spec's `groups.members.update`):** no member
  mutation RPC exists today. The method inventory (`tui_gateway/contracts/groups_bot_relay.py`,
  `methods_groups.py:22-25`) contains `groups.create { room_id, name, members }` as the only
  seating point; `groups.peer.invite/revoke` mint *RoomLink grants* for cross-gateway replicas
  (`groups_bot_relay.py:533-574`), and `groups.promote/demote` fence room authority — none of
  them changes a room's member roster. The system event kind `room.members_changed` exists in
  the schema (`gateway/hosted_rooms.py:69`) but no non-test code emits it.
- **Contract (Phase 2):** invite/remove affordances render per member row and are **disabled
  with the reason exactly** `"roster change not supported on this gateway build (roster is
  seated at room creation; disband + re-create required)"` when no member-update method is
  feature-detected. Feature-detect = `groups.capabilities` result (`groups_bot_relay.py:
  152-186`) method list: if a future gateway advertises a member-update method, Phase 2 wires
  it (method names + params re-verified against the gateway at implementation time — never
  synthesized from this doc's placeholder).
- **Capability gating per spec:** actions additionally require the room to have **no active /
  retryable work** — gate on `R8.driver_status`: `working || running || pending_actions
  nonempty || member_activity nonempty` ⇒ disabled with reason "room has active/retryable
  work". Methods the desktop must hold (`groups.capabilities`): `groups.create`,
  `groups.disband`, `groups.send` for the disband+recreate flow.
- **Disabled-state summary (spec's "deaktivierter Zustand mit Grund")** is FROZEN: every
  disabled room action shows reason + the specific blocking status row.

---

## 6. Deploy / verify plan (§5)

1. `cd ~/projects/bot-session-manager/ && git init` (identity repo-local per site convention).
2. Files land in-repo: `plugin.js`, `plugin.yaml`, `README.md` (+ docs). → see `stubs.md` in
   `.hermes/pipeline/t_22367d61/` for the exact scaffold spec.
3. Commit first, then deploy: `cp -r` repo → `~/.hermes/desktop-plugins/bot-session-manager/`.
   Verify both sides: `sha256sum plugin.js` equal on both paths (report it).
   `node --check plugin.js` must pass before deploy.
4. Activate: Desktop-App → **Ctrl+K → Reload desktop plugins** (allowed; NOT a restart of
   serve/gateway/app). Failure surfaces as toast naming the error (SDK behavior).
5. Optional backend (Kanban card counts, D-07): shipped but disabled; enabling is a human step
   (Config → Plugins toggle + `plugins.enabled` in the serving profile's `config.yaml`).
6. **Verify checklist (desktop UI, Ronny):**
   - [ ] Pane "Bot Sessions" appears (left) and is draggable like core panes.
   - [ ] 💬 Bot-Chats group lists the canonical chats although they are hidden elsewhere.
   - [ ] 📌 Rooms show member chips; room badge läuft/needs-you matches the room's real state.
   - [ ] 🗂 Topic-Sessions: subagent children nested; clicking a child opens its session.
   - [ ] Widget fields populated for: a bot chat, a topic session (project w/ board_slug), a
         session in `$HOME` (links render `—`, no guess).
   - [ ] Filter/sort work; sort default = last activity.
   - [ ] Error toasts scan (`host.logs` / desktop logs) empty after reload.
7. **Rollback:** delete `~/.hermes/desktop-plugins/bot-session-manager/` + Reload. Nothing else
   is touched by Phase 1.

---

## 7. Decisions

| # | Decision |
|---|---|
| D-01 | Widget = top block of the same left pane (spec "Widget oben"); no separate status pane. |
| D-02 | Badge source = `session.active_list` (hidden chats included by design) rather than scraping `session.list` liveness — the gateway guarantees the hidden population there. |
| D-03 | Bot-Chats group membership is derived from **profiles.list triad ∩ session feeds** (not from title matching) — a chat without a roster row stays in Topic-Sessions; a roster row without feeds renders with its stored R4 row. |
| D-04 | `session.list` legacy fallback = single retry without `include_hidden` + permanent hint; no full-scan compat mode (hermes-bots' 10k scan stays theirs). |
| D-05 | Worker group: `source` matching at implementation time reads the stored row's source values as seen in the feeds (cron passes; `kanban/tool/oneshot` never appear in either feed — `INTERNAL_LISTING_SOURCES = ("kanban", "tool", "oneshot")`, `persistence/conversation/sessions.py:131`); kanban/tool worker presence is a roster chip (R3 `worker_session`), not session rows. Persisted toggle. |
| D-06 | Rooms never resolve project links (no cwd semantics on `Room`); only session rows do. |
| D-07 | **Kanban card counts are DEFERRED, not abandoned:** no gateway RPC reads kanban (only `kanban.run`, `session_controls.py:267`; the REST door is plugin-namespaced to `/api/plugins/kanban` — unreachable from another plugin id). Phase 1 ships link-only; an optional read-only backend (`/api/plugins/bot-session-manager/boards/counts`, SQLite `mode=ro` over `~/.hermes/kanban/boards/<slug>/kanban.db`) ships disabled, enabled by Ronny (§6.5). |
| D-08 | Phase-2 rooms invite/remove is contract-only with disabled-reason UI — the live gateway has no member-update RPC (verified 2026-12-06; see A4 ground truth). This supersedes the spec's `groups.members.update` naming; the review may challenge it. |
| D-09 | Phase 1 roster scope = active gateway; cross-gateway union (hermes-bots `botRosterKey`/connection bridging) is Phase-2+ because it doubles the connection-state surface for zero Phase-1 read value. |
| D-10 | `host.openSession` profile handling follows the SDK plan semantics (dial-without-chrome-switch); no `refreshInPlace` usage in Phase 1. |

---

## 8. Open questions (non-blocking for review)

1. **Card counts** (D-07): is the disabled optional backend acceptable for Phase 1, or should
   card counts land only in a later increment? (Affects T-003's verify wording only.)
2. **Kanban deep-link:** `/kanban` route ignores a `?board=` param today (bundled kanban keeps
   per-connection board state internally); Phase 1 opens the board rail without board
   preselection. Accept, or design a query param upstream (core change — out of scope here)?
3. **A2 automation:** should rotation auto-run on idle/daily parity ever come to the plugin, or
   stay a chat-side `/new` mechanic permanently? (Phase 2 manual-only regardless.)
4. **Prune** (PROJECT.md mentions it in the same action list): dropped from Phase-2 contracts
   (A3 rationale). Confirm it is Phase-3 material.
