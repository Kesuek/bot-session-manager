# Design Review — `bot-session-manager` (third-man counter-review, t_69c7c5e3)

**Doc under review:** `docs/design/design.md` v1.0 (446 lines, DRAFT, author t_22367d61)
**Review basis:** PROJECT.md (Ronny-Spec), CONTEXT.md (live-verified data basis), and the review's own
live-source reads against `~/.hermes/hermes-agent/` (see appendix). The author's file:line claims were
re-read, not trusted — every claim in this review that I could not confirm from source is labeled
*assumption*, and those do NOT drive the verdict.
**Date:** 2026-12-06 · **Reviewer:** third-man (devil's advocate — nothing silently passed)

---

## 0. Verdict

**freigabe_nach_fixes** — the architecture survives adversarial verification. The core data map
(R1–R3, R6–R10), the decisions D-01/D-02/D-03/D-05/D-07/D-08/D-09 and the A2 mechanic reproduce
against the live gateway. But **six P1 fixes are blocking** before the doc earns its FROZEN header,
because four of them make the implementer program against row shapes, archive semantics, and a
deploy surface that do not exist as written. None requires a redesign; all are contract-level
corrections that fit the existing §-structure.

| # | P1 | One-line summary |
|---|----|------------------|
| 1 | P1-1 | R4's claimed row shape is fiction on the desktop door — the fields it promises (`archived`, `continuation_kind`, `parent_session_id`, …) live in a **different RPC family the design didn't include** (`projects.tree`/`projects.project_sessions`). Fix by switching the enrichment source, not by deleting features. |
| 2 | P1-2 | R4 empty-acceptance ("no enrichment") violates the doc's own fail-loud rule; the empty state is also **transport-gated** (`_native_reader`), not a data absence. |
| 3 | P1-3 | A3's archive is **lineage-wide and retires the canonical Bot Chat title in the same write** — the "never archive the canonical directly" rule does not bound the blast radius. |
| 4 | P1-4 | Canonical id-resolution must be `resolved_id ?? id` (tip first), per hermes-bots `botCanonicalSessionId` — the doc writes the chain in an order that silently breaks the Bot-Chats group after compression. |
| 5 | P1-5 | Phase 1 deploys `plugin.yaml`, but the standalone desktop door loads only `plugin.js`; the agent-half door is `~/.hermes/plugins/<id>/`. Drop `plugin.yaml` (and "optional backend shipped disabled") from Phase 1 scope. |
| 6 | P1-6 | R2 contract text advertises a status enum (`streaming`, `resuming`) the served feed never emits, and R1's "only door" claim needs the **closed-session qualifier**. |

P2 items: §7 of this review.

---

## 1. What survived verification (credibility, not politeness)

These were re-read in source on 2026-12-06 and match the design:

- **R1** `session.list` authority handler `gateway/session_controls.py:622-680`; param allowlist
  rejects unknown keys with `invalid_params` (:626-633) — so the D-04 single-retry fallback for
  legacy gateways is real behavior modeling, hand-waving would have been cheaper and wrong.
  `include_hidden` truthy keeps hidden/archived rows (:671). Bot chats are hidden by a filter, not a
  separate store.
- **R2** `gateway/session_active_list.py`: hidden chats included **deliberately** (`:38-41`
  "The same population as the live `session.list` feed, hidden chats included"); `waiting`
  = open approval/clarify/sudo/secret/vault request (:19-22) → "needs-you" semantics correct.
- **R3** `profiles.list { include_sessions }` + optional `profile` exact (session_group_controls.py
  `_FIELDS:58`); triad `canonical_session / worker_session / last_session` verified (:399-406);
  roster read is cached at a 5 s cadence matching POLL_MS. `GROUP_METHODS` wiring sits inside the
  authority dispatch (`session_controls.py:396,406`) — groups + profiles are **reachable from the
  same door as R1/R2**, no second connection needed.
- **R6** `SubagentSnapshot` field list incl. `child_session_id` ("None until it has one") exact;
  `subagent.list` owner-scoped ("other sessions' children never leak").
- **R7/R8** `groups.list {limit, offset, include_disbanded}` / `groups.state {room_id,
  include_disbanded}` exact; `Room` fields match (incl. `disbanded_at`, `latest_seq`),
  `RoomDriverStatus` {running, working, blocked, counts, pending_actions, member_activity,
  last_error} matches the doc's läuft/needs-you mapping.
- **A4 ground truth**: verified independently — `GROUP_METHODS`/`_FIELDS` (session_group_controls.py:15-59)
  contain **no member roster mutation**; the only seating point is `groups.create {room_id, name,
  members}`. `groups.capabilities` exists with a `methods: list[str]` list (+ `seatable_profiles`,
  host-scoped) — the doc's feature-detect mechanism is the right one. `room.members_changed` exists
  as a system event kind (`gateway/hosted_rooms.py:69`) — the doc's event-claim is accurate.
- **A2 mechanic**: `session.create` accepts `title / hidden / parent_session_id /
  idempotency_key` (contracts/sessions.py:118-151); the fail-closed title probe and
  "already in use by session" title-holder live in-tree hermes-bots (`canonical-chat.ts:369-421`),
  and `INTERNAL_LISTING_SOURCES = ("kanban","tool","oneshot")` (`persistence/conversation/
  sessions.py:131`) backs D-05 (worker presence as roster chip, not rows). `CANONICAL_BOT_CHAT_TITLE
  = "Bot Chat"` (:137) — a hidden row holding it keeps the title.
- **R9/R10 / mapping**: `projects.for_cwd` → `hermes_cli/projects_db.project_for_path
  (:462-477)`: a folder owns a path when equal or ancestor, **longest folder wins** (nested projects
  → innermost), archived projects excluded by the handler. Subpath sessions resolve; `$HOME` and
  everything under `HERMES_HOME` are deliberately junk-repo-filtered (`methods_projects.py:133-153`).
  `ProjectInfo.board_slug` exists (`projects_pets.py:41`). This is the strongest part of the doc —
  the "no guessing from $HOME" rule is anchored in real code, not aspiration.
- **Deploy/Verify**: desktop plugins hot-load from `$HERMES_HOME/desktop-plugins/<id>/plugin.js`,
  hot-reload on save, ⌘K → Reload re-reads files replaced in place
  (`website/docs/user-guide/desktop.md:788-807`, `runtime-loader.ts` manual-rescan tests) —
  "activation without app restart" is realistic for the desktop half. Rollback (delete dir + reload)
  touches nothing else. `node --check` + two-sided sha256 is a fine, small verification loop.
- **Events**: `sessions.changed` (contracts/events.py:890) and `groups.changed` (:911) exist as
  declared.

So: the skeleton is right. The problems are in the seams — R4's field inventory, archive blast
radius, id precedence, and the deploy surface. Those are exactly the seams a counter-review is for.

---

## 2. Checkpoint 1 — `include_hidden`: Bot-Chats / Rooms / Subagents + fallback

**Coverage verdict: 3 of 4 populations correctly sourced; one population (closed Bot-Chats) has a
gap; Rooms were never an `include_hidden` question and the doc doesn't pretend otherwise — good.**

- **Bot-Chats (open/live)**: fully covered by R1 (`include_hidden` keeps hidden rows) + R2.
- **Bot-Chats (closed)**: **NOT covered by R1** — a live feed entry is skipped when
  `entry.closed` (`session_controls.py:670`), with `include_hidden` irrelevant to that branch. A
  closed canonical Bot Chat therefore depends entirely on R4's stored leg (transport-gated! see P1-2)
  or the title probe (an identity lookup, not a listing). P1-1/P1-2's fix must explicitly name this:
  *closed Bot-Chats render from the roster triad (`R3.canonical_session`) with stored-row
  enrichment from `projects.project_sessions` when they belong to a project — no silent blank.*
- **Rooms**: sourced from `groups.*`, which correctly never depended on `include_hidden`. ✓
- **Subagents**: sourced from R6 (live children) + `subagent.roster` counts; `include_hidden` is
  the wrong lens for them (children are excluded from session listings as sub-agent source rows),
  and the doc says so. ✓ (See P2-3 for the closed-parent caveat.)
- **Fallback realism**: verified at the param-validation layer — the authority rejects unknown
  params (`set(params) - {…}` → `invalid_params`), so an older gateway without `include_hidden`
  actually refuses the call and D-04's single retry + permanent hint triggers. One sharpening:
  the doc should state that the fallback retry is **detected once per (gateway, verb) and cached**,
  so a stale cache after a gateway upgrade doesn't pin the degraded state for a session — trivial,
  but worth one line (P2-11).

**No P1 from this checkpoint.** The qualitative question "does the desktop-RPC chain really cover
Bot-Chats + Rooms + Subagents?" is answered: yes, with the closed-chat qualification folded into P1-1/P1-2.

## 3. Checkpoint 2 — Session⇄Board mapping

**Verdict: mapping is verifiably good. The ambiguity classes named in the review request resolve
as follows:**

1. **Session in a subpath**: resolved — `project_for_path` owns equal-or-ancestor folders and the
   **longest folder wins**; sessions anywhere under a project folder resolve to the innermost
   project. Deterministic, matches the doc's "no plugin-side invention" stance.
2. **Multiple boards / projects per folder**: `projects.for_cwd`'s own longest-wins rule is
   authoritative (doc rule §4.4 accepted). For two projects claiming the *same* folder, Python's
   `max()` is order-stable but arbitrary — acceptable; the mitigation in P2-8 (render the resolved
   slug as link text) makes any unexpected resolution visible instead of silent.
3. **$HOME cases**: `_non_workspace_dirs()` excludes `/`, `$HOME`, the dir homes live in, `/home`,
   `/Users` (methods_projects.py:133-139) — for_cwd answers `project: null` → `—`, exactly as the
   doc claims. Also: repos under `HERMES_HOME` are never auto-surfaced as projects
   (`_is_repo_junk`), which keeps kanban workspaces (`~/.hermes/kanban/boards/…` workspaces) from
   generating fake links. This is a real false-positive protection I expected to attack and didn't
   find — the mapping earns its keep.
4. **False positives remaining** (documented, not blocking): (a) a session whose cwd moved
   mid-conversation carries the *first row's* `cwd`/`git_repo_root` in picker fields until a
   workspace move rewrites them (`session_picker_fields.py:3-9`); the doc's precedence (R5
   `session.info.project` first) usually papers over this, but P2-8 should make the provenance
   visible. (b) **archived projects**: `project_for_path(include_archived=False)` via the for_cwd
   handler answers `null` for an archived project's sessions → `—`, though a board arguably exists.
   One doc line (P2-2) — a "no link because project archived" distinction beats a silent `—`.
