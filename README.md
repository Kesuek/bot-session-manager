# Bot Session Manager — Hermes desktop plugin

A read-only management sidebar for Bot-Chat sessions: it makes the hidden
canonical Bot-Chats visible, groups sessions (Rooms / Bot-Chats /
Topic-Sessions / Workers), shows live badges, filters/sorts, and a metadata
widget for the selected session. Phase 1 of the
[`bot-session-manager`](../../projects/bot-session-manager) project per the
FROZEN design `docs/design/design.md` v1.1 (spec sources: `PROJECT.md`,
`CONTEXT.md`; adjudicated review: `docs/design/design-review.md`).

## Phase 1 features (read-only)

- **Sidebar pane with grouped session list** — Bot-Chats are visible through
  the `session.list { include_hidden }` feeds (R1) plus the roster triads (R3),
  grouped 📌 Rooms · 💬 Bot-Chats · 🗂 Topic-Sessions · ⚙️ Workers (collapsed by
  default); closed/chold chats render from the roster triad + stored rows, not
  as silent blanks.
- **Klickbare Sessions** — a row click selects it for the widget; double-click
  (or Enter) opens it via `host.openSession(id, { profile })`. Subagent
  children expand under their live topic parent (`subagent.list`/`.roster`);
  a child with a `child_session_id` opens on click.
- **Metadaten-Widget oben** — Bot(s), Session-ID (copyable), Start, letzte
  Aktivität, Kanban-Link (the resolved `board_slug`, link-only per D-07),
  Project-Board path, Faden-Health (message count + tokens + compressed /
  archived provenance) — every field with the FROZEN fallback chain, nothing
  guessed from `$HOME`.
- **Badges + Filter + Sort** — läuft / needs-you badges from
  `session.active_list` (the served subset only) and room `driver_status`
  (blocked rooms get their own error chip); filter by Bot / Quelle / Projekt,
  sort by last activity (default) or start.

## Phase 2 features (actions, per design §5 FROZEN)

