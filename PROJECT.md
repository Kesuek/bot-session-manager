# PROJECT.md — Bot-Session-Manager (Desktop-Plugin)

**Ziel:** Management-Übersicht für Bot-Chat-Sessions als Desktop-Sidebar-Plugin.

## Ronny-Spez (2026-12-06)

- **Sidebar** ("Seitenleiste") für Bot-Chat-Session-Management.
- **Widget oben** mit Metadaten der gewählten/aktiven Session:
  1. Der Bot / die Bots (Profil + Roster-Beteiligte)
  2. Session-ID
  3. Start der Session
  4. Letzte Aktivität
  5. Kanban-Link (mit aktiven Karten je Board)
  6. Project-Board-Link (file board in `~/.hermes/projects/<slug>/`)
- **Subagenten-Session-IDs auflisten, klickbar** (öffnen via Desktop).

## Ergänzungen Felix (Gap-Liste aus der Diskussion, 2026-12-06)

- **Aktionen statt nur Leseansicht** (Phase 2): `/new`-Rotation (generationswechsel, alte Generation bleibt als Side-Session), Prune, Title. Ohne Aktionen ist es ein Dashboard, kein Management.
- **Provenienz:** „Wer schreibt hier rein" — Cron-Jobs, Bots, Bridge-Deliveries je Session (löst das Mixed-Traffic-Problem: Morgen-Sweep-Reports sichtbar zuordenbar).
- **Faden-Health:** Nachrichtenanzahl (+ evtl. Kompressionszustand) im Widget.
- **Klickbarer Bot-Chat selbst:** die kanonischen Chats tragen hidden-session und sind in der normalen Liste unsichtbar (docs: "hidden from the global Sessions tab so they live in the Bots pane"); das Plugin macht sie als eigene Gruppe sichtbar (`include_hidden`).
- **Session ⇄ Board-Zuordnungsregel:** `git_repo_root`/`cwd` der Session (state.db-Spalten) → Projekt-Slug (`~/.hermes/projects/<slug>/`) → Kanban-Board-Slug. Session in $HOME ohne Projekt → kein Link, kein Rateversuch.
- **Multi-Gateway/Profile-Scope:** Union-Roster (hermes-bots-Plugin-Basis), Filter/Sortierung (Default: letzte Aktivität, Filter nach Bot/Quelle/Projekt); Badges läuft/needs-you aus Roster-Busy.
- **Cron-/Kanban-Worker-Sessions** (source cron/kanban) als optionaler Gruppenfilter mit ausblendbarem Default.
- **Aktionen definiert Ronny (2026-12-06):** (1) **Sessionwahl** — Session im Sidebar-Fokus wählen/öffnen; (2) **Neue Session** je Bot; (3) **Archivierung** von Sessions; (4) **Bots manuell einladen und rausschmeißen** in/aus Rooms (Gruppen-Mitgliederverwaltung). Gateway-Capability-Lücke beachten: `groups.members.update` erlaubt Seat-Changes nur, wenn die Gruppe **keine aktive/retryable Arbeit** hat — UI zeigt die Aktion dann deaktiviert mit Grund.

## Phasen

1. Design (architect + third-man): Layout, Widget, Datenquellen-Mapping, Aktionsliste.
2. Phase 1 (read-only): Sidebar-Liste (Bot-Chats sichtbar via include_hidden) + Metadaten-Widget + klickbare Subagent-Session-IDs (openSession).
3. Phase 2: Aktionen (Rotation/Prune/Title, + Session) — erst nach Review von Phase 1.

## Constraints (Site-Regeln)

- Read-only zuerst; **kein Restart** von serve/gateway/Desktop aus dem Projekt heraus.
- Keine Core-Änderungen (`~/.hermes/hermes-agent/`) — alles plugin-seitig.
- Repo-Regel: `~/projects/bot-session-manager/` → Commit → Deploy; **Distribution Desktop-Hälfte:** privates GitHub `Kesuek/bot-session-manager` (main `735719d`, sha256-identisch zum Deploy `0e3bf067…` Phase 2, `276d9db`/`44d4db1b…` Phase 1) → Install/Update auf dem MiniPC via **Plugins-Seite → Install from Git / Update auf Revision (Desktop-Target)** — die Desktop-App läuft auf dem MiniPC, nicht auf dem Gateway-Host (Remote-Fall: zwei Maschinen, zwei Hälften; Backend-Hälfte entfällt — kein plugin.yaml/Backend, P1-5).
- **Wave-Konvention (ab 2026-12-06):** jede Welle bekommt eine `board`-Hygiene-Karte als Kind der Review-Card (Zeilen-Sync, ✅→Erledigte, Backlog-Zeilen, Revisions-Identität) — Site-Conventions in `kanban-orchestrator.md`; Profil @board hält das File-Board je GO Wave-konsistent statt Ad-hoc-Nachputzen.
