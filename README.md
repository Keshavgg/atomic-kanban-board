# AtomicFlow — Trello-Style Project Management Tool

Built for the **Atomic Computing AI Software Engineering Internship** build task.

- **Live Demo:** https://keshavgg.github.io/atomic-kanban-board/
- **Repository:** https://github.com/Keshavgg/atomic-kanban-board

## Features
- **Boards, Lists & Cards:** Create/switch/delete boards, add/delete lists, create/edit/delete cards with priority (`High` / `Medium` / `Low`), due date, assignee, and tags.
- **Drag-and-Drop:** Smooth HTML5 drag-and-drop moving cards across lists with drop-zone highlighting.
- **Persistent State:** Auto-saves to `localStorage` across refreshes, plus one-click JSON export and demo reset.
- **Bonus #1 — AI Board Summary:** Instant board health digest (completion %, overdue risks, open high-priority items, bottleneck queue, workload by assignee, and prioritized action items). Zero API key needed on static hosting.
- **Bonus #2 — Role-Based Access Control (RBAC):** Interactive `Owner` / `Member` / `Viewer` switcher enforcing real permissions (`manageBoard`, `editContent`) in `core.js`.
- **Search & Priority Filter:** Instant card filtering across titles, descriptions, assignees, and tags.

## Run Locally & Test
```bash
node test_logic.js       # Unit tests for RBAC, card movement, and AI summary
python3 -m http.server 8000
```
Then open `http://localhost:8000`.

## What I'd Improve Next
1. Real backend (PostgreSQL + FastAPI/Node + JWT auth) for multi-user real-time sync via WebSockets.
2. Within-list vertical card reordering by cursor Y-position + list drag reordering.
3. Optional server-side LLM endpoint to enrich the AI board summary with natural-language sprint retrospectives and blocker prediction.
