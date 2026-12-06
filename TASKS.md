# TASKS.md

## Offene Aufgaben

| ID | Aufgabe | Prio | Status | Phase | Owner | Fällig |
|----|---------|------|--------|-------|-------|--------|
| T-001 | Design-Doc: Sidebar-Layout + Widget-Metadaten + Datenquellen-Mapping (Session⇄Board-Regel über git_repo_root/cwd) + Aktionsliste Phase 2; Third-Man-Gegenreview wie Site-Konvention | 🔴 HIGH | Design FROZEN (+Review) | 1 | coder-architect | |

> **T-001 done (2026-12-06):** `docs/design/design.md` v1.1 FROZEN — Sidebar (3 Gruppen + Badges/Filter/Sort), Widget-Fieldmapping je RPC (R1–R10 + R4′-Enrichment via projects.*, Fallbacks, kein $HOME-Raten via `projects.for_cwd`→`board_slug`), Phase-2-Contracts A1–A4 (Rotation/Archivierung/Rooms), Deploy/Verify-Plan, D-01..D-11. **Adjudikation (t_a6ca7670):** 6 P1 + 10 P2 angenommen (R4→Picker+R4′-Split, A3-Archive lineage-weit + Titel-Retirement, resolved_id-Präzedenz, Phase-1 = plugin.js + README only ohne Backend, R2-Status-Subset idle/starting/waiting/working), P2-12 halbiert widerlegt (VERIFICATION.md existiert unter `.hermes/agent-runs/…`); §8 alle 4 Fragen resolved. Log: design.md §9.
| T-002 | Plugin-Scaffold: git-Repo `~/projects/bot-session-manager/`, plugin.js + README.md, Deploy nach `~/.hermes/desktop-plugins/bot-session-manager/` (Repo→Commit→Deploy, sha256-Verifikation wie Site-Regel; KEIN plugin.yaml — FROZEN v1.1/P1-5) | 🔴 HIGH | todo | 2 | coder-scaffold | |
| T-003 | Metadaten-Widget oben: Bot(s)/Session-ID/Start/Letzte Aktivität/Kanban-Link (aktive Karten) /Project-Board-Link (+ Faden-Health: message_count; compressed-Flag via R4′ project-scoped) | 🔴 HIGH | todo | 2 | coder | |
| T-004 | Sessions-Liste: Bot-Chats sichtbar (sessions-RPC mit include_hidden; ggf. closed chats via R3-Triad + R4′), Subagenten via subagent.list/roster (R6, `child_session_id` klickbar → `host.openSession(id, {profile})`), Filter (Bot/Quelle/Projekt) + Sortierung letzte Aktivität; Badges (läuft/needs-you/blocked-chip) | 🔴 HIGH | todo | 2 | coder | |
| T-005 | Aktionen (Def. Ronny 06.12.): Sessionwahl (Fokus setzen/öffnen), Neue Session je Bot, Archivierung von Sessions (A3-Blast-Radius Bot-Chat-Lanes: rotate statt archive), Rooms: Bots manuell einladen/entfernen (capability-gated via `groups.capabilities`; kein Member-Update-RPC — disabled mit Grund, D-08; nur ohne aktive/retryable Arbeit) — DEFERRED bis Phase 1 reviewed | 🟡 MID | todo | 3 | coder | |

## Erledigte Aufgaben

| ID | Aufgabe | Prio | Status | Phase | Owner |
|----|---------|------|--------|-------|-------|
