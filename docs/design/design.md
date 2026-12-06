# Design — `bot-session-manager` Desktop Plugin (Phase 1 + Phase-2 Contracts)

**Status:** FROZEN v1.1 — 2026-12-06. Third-man review (`t_69c7c5e3`, verdict
`freigabe_nach_fixes`) adjudicated (`t_a6ca7670`): every P1 fix applied, every P2 item folded,
one item split (part refuted with evidence) — full log in §9. Doc lives untracked in
`docs/design/` until the implementation commits it ("commit with implementation").

**Spec sources (binding):** `PROJECT.md` (Ronny-Spec, gaps, actions, site rules) ·
`CONTEXT.md` (live-verified data basis) · live source reads cited below as `path:line`
(all verified 2026-12-06 against `~/.hermes/hermes-agent/`; load-bearing review claims
re-verified during adjudication). `hermes-bots` is bundled in-tree at
`apps/desktop/src/plugins/hermes-bots/` under `~/.hermes/hermes-agent/` — NOT under
`~/.hermes/desktop-plugins/` (adjudication P2-12; CONTEXT.md corrected in place). Review doc:
`docs/design/design-review.md`.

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
  rows, not empty groups, when an RPC fails — including transport-gated empty answers (§2 R4, P1-2).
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
| Persistence | `ctx.storage` keys: `filter.*`, `sort`, `showHidden`, `selectedSessionId`, `show_workers_group` (namespaced by plugin — plugin.yaml/config_schema is NOT part of Phase 1, adjudication P1-5) |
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
never retry silently more than once, never mask a permission error as absence. Detection is
cached per (gateway, verb) for the pane session; a re-check rides the first error after any
gateway change (adjudication P2-11).

### R1 — Live session feed (includes hidden Bot-Chats)

```js
host.request('session.list', { include_hidden: true, limit: 200 })
```

- Served by `session_controls.py:622-680`; `include_hidden` is a legal param there
  (`session_controls.py:626-633`); hidden/archived rows are kept when the param is truthy
  (`session_controls.py:671`). This is the only door Bot-Chats are visible through
  (CONTEXT.md: they are born hidden; CLI `--all` does not show them).
- **Closed-session qualifier (adjudication P1-1/P1-6):** a closed live session is skipped from
  this feed regardless of `include_hidden` (`entry.closed`, `session_controls.py:670`; the same
  skip sits in `session_active_list.py:40`). Closed/cold Bot-Chats therefore come only from the
  R4 stored leg and the R3 roster triad — never a silent blank (§3).
- Row shape **as served on this door** (`session_controls.py:673-676`): live-leg rows are
  `{ session_id, id, title, source?, started_at, message_count, model, running }` (+ the picker
  fields of §R4 when `picker: true`). `model`/`running` exist on these authority rows although
  the sidecar contract (`contracts/sessions.py:227-241`, `SessionListRow`) lacks them —
  nobody derives a "streaming" state from the contract enum alone (adjudicated P1-6). The
  contract's `resolved_id` appears on title-lookup rows only (the §R4 stored leg answers it on
  every row: the compression-tip segment id, `session_listing.py:67-70`).
- Legacy gateways without the param refuse with `invalid_params` → Fallback: retry without the
  param, label the Bot-Chats group "hidden chats not listed on this gateway (update needed)".
- Feature detect (like hermes-bots' full-scan path) — no `session.list` full-scan retries in
  Phase 1 beyond this single fallback; the detection result is cached per (gateway, verb) per
  pane session (P2-11).

### R2 — Liveness / badge feed (hidden chats included)

```js
host.request('session.active_list', { current_session_id: host.state.activeSessionId?.get() })
```

- Served by `gateway/session_active_list.py:27-90`; **includes the hidden-chat population on
  purpose** ("The same population as the live `session.list` feed, hidden chats included",
  `session_active_list.py:38-41`) — this is the badge source.
- Row shape as served (`session_active_list.py:42-47`): `{ current, id, session_key, last_active,
  message_count, model, source, started_at, status, title }`. The implementation hard-codes
  `preview: ''` (`session_active_list.py:46`) — the widget must NOT wire a dead column
  (adjudicated P1-6).
- `status`: the served enum is the SUBSET `idle | starting | waiting | working`
  (`session_active_list.py:15-24`, `_status`) — the contract type `LiveSessionStatus`
  (`sessions.py:64-71`) is wider; badge derivation branches on the served subset ONLY.
  `'waiting'` ⇒ **needs-you** badge (a held question: shared control approval or viewer
  clarify/sudo/secret/vault request, `session_active_list.py:17-22`); `working | starting` ⇒
  **läuft** badge. `idle` ⇒ no badge. (adjudicated P1-6)
- `last_active` = `ended_at`-or-`started_at` of the last turn (`session_active_list.py:44`) —
  see §4 "Letzte Aktivität".
- The desktop app's own sidebar already consumes this verb (docstring at
  `session_active_list.py:1-8`) — same feed, same semantics.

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
  `R2` row with status `working` (or `starting` — served subset, no `streaming` value exists,
  P1-6). Older gateways omit `worker_session` ⇒ badge stays false (documented
  degradation, `row-helpers.ts:88-91`).