5. **`board_slug` is `str | None`**: a project with no linked board yields no kanban target. The
   §4 fallback then navigates to `/kanban` unconditionally — that's a link without a named board.
   Fold into P2-8: when `board_slug` is null, render the project-board link and leave the Kanban-Link
   `—` instead of navigating the rail blind.

## 4. Checkpoint 3 — Widget data availability

**Verdict: the widget's *widget fields* (Bot(s)/ID/times) survive; the doc's *enrichment source*
(R4) does not. This checkpoint produced P1-1, P1-2, P1-4.**

- **Faden-Health / compression state — "überhaupt abfragbar?"**: Answer after re-verification:
  **not via any RPC the design currently maps.** The authoritative server `session.list` (live **or**
  stored scope, with or without `picker: true`) returns summarized rows only; `continuation_kind`,
  `archived`, `parent_session_id`, `tool_call_count`, `handoff_*` are store-level columns that the
  desktop-facing stored legs never project. They ARE projected — with the full `StoredSessionRow`
  shape (`contracts/common.py:113-145`) — by **`projects.tree` / `projects.project_sessions`**
  (`ProjectTreeSession extends StoredSessionRow`, projects_pets.py:236). The design cited
  `StoredSessionRow` next to R4 as though the picker rows were of that shape; they are not. The fix
  is additive (P1-1) — and it's strictly better: it sources compressed/archived flags *only where a
  project is known*, which matches when those facts matter, and it keeps the fail-loud fallback for
  the rest.