- **A2 — Neue Session je Bot (lane rotation, the `/new` mechanic)** — a
  `⏭ New session` button on every CURRENT Bot-Chat row. Disabled with the
  verbatim reason while the chat is mid-turn / waiting (`working | starting |
  waiting`, served status subset). The confirm dialog names the current
  generation id + the new title; only its confirm runs the mint flow:
  fail-closed title probe (`session.list { title, include_hidden }`, the
  gateway's own title-identity resolver) → `session.create { title, hidden,
  parent_session_id, idempotency_key }` with the `profile` param routing
  host-scoped through the bot's authority (one warm-up retry, P2-5). On
  success the new generation opens and the old one stays rendered in
  Bot-Chats marked **superseded** (never archived by this action). When the
  gateway resolves the titled create to the current chat (a live lane head
  still holds the title), the rotation refuses honestly — nothing minted,
  nothing archived.
- **A3 — Archivierung** — an `Archive`/`Unarchive` button on topic and
  worker rows (`session.archive { session_id, archived, profile? }`,
  lineage-wide soft-hide). Bot-Chat-lane rows keep the affordance DISABLED
  with the verbatim reason — **rotation instead of archive**: archiving is
  lineage-wide and would retire the lane's canonical title and un-hide the
  lineage (P1-3). Topic dialogs document the un-hide side effect; mid-turn
  rows are disabled; already-archived rows (R4′ flag) show Unarchive;
  un-archive stays available; cold stored rows are legal targets.
- **A1 polish** — click = widget focus (persisted, stale-selection cleanup);
  double-click / Enter opens via the tip-first id (P1-4); a selection
  change closes any open confirm dialog (selection hygiene).
- **A4 — Rooms invite/remove — disabled with reason (D-08)** — every room
  member row carries disabled `✕ <member>` affordances plus a disabled
  `+ invite`, with the exact FROZEN reason and the room's active/retryable
  work detail (`groups.capabilities.methods` feature-detect; no member-update
  RPC exists today — a future advertised method is named honestly, never
  fired until its params are re-verified).
- **Info-chip degradation** — the "session.info unavailable" chip only
  renders when ALL widget sources (infoQ + picker/projRow + Roster)
  delivered empty fields; with any filled fallback field it stays quiet and
  the unavailable fields render `—` (design §5).

Gates (all green per run): `node --check`, the esbuild parse gate,
symbol-audits per touched family, `node tools/bsm-offline-test.mjs` (76
checks, seconds-based NOW), and the extended real-React render smoke
`node tools/render-smoke.mjs` (pane + A2/A3 dialog flows without firing any
action + A4 disabled state + superseded old generation).

## Deploy (Repo → Commit → Deploy)

```bash
node --check plugin.js                    # must pass pre-deploy
mkdir -p ~/.hermes/desktop-plugins/bot-session-manager/
cp plugin.js README.md ~/.hermes/desktop-plugins/bot-session-manager/
sha256sum plugin.js ~/.hermes/desktop-plugins/bot-session-manager/plugin.js   # must match
```

No `plugin.yaml`, no Python backend in Phase 1 — the standalone desktop door
loads only `plugin.js` (two-door contract; adjudication P1-5) and nothing in
the deployed surface can ask a backend to load code.

Activation: **Ctrl+K → Reload desktop plugins** (NOT a restart of
`hermes serve` / gateway / the app).

## Rollback

Delete `~/.hermes/desktop-plugins/bot-session-manager/` and run
**Ctrl+K → Reload desktop plugins**. Phase 1 touches nothing else.

## Verify checklist (desktop UI, manual)

- [ ] Pane "Bot Sessions" appears (left) and is draggable like core panes.
- [ ] 💬 Bot-Chats group lists the canonical chats although they are hidden
      elsewhere; roster triads present for EVERY local bot (host-scoped check —
      remote connections show the roster-limited hint instead).
- [ ] 📌 Rooms show member chips; room badge läuft/needs-you matches the room's
      real state; a blocked room shows its error chip, never badgeless (D-11).
- [ ] 🗂 Topic-Sessions: subagent children nested (live parents only); clicking
      a child opens its session.
- [ ] After a compression rotation of a bot chat, the Bot-Chats group still
      lists it (tip-first id resolution — P1-4/P2-9).
- [ ] Archived/compressed states carry their source-or-hidden provenance (R4′
      scoping); storage-unavailable enrichment renders the degraded hint
      (P1-2/P2-9), and `node --check` + identical sha256 both sides.
- [ ] Widget fields populated for: a bot chat, a topic session (project w/
      board_slug), a session in `$HOME` (links render `—`, no guess).
- [ ] Filter/sort work; sort default = last activity.
- [ ] Error toasts scan (`host.logs` / `hermes logs gui -f`) empty after reload.

## Known Phase-1 limitations (Phase 2 contracts live in design §5)

- **Kanban card counts**: deferred (D-07 — no gateway read-RPC exists; a
  link-only surface ships, the counts backend is a Phase-2 agent-plugin item).
- **Actions** (rotation / archive / room seating): A1 open+select is wired
  (plus subagent child open); A2/A3/A4 stay contracts-only — nothing here can
  mutate sessions or rooms.
- **Cross-gateway roster union**: Phase 1 scopes the roster to the active
  gateway (D-09); the widget labels each bot so mixed profiles stay
  attributable.
- **Rooms member changes**: no member-update RPC exists on the gateway build
  (D-08, contract-only); rooms resolve no board links (D-06).
- **Project-Board deep links**: the widget renders the file-board path and a
  jump to the `/project-boards` overview; a per-project deep link route has to
  be registered by the boards plugin itself (design §4 fallback branch).

Phase-2 action contracts: `docs/design/design.md` §5 (A1–A4) — gated by the
Phase-1 review.