- **Id keying (adjudicated P1-4):** the canonical chat's effective id is
  `canonical_session.resolved_id ?? canonical_session.id` (tip first —
  `row-helpers.ts:78-80`, `botCanonicalSessionId`). All id comparisons in this plugin
  (Bot-Chats group membership, unread keys, §4 Bot(s) match, A2 old-generation open path) use
  this precedence.
- Cross-gateway union (multiple `ConnectionId`s à la hermes-bots) is **DEFERRED** (D-09):
  Phase 1 scopes the roster to the active gateway; the widget prints each bot with its
  profile label so mixed profiles stay attributable.
- **Roster scope check (adjudicated P2-4):** triads are host-scoped
  (`session_group_controls.py:381`) — the Bot-Chats group must show ALL local bots; when the
  pane's connection is NOT host-scoped, render the hint "roster limited to the socket's home
  profile" instead of silently shrinking the group (verify item §6.6).

### R4 — Enrichment legs: picker rows (R4) + project-scoped stored rows (R4′) (adjudication P1-1)

```js
// R4: once per pane open + on sessions.changed invalidation; NOT per row
host.request('session.list', { scope: 'stored', include_hidden: true, picker: true, limit: 200 })
// R4′: only for rows that resolve to a known project (R5.project / §R9 chain)
host.request('projects.project_sessions', { project_id }) // → { project: ProjectTreeNode|null }
host.request('projects.tree', { preview_limit: 25 })      // bulk preview, once per pane open
```

- **R4 (picker leg)** — stored legs serve legacy local + messaging lineage rows
  (`session_controls.py:636-639` → `session_listing.stored_picker_sessions`). Rows arrive in
  the compact picker shape (`_picker_row`, `session_listing.py:67-70`): `{ id, session_id,
  resolved_id, title, source, started_at, message_count, model, running }`; `picker: true`
  adds exactly the picker fields read from the columns (`session_picker_fields.py:24-43`):
  `preview, cwd, workspace, git_branch, last_active_at, pinned, last_reply`.
- **NOT in this shape (adjudicated P1-1):** `archived`, `hidden`, `continuation_kind`,
  `parent_session_id`, `tool_call_count`, `handoff_*`, `_lineage_root_id/_lineage_ids`,
  `git_repo_root` — these are `StoredSessionRow` columns (`contracts/common.py:113-145`)
  and are projected ONLY by R4′. `git_repo_root` in particular is consumed into the
  `workspace` key by `fill_picker_fields` and never exported on a picker row.
- **Transport gate — fail-loud (adjudicated P1-2):** the stored leg answers
  `{ sessions: [], scope: 'stored' }` for every non-`_native_reader` transport
  (`session_listing.py:113-119`). An empty stored-leg answer is NEVER rendered as
  "no stored sessions": it shows the degraded one-liner an RPC error would
  ("stored enrichment unavailable — archived/compressed rows not listed"), just without a
  Retry suggestion (nothing is retried — the gate is transport-scoped, not data). T-004's
  verification must distinguish a transport gate from a truly empty history.