- **Roster badge availability**: `worker_session` absence on older gateways → badge false
  (row-helpers.ts:88-96, verified verbatim). ✓
- **Rooms without bot focus / empty metadata**: members may be empty; `Room(s)` field renders `—`
  per §4; acceptable. `driver_status` can be absent on old gateways — doc already degrades
  per-member chips (contract docstring: "absent from older gateways"). ✓
- **Selection default**: the SDK's `focusedStoredSessionId` / `focusedSessionProfile` atoms are the
  durable-id + owner-profile view of the focused tile — the doc's `$selectedSessionId` default
  (R2 `current: true`) is a valid fallback; make the SDK atoms primary (P2-6), because `profile`
  ("the gateway socket's home") does not move with tab focus — a widget that guesses the wrong bot
  label for a mixed-profile user is exactly the failure mode Ronny's spec cares about.

## 5. Checkpoint 4 — Phase-2 contracts

**Verdict: A1/A2/A4 are contractified at the right level; A3 is not (P1-3). Room badges have one
unmapped state (P2-1).**

- **A2 (rotation) — well done, two sharpenings.** The guard set (working/streaming/waiting ⇒
  disabled, "kein Turn-Kill"), fail-closed probe, collision refusal, confirmation dialog, and
  "superseded never archived by this action" all match ground truth (canonical-chat.ts fail-closed
  block; title-holder regex; set_archived's title-retirement behavior explains *why* rotation rather
  than archive is the sanctioned lane change). Sharpenings: (a) the probe and create **must carry
  the `profile` param** and route host-scoped to the bot's authority (hermes-bots `requestForBot`
  semantics, `spawnPriority: 'foreground'`, one retry through the warm-up window) — the doc implies
  this via A1's guard but A2's contract says neither (P2-5); (b) the doc should name the TOCTOU
  window honestly: guard state is snapshot-checked at click; between check and create the chat can
  open a turn. The mint flow is nonetheless turn-safe (it does not touch the running conversation),
  so no extra fence is needed — say that in one sentence so the implementer doesn't "fix" it.
