# CONTEXT.md

## Kontext

### Datenbasis (live verifiziert 2026-12-06)

- **Sessions-RPC (Desktop):** `gateway/session_controls.py:626-671` — Params `limit/title/include_hidden/scope/workspace/picker/query/cursor`; bei `include_hidden` falsy werden `hidden`-/`archived`-Rows gefiltert → **Bot-Chats einschaltbar**.
- **Store-Query:** `hermes_state.py:341` — `SessionQuery(include_hidden, include_subagents)`.
- **Subagenten:** `parent_session_id`-Spalte in `state.db sessions`; Sub-Session-Rows über include_subagents/parent-Query.
- **Metadaten-Spalten** (state.db `sessions`): `id, source, title, chat_type, started_at, ended_at, message_count, cwd, git_branch, git_repo_root, profile_name, last_activity_at, tool_call_count` + Handoff-Felder.
- **Bot-Chat-Verhalten:** kanonische Bot-Chats sind absichtlich aus der normalen Sessions-Liste raus (docs: "hidden from the global Sessions tab so they live in the Bots pane"); kein Config-Toggle, CLI `--all` zeigt sie nicht (verifiziert).
- **Desktop-SDK:** `host.openSession(id, {profile})` (Voraussetzung des hermes-bots-Plugins), `profiles.*` RPCs (`list/create/describe/configure`), Roster-Strip ("Active now": gateway-busy + <90s-Aktivität).
- **Kanban-Boards:** SLUG-DB pro Board (`~/.hermes/kanban/boards/<slug>/kanban.db`), Dispatcher-In-Gateway; aktive Karten je Assignee querybar.

### Referenzen

- Startpunkt-Plugin: hermes-bots — bundled in-tree in der Desktop-App (`~/.hermes/hermes-agent/apps/desktop/src/plugins/hermes-bots/`); Roster + Sessions-Browse bereits vorh. *(Pfad korrigiert 2026-12-06, Adjudikation t_a6ca7670/P2-12: hermes-bots liegt NICHT unter `~/.hermes/desktop-plugins/` — dort nur iowap + project-board-plugin.)*
- Skill: `hermes-desktop-plugins` (plugin API: panes, pages, statusbar, commands).
- Verwandte Boards: `profile-agents` (💡-Ursprung "Threads statt Profile"), `context-engine` (verifizierte Datenbasis-Fakten stammen aus dessen Verifizierungsrunde).
- Ziel-Deploy: `~/.hermes/desktop-plugins/bot-session-manager/` aus Repo `~/projects/bot-session-manager/`.

### Stakeholder

- Ronny — Spec & Owner
- Felix — Orchestrator