- **R4′ (project-scoped enrichment)** — `projects.project_sessions { project_id }` /
  `projects.tree { preview_limit }` return `ProjectTreeSession extends StoredSessionRow`
  (`projects_pets.py:236-240`; params/contracts `:285-310`): the full stored-row facts
  (`archived`, `continuation_kind`, `parent_session_id`, `tool_call_count`,
  `cwd/git_branch/git_repo_root`, `handoff_*`, `_lineage_root_id/_lineage_ids`,
  tokens/costs, `profile`). **Scope contract:** fetched only for sessions that resolve to a
  project (R5.project / §R9 chain). Bot-Chats and `$HOME` sessions are explicitly NOT
  covered — for them the compressed/archived flags render `—` with no guess (§4). Cached
  per project while the pane holds it; invalidated with `sessions.changed` like R1/R4.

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
  the R4 picker row for `cwd` (and to R4′ for `git_repo_root`, P1-1).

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
- **Scope note (adjudicated P2-3):** R6 covers LIVE children only; the roster delivers
  per-session counts (counting live child processes incl. background work, not just subagents).
  Child chips render only for live parents; the `children: n` chip is labeled by what it
  counts (§3).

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
    room **needs-you** = any `pending_actions` kind `approval` (or `prepare:<room_id>` Retry);
    `blocked` ⇒ its own error chip (D-11 — a blocked room is never rendered badgeless,
    adjudicated P2-1).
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
- Resolution precedence for one session (adjudication P1-1 — `git_repo_root` is a
  `StoredSessionRow`/R4′ column, not a picker field): `session.info.project` (R5) →
  `R5.cwd` → `R4′ git_repo_root‖cwd` (project-owned rows) → `R4.cwd` (picker leg) →
  `projects.for_cwd({ cwd: that })`.
  `for_cwd` answers `project: null` for anything unowned (incl. `$HOME`) and for ARCHIVED
  projects (`project_for_path(include_archived=False)` — P2-2) ⇒ **no link** (§4 rule 6).
- `projects.list` is cached per connection (10 min) to enrich `board_slug`/labels.

### Event subscriptions

- `host.onEvent('sessions.changed', …)` — gateway event `sessions.changed` (contracts
  `events.py:890`: "state.db moved; refetch the session list") ⇒ invalidate R1/R4/R4′/R6
  (`subagent.roster`) queries.
- Room/roster freshness: React Query `refetchInterval` at 5 s (R2/R3), rooms at 10 s (R8;
  `groups.changed` push, when `change_events` is true, merely accelerates invalidation).

### Read-only `state.db` alternative (CONTEXT.md §3 requirement)

Not needed for Phase 1: every field the widget/sidebar renders is covered by R1–R10.
It exists as a `DEFERRED` contract inside the Phase-2 optional backend (D-07): read-only
SQLite (URI `file:...?mode=ro`, `immutable=0`, no writer handle touched) over
`<profile>/state.db sessions` — columns per `persistence/conversation/sessions.py:154` —
would serve stored `cwd/git_repo_root/parent_session_id` facts for gateways whose
`session.list` lacks `picker` enrichment AND outside any project (where R4′ is the door).
Phase 2+ only; never a second write path.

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
 * @property {boolean} archived             // R4′ only (project-scoped); otherwise unknown ⇒ false
 * @property {boolean} compressed           // R4′ only: continuation_kind === 'compression'
 * @property {Array<ChildRow>} children     // subagents only, below
 */