- **A3 (archive) — P1-3.** `set_archived` is lineage-wide *and* is a canonical-title
  retirement write (`persistence/conversation/sessions.py:1022-1024`): on a Bot-Chat lane, archiving
  any member loses `CANONICAL_BOT_CHAT_TITLE` on every titled lineage row and **un-hides the whole
  lineage** in the same write. Two failure modes if the doc ships as-is: (1) the "superseded
  generations may be archived" offer can de-canonicalize the active lane and un-hide items the user
  believed hidden; (2) the un-hide side effect silently re-places rows in *other* tabs (the plugin's
  own grouping assumptions change underneath it). Until the implementer verifies how bot-chat
  generations compose lineages (parent_session_id branch chains vs `store.lineage` compression
  chains are different stores — `session-branch-tree` vs the listing's `_lineage_root_id`), A3 must
  **disable archive for every row of a bot-chat lane** with the rotation suggestion, and state the
  un-hide side effect for topic sessions. The Phase-2 gate review then re-enables lane-member
  archiving only with verified lineage composition.
- **A4 (rooms) — honest and correct.** Verified: no member-update RPC exists; seating only at
  `groups.create`; `groups.capabilities.methods` is the right feature-detect; disabled-with-reason is
  the right contract. The doc's "method names re-verified at implementation — never synthesized from
  this doc's placeholder" line is exactly the right guard. One addition: the doc's capability gate
  lists `working || running || pending_actions nonempty || member_activity nonempty` but omits
  **`blocked`** — a blocked room (stalled prepare, `last_error` set) is neither läuft nor needs-you
  under the current mapping and renders badgeless (P2-1).
- **A1 (sessionwahl)** — plan semantics verified (`dialWithoutSwitching` exists,
  plugin-open-session-plan.ts:37). One honest note for Phase 2: opening a bot row can
  foreground-spawn that bot's backend (first RPC cold-spawns, canonical-chat.ts:371-375) — document
  that the *open* affordance may do that, selection must not (P2-6's rationale).

## 6. Checkpoint 5 — Deploy/Verify

**Verdict: reload-without-restart is real for the desktop half; rollback is clean. One P1 (P1-5)
shrink the shipped surface so the no-restart rule stays airtight.**

- Loader verified: dir-watched hot-load (seconds), ⌘K → Reload re-reads replaced files, load failure
  = named toast; `Failed` rows roll back a throwing register (desktop.md:788-807, 800-801).
  Webapp caveat is documented upstream and doesn't affect native Desktop.
- sha256 both sides + `node --check` pre-deploy: fine, cheap, matches site convention.
- **P1-5 (manifest)**: the standalone door contract is *"`desktop-plugins/<id>/plugin.js` —
  standalone desktop plugin"*; the agent half (plugin.yaml + Python backend) belongs at
  `$HERMES_HOME/plugins/<id>/` from which the Electron shell copies the desktop half with a
  package marker (`references/desktop-plugins.md:10-24`). A bare `plugin.yaml` inside
  `desktop-plugins/<id>/` participates in nothing (or worse, in enumeration heuristics) and the
  stub already carries `id`/`name` in the default export. Consequences for D-07's "shipped but
  disabled": the optional backend's Python half cannot even load from this door — "enabled is a
  human step (Config → Plugins toggle + `plugins.enabled`)" describes the *agent-plugin* toggle
  path, i.e. Phase 2 material shipped as an agent-plugin package, not Phase 1 cargo. **Phase 1
  ships `plugin.js` + `README.md` only.** This also removes the last residual restart-adjacent
  risk from Phase 1: nothing in the deployed surface can ask the backend to load code.
- Verify checklist additions (P2-9/P2-10): bot-chats group unchanged after a compression rotation
  (id resolution), archived/compressed column explicitly states its source-or-hidden provenance,
  no `host.logs` errors after reload (already there).

---

## 7. Consolidated mandatory list

### P1 — blocking (fix before FROZEN; all contract-level, no redesign)

1. **P1-1 — Replace R4's enrichment source; correct its row shape.**
   Doc §2 R4 + §3 archived subgroup + §4 Faden-Health. State: authority `session.list` rows
   (live/stored, ± picker) = `{id/id+session_id, title, source, started_at, message_count, model,
   running}` + picker fields `{preview, cwd, workspace, git_branch, last_active_at, pinned,
   last_reply}` (cite `gateway/session_listing.py:67-70`, `gateway/session_picker_fields.py:24-43`).
   Move the `StoredSessionRow` facts (`archived`, `continuation_kind`, `parent_session_id`,
   `_lineage_root_id/lineage_ids`, `tool_call_count`, `git_repo_root`) to a new mapped entry
   **"R4′ — `projects.tree {preview_limit}` / `projects.project_sessions {project_id}`"**
   (`ProjectTreeSession extends StoredSessionRow`, contracts/projects_pets.py:236), scoped to
   project-owned sessions, explicitly documented as **not covering Bot-Chats/$HOME sessions**, with
   Faden-Health rendering "compressed" only for project-scoped rows and a documented `—` elsewhere.
   Also qualify R1: closed sessions are excluded from the live feed even with `include_hidden`;
   closed Bot-Chats render from R3's roster triad (+ R4′ enrichment when in a project).
2. **P1-2 — Make the stored-leg empty state fail-loud.** `stored_picker_sessions` answers
   `{sessions: []}` for non-`_native_reader` transports (`gateway/session_listing.py:113-119`). The
   design's "Phase 1 accepts as no enrichment" renders the archived subgroup as a silent blank and
   contradicts §0. Contract: any stored-leg empty answer renders a one-line degraded hint ("stored
   enrichment unavailable — archived/compressed rows not listed") exactly like an RPC error, except
   without a retry suggestion; and T-004's verification must check *why* the leg was empty
   (transport gate vs truly empty history).
3. **P1-3 — Re-contractify A3 with the archive's real blast radius.** Fold in: archive is
   lineage-wide; on Bot-Chat lanes it retires every `CANONICAL_BOT_CHAT_TITLE` row and un-hides the
   whole lineage in one write (cite persistence/conversation/sessions.py:1022-1024). Until lineage
   composition for generations is verified at implementation: archive affordance disabled with
   reason on *all* Bot-Chat-lane rows ("canonical lane: rotate instead — archive is lineage-wide and
   would retire the lane's canonical title"), rotation suggestion remains; topic sessions may
   archive, with the known un-hide side effect documented in the confirmation dialog. Un-archive
   stays available (`archived: false`), and the A3 guard list keeps the mid-turn disable.
4. **P1-4 — Pin canonical id resolution to `resolved_id ?? id`.** §4 Bot(s) match + D-03:
   `botCanonicalSessionId` (`apps/desktop/src/plugins/hermes-bots/row-helpers.ts:78-80`) keys
   live-state atoms by the **compression tip** (`resolved_id`) and only falls back to the durable
   registry id. A literal "id first" reading of the doc's chain drops canonical chats from the
   Bot-Chats group after any compression rotation. One-line change; also state the same precedence
   in the A2 open-old-generation path.
5. **P1-5 — Phase 1 deploys `plugin.js` + `README.md` only.** Drop `plugin.yaml` and the
   "optional backend shipped disabled" from Phase 1 (D-07 wording moves to: "link-only in Phase 1;
   counts backend is a Phase-2 agent-plugin package design item"). Cite the two-door contract
   (`references/desktop-plugins.md:10-24`). Stub edit: §1/§6/stubs.md aligned; `config_schema` →
   `ctx.storage` key only. This is also what keeps "no restarts" structurally unbreakable.
6. **P1-6 — Align R2 (and R1) contract wording with the served feeds.** R2's status enum: the
   authority feed emits `idle | starting | waiting | working` only (`session_active_list.py:15-24`);
   remove `streaming`/`resuming` from the badge derivation and say so (läuft = working/starting;
   the R-2 docstring's own note that `last_active` = `ended_at`-or-`started` of the last turn
   belongs in §4's "Letzte Aktivität" row). R2's `preview` is hard-coded `''` in the implementation —
   remove it from the doc's row shape so nobody wires a dead column. R1: add the closed-session
   qualifier (from P1-1) and note that authority rows carry `running`/`model` that the sidecar
   contract shape lacks (so nobody double-implements "streaming").

### P2 — nice (fold where cheap)

1. **Room badge for `blocked`**: decide explicitly (needs-you or error chip); a blocked room must
   never render badgeless. (`GroupsStateResult.driver_status.blocked`.)
2. **Archived project ⇒ `—`**: one doc line distinguishing "no project" from "project archived"
   (`project_for_path(include_archived=False)`), and the projects.list cache (10 min) already
   contains archived projects for the label path.
3. **Subagent children of closed parents**: `subagent.list` covers *live* children; the roster
   delivers only per-session **counts** (and counts background processes, not just subagents) —
   contract: child chips render only for live parents; the `children: n` chip is labeled by what it
   counts.
4. **Roster host-scoped check (T-004 verify)**: sibling bot session-triads require a host-scoped
   connection (`session_group_controls.py:381`); verify the pane's connection actually is one
   (Bot-Chats group must show *all* local bots, not just the socket's home profile), else render a
   hint instead of silently shrinking the group.
5. **A2 probe/create routing**: name the `profile` param + foreground spawn + one warm-up retry
   (hermes-bots `requestForBot` semantics) explicitly in A2, so the probe can't run on the viewer's
   own connection.
6. **Selection default via SDK atoms**: `focusedStoredSessionId` / `focusedSessionProfile`
   primary, R2 `current` fallback; also document the A1 side effect (opening a bot row may
   foreground-spawn its backend; selection never does).
7. **`busyBySession` note** (optional): for topic-row mid-turn chips, the SDK's
   `busyBySession` map is a zero-RPC alternative; keep R2 as the authoritative badge for hidden
   chats.
8. **Kanban-Link provenance**: render the resolved `board_slug`/project slug as link text; if
   `board_slug` is null, keep the Kanban-Link `—` (don't navigate `/kanban` blind); note R5
   `ProjectRef` lacks `board_slug` (fallback via R10 `projects.list` is required as designed).
9. **Verify checklist**: add the compression-rotation case (Bot-Chats group stable,
   `resolved_id`), the provenance wording for archived/compressed sources, and
   "roster triads present for every local bot".
10. **`refreshInPlace`**: keep D-10's "not in Phase 1", but note it exists for the Phase-2
    background-wake open path (canonical-chat.ts:437-438) so the Phase-2 author doesn't rediscover it.
11. **Fallback cache note (§2)**: legacy-gateway detection is cached per (gateway, verb) per pane
    session; a re-check rides the first error after any gateway change rather than living on
    forever.
12. **Sources hygiene**: the parent hand-off references
    `agent-runs/t_22367d61/architect/VERIFICATION.md`, which does not exist at that path; and
    CONTEXT.md's "Startpunkt-Plugin hermes-bots (`~/.hermes/desktop-plugins/hermes-bots/`)" —
    hermes-bots ships **bundled in-tree** at `apps/desktop/src/plugins/hermes-bots/`. Correct both
    in the context records so future cards don't inherit the wrong path (no repo/doc change by
    this review).

---

## 8. Answers to the design's §8 open questions (reviewer position)

1. **Card counts backend in Phase 1?** No — drop the "shipped but disabled" backend entirely from
   Phase 1 (P1-5). Ship link-only. The counts feature needs an agent-plugin package decision Phase 2;
   a shipped-but-unloadable half is the worst of the three states because it *looks* done.
2. **`/kanban ?board=` preselection**: accept for Phase 1 (out of scope anyway). Mitigation lives in
   P2-8: the widget *names* the board it resolved, and the Project-Board link is the precise
   deep-link for the file board. A query-param design upstream is worth a card only if the widget
   gets heavy Kanban use in practice — measure first.
3. **A2 automation (idle/daily)**: agree — stay manual permanently in the plugin. The
   title-retirement write (P1-3's evidence) shows lane transitions are identity-bearing, risky
   operations; they should stay user-gesture-driven on both surfaces.
4. **Prune → Phase 3**: agree, and P1-3 strengthens it — the delete path has strict history-leaf
   fencing (`require_history_leaf`) and lineage-wide semantics; it deserves its own verified
   contract, not a Phase-2 rider on A3.

---

## 9. Appendix — what this review read (source of every claim above)

- `gateway/session_controls.py` (allowlist :626-633; title branch :640-661; live feed
  internal/closed/hidden filter :662-672; group dispatch wiring :396-406)
- `gateway/session_active_list.py` (in full: hidden-inclusive population :38-41, `_status`
  :15-24, row builder :42-47)
- `gateway/session_group_controls.py` (GROUP_METHODS/_FIELDS :15-59; `_roster_siblings` :367-384;
  `_bot_sessions`/`_read_bot_sessions` :387-406; `_profiles` header :427-434)
- `gateway/session_listing.py` (in full: `_native_reader` :78-81, `stored_picker_sessions`
  :103-175, `_picker_row` :67-70, `_excluded_sources` :59-64)
- `gateway/session_picker_fields.py` (in full: `fill_picker_fields` :24-43, `live_picker_page`
  :52-64, module docstring :1-9)
- `persistence/conversation/sessions.py` (:125-138 INTERNAL_LISTING_SOURCES/CANONICAL_BOT_CHAT_TITLE;
  :1022-1040 set_archived/set_pinned/set_hidden/unarchive_recoverable; :550-569 SessionListEntry/continuation_kind)
- `tui_gateway/contracts/sessions.py` (SessionCreateParams :118-151; SessionListParams/SessionListRow
  :221-249; SessionActiveItem :267-292; SessionArchiveParams :341-356; workspace.move :359-371)
- `tui_gateway/contracts/common.py` (SessionLiveInfo :75-110; StoredSessionRow :113-145; ProjectRef :59-65)
- `tui_gateway/contracts/projects_pets.py` (in full; for_cwd :151-164; ProjectInfo :32-45;
  ProjectTreeSession :236-255; project_sessions :300-310)
- `tui_gateway/contracts/groups_bot_relay.py` (:30-100 Room/RoomMember; capabilities :152-181;
 _GROUPS/state/driver_status :187-288)
- `tui_gateway/contracts/events.py` (:890 sessions.changed; :911 groups.changed)
- `tui_gateway/contracts/profiles_vault_complete_foreign_subagents.py` (:672-725 subagent contracts)
- `tui_gateway/methods_session.py` (session.archive impl :1150-1181; set_hidden :1184-1213)
- `tui_gateway/methods_projects.py` (for_cwd handler :123-130; junk filters :133-158)
- `tui_gateway/server.py` (`_project_info_for_cwd` :1377-1390; DESKTOP_BACKEND_CONTRACT :1360-1366;
  `_LONG_HANDLERS` :187-205)
- `gateway/session_ancillary.py` (:1-35 ancillary wiring incl. `subagent.list`)
- `hermes_cli/projects_db.py` (`project_for_path` :462-477)
- `apps/desktop/src/plugins/hermes-bots/row-helpers.ts` (:65-96 constants + `workerActiveAt`;
  `botCanonicalSessionId` :78-80)
- `apps/desktop/src/plugins/hermes-bots/canonical-chat.ts` (fail-closed probe + title holder :355-421)
- `apps/desktop/src/sdk/plugin-open-session-plan.ts` (:8, :37, :45; sdk/index.ts :945)
- `website/docs/user-guide/desktop.md` (:784-809 plugin loading/reload/trust)
- `skills/autonomous-ai-agents/hermes-agent/references/desktop-plugins.md` (:1-58 two-door contract)
- `gateway/hosted_rooms.py` (:59-72 event kinds incl. `room.members_changed`)
- Project files: PROJECT.md, CONTEXT.md, TASKS.md, `.hermes/pipeline/t_22367d61/stubs.md`

*Review policy followed: every weakness found was written down; the skeleton that survived is
credited where it earned it — not as a courtesy.*
