# AtomicFlow

A Trello-style project board with a real backend: boards, lists and cards, drag-and-drop that is saved on the server, owner / member / viewer roles enforced by the API, live updates between people, and an AI board summary.

Built for the Atomic Computing AI Software Engineering Internship build task.

- **Live app:** https://atomicflow-kanban.vercel.app
- **Try it in one click:** on the sign-in page, pick *Owner*, *Member* or *Viewer* to open the shared demo board as that role. Sign in as a second role in a private window to watch changes arrive live. Demo accounts can also create their own boards and share them with the other demo accounts; those boards are cleared after 24 hours.

## What it does

| Area | Details |
| --- | --- |
| Boards, lists, cards | Create, rename, recolour and delete boards. Add, rename, reorder and delete lists. Cards have a title, description, priority, due date, assignee and labels. |
| Drag and drop | Move cards within and between lists, and reorder lists. Works with mouse, touch and keyboard (space to pick up, arrows to move). The UI updates instantly and rolls back if the server refuses. |
| Saved data | Everything lives in a SQL database on the server, so it's the same on every device and for every teammate. |
| Accounts | Email + password sign-up (bcrypt hashes, JWT in an httpOnly cookie). Every new account gets a starter board. |
| **Bonus: role-based access** | Owner / member / viewer per board, checked on every API route. Owners invite people by email and change roles. A board always keeps at least one owner. |
| **Bonus: AI board summary** | Health (on track / at risk / off track), completion, overdue and due-soon work, bottleneck column, workload per person and a "do next" list. |
| Live updates | Each open board checks a tiny `/version` endpoint every 4 seconds and refetches when someone else changes it, with a toast saying who did what. |
| Activity feed | Every change is logged: "Riya moved 'Fix OAuth' from In Progress to In Review". |
| Search and filters | Search titles, descriptions, labels and people; filter by priority and assignee. |

### Permissions

| Action | Owner | Member | Viewer |
| --- | :-: | :-: | :-: |
| View board, run AI summary | ✓ | ✓ | ✓ |
| Add, edit, move, delete cards | ✓ | ✓ | |
| Add, rename, reorder lists | ✓ | ✓ | |
| Delete lists | ✓ | | |
| Rename / recolour / delete board | ✓ | | |
| Invite people and change roles | ✓ | | |

The table lives in one file, [`server/permissions.ts`](server/permissions.ts). The API calls `requireBoard(db, boardId, userId, action)` on every route, so hiding a button in the UI is only a convenience; a viewer sending a request by hand still gets a `403`. People who aren't on a board get a `404`, so they can't even learn it exists.

## How it's built

```
web/            React 19 + TypeScript + Vite + Tailwind CSS
  src/pages/    Sign-in, boards list, board
  src/components/BoardCanvas.tsx   drag and drop (dnd-kit), optimistic updates
  src/hooks/useBoard.ts            TanStack Query + live polling
server/         Express 5 API (TypeScript)
  app.ts        routes + validation (zod)
  db.ts         SQL schema, transactions, storage
  permissions.ts  RBAC matrix
  summary.ts    AI summary
api/index.ts    Vercel serverless entry for the API
tests/          Vitest + Supertest (22 tests)
```

**Database.** A relational schema (users, boards, board_members, lists, cards, activity) with foreign keys, `CHECK` constraints and indexes, running on SQLite through WebAssembly (sql.js). Every write runs in a SQL transaction.

**Hosting without a paid database.** The brief asks for a free host with no credit card, so the database file is saved to a private Vercel Blob object. Writes use optimistic concurrency: each save sends the ETag it started from, and if another server instance saved first, the write is thrown away, the latest data is reloaded and the change is replayed. A test runs two server instances writing at once and checks nothing is lost. Locally the same code saves to `data/atomicflow.sqlite`.

**Ordering.** Cards and lists store a floating-point `position`. Dropping a card between two others takes the midpoint, so a move updates one row. When the gap gets too small, that column is renumbered.

**AI summary.** The server first computes the facts from the database (pure function, unit tested). If an AI provider is configured (a free Google Gemini key in `GEMINI_API_KEY`, any OpenAI-compatible API via `AI_API_KEY` + `AI_BASE_URL`, or the Vercel AI Gateway), a model turns those facts into a short status update. It only ever sees the computed numbers, so it can't invent cards. Without a key, or if the model is slow, the same facts are written up by rules, and the panel says which one you're looking at.

## Run it locally

```bash
npm install
npm run dev        # API on :3001, app on :5173
npm test           # 22 API, permission and summary tests
```

Environment variables (production): `JWT_SECRET` (32+ characters), `BLOB_READ_WRITE_TOKEN` (set automatically when a Vercel Blob store is connected), optional `GEMINI_API_KEY` (or `AI_API_KEY` + `AI_BASE_URL`, or `AI_GATEWAY_API_KEY`) for the AI-written summary. The live demo currently runs the rule-based summary.

## What I'd improve next

1. **Postgres + WebSockets.** Move to Postgres (the schema is already relational, so it's mostly a driver change) and push changes over WebSockets instead of polling every 4 seconds.
2. **Invite links and email.** Invite people who don't have an account yet, with an emailed link.
3. **Richer cards.** Comments, checklists, attachments and card history.
4. **Undo.** Undo for deletes and moves using the activity log.
5. **End-to-end tests** with Playwright for drag and drop in a real browser.