/** @typedef {{ subagentId: string, childSessionId: string|null, goal: string, status: string }} ChildRow */
/** @typedef {{ roomId: string, name: string, members: MemberChip[], badge: 'working'|'waiting'|'blocked'|null }} RoomRow */
```

Groups (top→bottom), each **per CONTEXT.md via `include_hidden`-feeds**:

| Group | Rows | Feed |
|---|---|---|
| 📌 **Rooms** | `RoomRow` per `groups.list` entry (disbanded excluded by default) | R7 + R8 |
| 💬 **Bot-Chats** ("kanonische Bot-Chats") | one row per profile from R3 whose `canonical_session` resolves in R1/R2 (effective id = `resolved_id ?? id` tip-first, P1-4; closed chats: the R3 triad row itself, stored enrichment via R4′ only when project-owned — P1-1); the widget's Bot(s) = that profile | R1 ∪ R2 ∪ R3 |
| 🗂 **Topic-Sessions** | R1 rows minus the hidden population (matched against R2/R3 ids) minus worker rows (→ workers group, D-05), minus archived; archived sub-group (collapsed) from R4′ `archived` rows — project-scoped only; storage-unavailable ⇒ the degraded hint (P1-2), not a blank | R1 + R2 + R4 + R4′ |
| ⚙️ **Workers** (cron u.ä.) — *collapsed by default* (PROJECT.md: "optionaler Gruppenfilter mit ausblendbarem Default") | R4 stored rows whose `source` names a worker class (`cron` etc.). Gateway ground truth: the internal sources `"kanban", "tool", "oneshot"` (+ `api_server`) are **excluded from BOTH feeds** (`persistence/conversation/sessions.py:131`, `gateway/session_listing.py:59-64`, `session_controls.py:662-670`) — kanban/tool worker *presence* therefore arrives only via R3's `worker_session` row (rendered as a status chip on its bot's row, no separate session rows) and subagent rows only via R6. Worker-session deep links stay Phase-2+ (needs a gateway listing path that does not exist today). | R4 (cron rows) + R3 (worker chip) |

- **Subagent children** render nested under their parent topic row from the R6/
  `subagent.roster` counts; a chevron expands the child list; a child click calls
  `host.openSession(child_session_id, { profile })`. Children render only for LIVE parents
  (R6 covers live children; the roster's per-session count includes background processes —
  the `children: n` chip is labeled by what it counts, P2-3). Children of compressed parents
  attach to the row its `_lineage_root_id` names (R4′, project-scoped — P1-1).
- Hidden Bot-Chats are **their own permanent group** (NOT mixed into Topic-Sessions) —
  that is the plugin's core lift per CONTEXT.md ("hidden from the global Sessions tab so they
  live in the Bots pane" → made visible here).
- **Filters** (toolbar): Bot (`profile` multiselect from R3 + room members' profile set) ·
  Quelle (`source` values seen in the feeds) · Projekt (from the widget's resolved project —
  filtering rows whose R4 `cwd`/R4′ `git_repo_root‖cwd` resolve to the same project; rows without a
  location stay unfiltered). Persistence via `ctx.storage` keys from §1.
- **Default sort:** `lastActive` DESC (R2 `last_active`, fallback R4 `last_active_at`, fallback
  `started_at`) — PROJECT.md's default. Pinned rows (R4 `pinned`) sort first inside their group.
- **Badges** (`Badge` component): `läuft` from R2 status (`working | starting`, served subset —
  P1-6)/R3 worker/R8 driver; `needs-you` from R2 `waiting`/R8 `pending_actions`; `blocked`
  room state ⇒ its own error chip (D-11, P2-1); `unseen` count (R3 canonical unread, when
  present). Topic-row mid-turn chips may additionally use the SDK's `busyBySession` map as a
  zero-RPC alternative (P2-7) — R2 stays the badge authority for hidden chats.
- Empty/failed feeds render `EmptyState`/`ErrorState` with a Retry — never an ambiguous blank
  (fail-loud rule, §0); the R4 transport-gated empty answer gets the degraded hint WITHOUT a
  retry (P1-2).

---

## 4. Metadaten-Widget (§2, exact mapping per field)

Rendered for the selected/active row (`$selectedSessionId` primarily from the SDK's
`focusedStoredSessionId`/`focusedSessionProfile` atoms; fallback R2's `current: true` row at
pane open — adjudicated P2-6). Every field has a fallback — the widget never renders a guessed
value.

| Widget field | 1st source | Fallbacks (in order) | Empty render |
|---|---|---|---|
| **Bot(s)** | room: `R8.room.members[].profile/display_name` · bot-chat: matching R3 row `display_name‖name` (match tip-first: `canonical_session.resolved_id ?? canonical_session.id`, `row-helpers.ts:78-80` — adjudicated P1-4) · topic/subagent: R5 `profile_name` → that profile's R3 row | `R4.git_branch`-less path: R5 `profile_name` raw · rooms: `groups.list` members | `—` |
| **Session-ID** | R2 `id` / R1 `id` / R4 `id` | row `session_key` · subagent `subagent_id` (chip) | `CopyButton` when present; `—` + no copy |
| **Start** | R1/R2/R4 `started_at` | R3 triad rows `started_at` | `—` |
| **Letzte Aktivität** | R2 `last_active` (= last turn's `ended_at`‖`started_at`, `session_active_list.py:44`) | R4 `last_active_at` · R4 `last_active` · `started_at` | `—` |
| **Kanban-Link w/ aktive Karten** | §2 R9 chain → `projects.for_cwd` `project.board_slug` | `R5.project.slug` → `projects.list` lookup → its `board_slug` | **aktive Kartenzahl DEFERRED** (D-07 — Phase-2 backend item, adjudicated P1-5: no shipped-but-disabled surface): renders `—` with tooltip "card counts via optional backend"; the link text IS the resolved `board_slug`/project label (P2-8) and `host.navigate('/kanban')` fires ONLY when a `board_slug` exists; `board_slug` null ⇒ link `—` (never a blind `/kanban`) |
| **Project-Board-Link** | same `ProjectInfo` → `host.navigate('/project-boards/' + project.slug)` | render path text `~/.hermes/projects/<slug>/` when route absent | `—` |
| **Faden-Health** | `message_count` (R2/R1/R4) + `continuation_kind==='compression'` badge (R4′, project-scoped only — `—` elsewhere, P1-1) + `usage` (R5) tokens when present | `tool_call_count` (R4′) | `—` |
| **Room extras** (rooms only) | `driver_status.counts`, `member_activity` chips, `context.routing` | `groups.list` member heads | `—` |

Rules (FROZEN):

1. `session.info` is fetched once per selection (R5), never in a loop.
2. Room rows resolve project only if `Room` carries no cwd — rooms have no session cwd: rooms
   always render the `—` link unless a future `Room` source grows one (documented D-06).
3. `$HOME` / unowned dirs ⇒ `projects.for_cwd` answers `project: null` ⇒ both links `—`.
4. Multiple projects own the same folder: `projects.for_cwd`'s own rule is authoritative
   (it picks the stored project whose folders own the cwd; no plugin-side invention).
5. All times render via SDK formatters (`relativeTime` / `fmtDateTime`).
6. `for_cwd` answers `null` also for ARCHIVED projects (`project_for_path(include_archived=False)`):
   render `—` with tooltip `project archived` when the label is known via R5/R10 —
   distinguishing "no project" from "project archived" (adjudicated P2-2). The `projects.list`
   cache (10 min) already contains archived projects for the label path.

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
- **Spawn side effect (adjudicated P2-6):** OPENING a bot row may foreground-spawn that bot's
  backend (first RPC cold-spawns, `canonical-chat.ts:371-375`); *selection* never does.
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
  Probe + create carry the `profile` param and route host-scoped through the bot's authority
  (hermes-bots `requestForBot` semantics, foreground spawn priority, one retry through the
  warm-up window — the probe never runs over the viewer's own connection; adjudicated P2-5).
  Honest TOCTOU note: guard state is snapshot-checked at click; between check and create the
  chat can open a turn — the mint flow is nonetheless turn-safe (it does not touch the running
  conversation), so no extra fence is added. The old generation is opened by its stored id
  under the tip-first precedence (`resolved_id ?? id`, P1-4).
- **Safety rails (FROZEN):**
  1. `R2` status of the bot's current canonical chat ∈ {`working`, `waiting`, `starting`} ⇒
     action disabled with reason "chat is mid-turn / waiting on you — rotation would kill a
     turn" (site rule: kein Turn-Kill; served subset — no `streaming` value exists in the
     feed, P1-6).
  2. Confirmation dialog naming the CURRENT generation id + the new title.
  3. On success: invalidate R1/R3, open the new chat via `host.openSession`, keep the old
     generation rendered in the Bot-Chats group (marked "superseded", never archived by this
     action).
- **Deferred:** idle/daily auto-rotation parity with `/new` inside the chat composer is NOT a
  plugin action (out of scope; §8.3 resolves: manual permanently).

### A3 — Archivierung von Sessions

- **RPC (ground truth):** `session.archive { session_id | session_key, archived: true,
  profile? }` → `{ archived, session_key }` (`contracts/sessions.py`; soft-hide, messages
  kept, lineage-wide). Un-archive via `archived: false`.
- **Blast radius (adjudicated P1-3):** the underlying `set_archived` write is lineage-wide AND
  retires the canonical Bot-Chat identity in the same write: every lineage row titled
  `CANONICAL_BOT_CHAT_TITLE` loses its title and title source, and when it does, the whole
  lineage is un-hidden and a recoverable `end_reason` cleared — in ONE write
  (`persistence/conversation/sessions.py:1022-1024`). Consequences, verbatim rules:
  1. **Bot-Chat lanes:** the archive affordance is **disabled with reason on EVERY row of a
     bot-chat lane** until lineage composition for generations is re-verified at
     implementation — reason text: "canonical lane: rotate instead — archive is lineage-wide
     and would retire the lane's canonical title and un-hide the lineage". The rotation
     suggestion (A2) replaces it. The Phase-2 gate review may re-enable lane-member archiving
     ONLY with verified lineage composition (branch chains via `parent_session_id` vs
     compression chains via `store.lineage` are different stores — `session-branch-tree` vs
     the listing's `_lineage_root_id`).
  2. **Topic sessions:** archiving stays available; its un-hide side effect (a lineage that
     contains a canonically-titled row un-hides completely in the same write) is documented
     in the confirmation dialog.
- **Guards:** row `R2.status ∈ {working, starting, waiting}` ⇒ disabled "mid-turn / waiting".
  Row already `archived` (R4′ only — project-scoped flag, P1-1) ⇒ affordance becomes
  "Unarchive"; un-archive (`archived: false`) stays available for all rows. Cold stored rows
  are legal targets (gateway authorizes archive on read-gated history,
  `session_mutations.py:53-70`).
- **Non-goal:** `session.delete` / prune stay out of scope (Phase 2 does not render them; the
  PROJECT.md "Prune" line is Phase 3 — adjudicated §8.4).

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
2. Files land in-repo: `plugin.js`, `README.md` (+ docs). **NO `plugin.yaml` in Phase 1**
   (adjudication P1-5: the standalone desktop door loads only `plugin.js`; agent-plugin
   packaging — plugin.yaml + Python backend — is a Phase-2 decision per the two-door contract,
   `references/desktop-plugins.md:10-24`). → see `stubs.md` in `.hermes/pipeline/t_22367d61/`
   for the exact scaffold spec (aligned with this adjudication).
3. Commit first, then deploy: `cp -r` repo → `~/.hermes/desktop-plugins/bot-session-manager/`.
   Verify both sides: `sha256sum plugin.js` equal on both paths (report it).
   `node --check plugin.js` must pass before deploy.
4. Activate: Desktop-App → **Ctrl+K → Reload desktop plugins** (allowed; NOT a restart of
   serve/gateway/app). Failure surfaces as toast naming the error (SDK behavior).
5. **Phase 1 ships NO backend** (adjudication P1-5 — keeps "no restarts" structurally
   unbreakable: nothing in the deployed surface can ask a backend to load code). The Kanban
   card-counts backend (D-07) is a Phase-2 agent-plugin package item.
6. **Verify checklist (desktop UI, Ronny):**
   - [ ] Pane "Bot Sessions" appears (left) and is draggable like core panes.
   - [ ] 💬 Bot-Chats group lists the canonical chats although they are hidden elsewhere;
         roster triads present for EVERY local bot (host-scoped check — P2-4).
   - [ ] 📌 Rooms show member chips; room badge läuft/needs-you matches the room's real state;
         a blocked room shows its error chip, never badgeless (D-11).
   - [ ] 🗂 Topic-Sessions: subagent children nested (live parents only); clicking a child
         opens its session.
   - [ ] After a compression rotation of a bot chat, the Bot-Chats group still lists it
         (tip-first id resolution — P1-4/P2-9).
   - [ ] Archived/compressed states carry their source-or-hidden provenance (R4′ scoping);
         storage-unavailable enrichment renders the degraded hint (P1-2/P2-9).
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
| D-03 | Bot-Chats group membership is derived from **profiles.list triad ∩ session feeds** (not from title matching) — a chat without a roster row stays in Topic-Sessions; a roster row without feeds renders with its stored R4 row. Ids keyed tip-first everywhere (`resolved_id ?? id`, P1-4). |
| D-04 | `session.list` legacy fallback = single retry without `include_hidden` + permanent hint; no full-scan compat mode (hermes-bots' 10k scan stays theirs). Detection cached per (gateway, verb) per pane session (P2-11). |
| D-05 | Worker group: `source` matching at implementation time reads the stored row's source values as seen in the feeds (cron passes; `kanban/tool/oneshot` never appear in either feed — `INTERNAL_LISTING_SOURCES = ("kanban", "tool", "oneshot")`, `persistence/conversation/sessions.py:131`); kanban/tool worker presence is a roster chip (R3 `worker_session`), not session rows. Persisted toggle. |
| D-06 | Rooms never resolve project links (no cwd semantics on `Room`); only session rows do. |
| D-07 | **Kanban card counts are DEFERRED, not abandoned:** no gateway RPC reads kanban (only `kanban.run`, `session_controls.py:267`; the REST door is plugin-namespaced to `/api/plugins/kanban` — unreachable from another plugin id). **Phase 1 ships link-only — NO shipped-but-disabled backend** (adjudication P1-5; §8.1): the counts backend is a Phase-2 agent-plugin package design item — optional read-only REST `/api/plugins/bot-session-manager/boards/counts`, SQLite `mode=ro` over `~/.hermes/kanban/boards/<slug>/kanban.db`. |
| D-08 | Phase-2 rooms invite/remove is contract-only with disabled-reason UI — the live gateway has no member-update RPC (verified 2026-12-06; see A4 ground truth). This supersedes the spec's `groups.members.update` naming; the review may challenge it. |
| D-09 | Phase 1 roster scope = active gateway; cross-gateway union (hermes-bots `botRosterKey`/connection bridging) is Phase-2+ because it doubles the connection-state surface for zero Phase-1 read value. |
| D-10 | `host.openSession` profile handling follows the SDK plan semantics (dial-without-chrome-switch); no `refreshInPlace` usage in Phase 1 — it exists for the Phase-2 background-wake open path (`canonical-chat.ts:437-438`, P2-10), recorded so the Phase-2 author doesn't rediscover it. |
| D-11 | A `blocked` room (stalled prepare, `last_error` set — `RoomDriverStatus.blocked`) renders its own error chip `blocked` — never badgeless (adjudicated P2-1, 2026-12-06). It does NOT fold into läuft/needs-you and does NOT gate A4. |

---

## 8. Open questions (RESOLVED by adjudication, 2026-12-06)

1. **Card counts** (D-07): resolved — NO backend in Phase 1 (review position accepted with
   P1-5; a shipped-but-unloadable half "looks done" and is the worst state). Returns as a
   Phase-2 agent-plugin package design item. (Affects T-003's verify wording only.)
2. **Kanban deep-link `/kanban?board=`:** resolved — accepted for Phase 1 (a query-param design
   is a core change, out of scope; measure first); mitigated by P2-8 — the link NAMES the
   resolved board, and the Project-Board link is the precise deep-link for the file board.
3. **A2 automation:** resolved — plugin rotation stays MANUAL permanently (review position
   accepted: lane transitions are identity-bearing — the title-retirement write behind P1-3 —
   and remain user-gesture-driven on both surfaces).
4. **Prune:** resolved — Phase 3 (review position accepted; P1-3 strengthens it: the delete
   path has strict history-leaf fencing and lineage-wide semantics and deserves its own
   verified contract, not a Phase-2 rider on A3).

---

## 9. Adjudication log (t_a6ca7670, 2026-12-06)

Review: `docs/design/design-review.md` (t_69c7c5e3, verdict `freigabe_nach_fixes`). Every
review item is answered here; fixes are folded into this v1.1 (FROZEN). The load-bearing
claims were re-verified against `~/.hermes/hermes-agent/` during adjudication — nothing was
accepted on the review's word alone. **Verdict:** review accepted in full except one refuted
sub-item; no review item silently dropped.

| # | Verdict | 1-line rationale |
|---|---|---|
| P1-1 | **ACCEPTED** | Verified: picker rows are compact (`_picker_row`, `session_listing.py:67-70`; `fill_picker_fields`, `session_picker_fields.py:24-43` — `git_repo_root` consumed into `workspace` only); `StoredSessionRow` facts incl. `git_repo_root`/`archived`/`continuation_kind` live in `contracts/common.py:113-145` and surface only via `projects.tree`/`projects.project_sessions` (`ProjectTreeSession extends StoredSessionRow`, `projects_pets.py:236-310`) → R4 row shape corrected, R4′ added (project-scoped), R9 precedence re-ranked. |
| P1-2 | **ACCEPTED** | Verified: `stored_picker_sessions` answers `{'sessions': [], 'scope': 'stored'}` for non-`_native_reader` transports (`session_listing.py:113-119`) → stored-leg empty state now fail-loud degraded hint without Retry (§2 R4, §3). |
| P1-3 | **ACCEPTED** | Verified: `set_archived` docstring promises lineage-wide archive + `CANONICAL_BOT_CHAT_TITLE` retirement + whole-lineage un-hide in one write (`persistence/conversation/sessions.py:1022-1024`) → A3 re-contracted (Bot-Chat-lane rows archive-disabled pending verified lineage composition; topic-session un-hide side effect into the confirmation dialog; un-archive stays). |
| P1-4 | **ACCEPTED** | Verified: `botCanonicalSessionId` = `bot?.canonical_session?.resolved_id ?? …id ?? null` (`row-helpers.ts:78-80`) → tip-first precedence pinned in §4 Bot(s), D-03, R3, A2 old-generation path. |
| P1-5 | **ACCEPTED** | Verified: two-door contract (`references/desktop-plugins.md:10-24`) — the standalone desktop door loads only `plugin.js`; agent-half (plugin.yaml + backend) is the opt-in `~/.hermes/plugins/<id>/` package → Phase 1 ships `plugin.js` + `README.md` only; D-07 reworded; §6 + `stubs.md` aligned (plugin.yaml section removed). |
| P1-6 | **ACCEPTED** | Verified: `_status` emits only `idle|starting|waiting|working` (`session_active_list.py:15-24`), `preview` hard-coded `''` (`:46`), `last_active` = `ended_at`‖`started` (`:44`) → R2/R3 wording aligned to the served subset, dead column dropped; live-leg rows carry `model`/`running` (`session_controls.py:673-676`) noted against the sidecar contract. |
| P2-1 | **ACCEPTED** | Decision made: `blocked` room renders its own error chip (D-11) — a blocked room is never badgeless. |
| P2-2 | **ACCEPTED** | §4 rule 6 added (archived-project distinction via `include_archived=False`; label path via R5/R10). |
| P2-3 | **ACCEPTED** | §3/R6 scoped: child chips only for live parents; `children: n` chip labeled by what it counts (live child processes incl. background). |
| P2-4 | **ACCEPTED** | Roster host-scoped check added (R3 + §6.6 verify item: all local bots or a rendered hint). |
| P2-5 | **ACCEPTED** | A2 contract now names the `profile` routing + foreground spawn + one warm-up retry (probe never runs over the viewer's connection). |
| P2-6 | **ACCEPTED** | Selection defaults to SDK `focusedStoredSessionId`/`focusedSessionProfile` atoms; A1 documents the open-spawn vs selection asymmetry. |
| P2-7 | **ACCEPTED** | `busyBySession` zero-RPC alternative noted in §3 badges (R2 stays authoritative). |
| P2-8 | **ACCEPTED** | Kanban-Link renders resolved `board_slug` as text; `board_slug` null ⇒ `—`, never a blind `/kanban` navigation (§4). |
| P2-9 | **ACCEPTED** | §6.6 checklist gained the compression-rotation, roster-triads, and provenance/degraded-hint items. |
| P2-10 | **ACCEPTED** | `refreshInPlace` Phase-2 note folded into D-10. |
| P2-11 | **ACCEPTED** | Per-(gateway, verb) fallback-detection cache noted in §2 + D-04. |
| P2-12 | **SPLIT: accepted / refuted** | Paths: ACCEPTED — live-verified `~/.hermes/desktop-plugins/` contains only `iowap` + `project-board-plugin` (no hermes-bots); in-tree `apps/desktop/src/plugins/hermes-bots/` confirmed → CONTEXT.md corrected. File: REFUTED — `~/projects/bot-session-manager/.hermes/agent-runs/t_22367d61/architect/VERIFICATION.md` EXISTS (3,025 bytes, mtime 14:48); the handoff wrote the path without the `.hermes/` prefix, which the review mis-resolved. No doc change needed for the file half. |

§8: all four open questions resolved above. FROZEN as of this header; downstream cards
(T-002..T-004) implement against v1.1. `stubs.md` alignment (P1-5) and the TASKS.md/CONTEXT.md
record corrections are part of this adjudication run.
