import express, { type NextFunction, type Request, type Response } from "express";
import cookieParser from "cookie-parser";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { Store, storageFromEnv, type Sql, type Storage } from "./db.js";
import { can, permissionsFor, type Action, type Role } from "./permissions.js";
import { DEMO_BOARD_ID, DEMO_USERS, seedDatabase, seedDemoBoard, seedStarterBoard } from "./seed.js";
import { computeFacts, writeAiSummary, writeRulesSummary, type BoardSummary } from "./summary.js";
import { clearSession, rateLimit, requireAuth, setSession } from "./auth.js";
import { HttpError, colorFor, forbidden, id, notFound, now, todayIn } from "./util.js";

/* ----------------------------------------------------------------------------
 * Row types and mappers (snake_case in SQL, camelCase in JSON)
 * -------------------------------------------------------------------------- */
type UserRow = { id: string; email: string; name: string; password_hash: string; color: string; is_demo: number };
type BoardRow = { id: string; name: string; color: string; is_demo: number; version: number; updated_at: string };
type ListRow = { id: string; board_id: string; title: string; is_done: number; position: number };
type CardRow = {
  id: string;
  board_id: string;
  list_id: string;
  title: string;
  description: string;
  priority: "low" | "medium" | "high";
  due_date: string | null;
  assignee_id: string | null;
  labels: string;
  position: number;
  updated_at: string;
};

const publicUser = (u: Pick<UserRow, "id" | "email" | "name" | "color" | "is_demo">) => ({ id: u.id, email: u.email, name: u.name, color: u.color, isDemo: !!u.is_demo });
const mapList = (l: ListRow) => ({ id: l.id, title: l.title, isDone: !!l.is_done, position: l.position });
const mapCard = (c: CardRow) => ({
  id: c.id,
  listId: c.list_id,
  title: c.title,
  description: c.description,
  priority: c.priority,
  dueDate: c.due_date,
  assigneeId: c.assignee_id,
  labels: JSON.parse(c.labels) as string[],
  position: c.position,
  updatedAt: c.updated_at,
});

/* ----------------------------------------------------------------------------
 * Validation
 * -------------------------------------------------------------------------- */
const email = z.string().trim().toLowerCase().email("Enter a valid email address.").max(120);
const password = z.string().min(8, "Use at least 8 characters.").max(100);
const name = z.string().trim().min(1, "Enter your name.").max(60);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Pick a colour.");
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a YYYY-MM-DD date.");
const labels = z.array(z.string().trim().min(1).max(20)).max(6);

const S = {
  signup: z.object({ name, email, password }),
  login: z.object({ email, password: z.string().min(1, "Enter your password.") }),
  demo: z.object({ role: z.enum(["owner", "member", "viewer"]) }),
  boardCreate: z.object({ name: z.string().trim().min(1, "Give the board a name.").max(80), color: color.optional() }),
  boardUpdate: z.object({ name: z.string().trim().min(1).max(80).optional(), color: color.optional() }),
  memberAdd: z.object({ email, role: z.enum(["owner", "member", "viewer"]) }),
  memberRole: z.object({ role: z.enum(["owner", "member", "viewer"]) }),
  listCreate: z.object({ title: z.string().trim().min(1, "Give the list a name.").max(60) }),
  listUpdate: z.object({ title: z.string().trim().min(1).max(60).optional(), isDone: z.boolean().optional() }),
  move: z.object({ index: z.number().int().min(0) }),
  cardCreate: z.object({
    title: z.string().trim().min(1, "Give the card a title.").max(140),
    description: z.string().max(4000).optional(),
    priority: z.enum(["low", "medium", "high"]).optional(),
    dueDate: isoDate.nullable().optional(),
    assigneeId: z.string().nullable().optional(),
    labels: labels.optional(),
  }),
  cardUpdate: z.object({
    title: z.string().trim().min(1).max(140).optional(),
    description: z.string().max(4000).optional(),
    priority: z.enum(["low", "medium", "high"]).optional(),
    dueDate: isoDate.nullable().optional(),
    assigneeId: z.string().nullable().optional(),
    labels: labels.optional(),
  }),
  cardMove: z.object({ listId: z.string(), index: z.number().int().min(0) }),
  summary: z.object({ today: isoDate.optional() }),
};

function parse<T extends z.ZodTypeAny>(schema: T, body: unknown): z.infer<T> {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw new HttpError(400, r.error.issues[0]?.message ?? "Invalid request.", "validation");
  return r.data;
}

/* ----------------------------------------------------------------------------
 * Domain helpers (all run inside a Store transaction)
 * -------------------------------------------------------------------------- */
function roleOf(db: Sql, boardId: string, userId: string): Role | null {
  return db.get<{ role: Role }>("SELECT role FROM board_members WHERE board_id = ? AND user_id = ?", [boardId, userId])?.role ?? null;
}

/** The single RBAC gate: loads the board and checks the caller's role allows `action`. 404 if not a member (no leaking). */
function requireBoard(db: Sql, boardId: string, userId: string, action: Action) {
  const board = db.get<BoardRow>("SELECT * FROM boards WHERE id = ?", [boardId]);
  const role = board ? roleOf(db, boardId, userId) : null;
  if (!board || !role) throw notFound("Board not found.");
  if (!can(role, action)) {
    throw forbidden(role === "viewer" ? "Viewers can look but not change anything. Ask the board owner for Member access." : "Only the board owner can do that.");
  }
  return { board, role };
}

function boardIdOfList(db: Sql, listId: string) {
  const row = db.get<{ board_id: string }>("SELECT board_id FROM lists WHERE id = ?", [listId]);
  if (!row) throw notFound("List not found.");
  return row.board_id;
}
function boardIdOfCard(db: Sql, cardId: string) {
  const row = db.get<{ board_id: string }>("SELECT board_id FROM cards WHERE id = ?", [cardId]);
  if (!row) throw notFound("Card not found.");
  return row.board_id;
}

function touch(db: Sql, boardId: string, userId: string | null, message?: string) {
  const ts = now();
  db.run("UPDATE boards SET version = version + 1, updated_at = ? WHERE id = ?", [ts, boardId]);
  if (message) db.run("INSERT INTO activity(board_id,user_id,message,created_at) VALUES (?,?,?,?)", [boardId, userId, message, ts]);
}

/**
 * Position for an item dropped at `index` among `siblings` (already sorted, without the moved item).
 * Uses gaps between floats so a move updates one row; renumbers the column when gaps get too small.
 */
function positionAt(db: Sql, table: "cards" | "lists", siblings: { id: string; position: number }[], index: number): number {
  const i = Math.min(index, siblings.length);
  const before = siblings[i - 1]?.position;
  const after = siblings[i]?.position;
  let pos = before === undefined && after === undefined ? 1024 : before === undefined ? after! - 1024 : after === undefined ? before + 1024 : (before + after) / 2;
  if (before !== undefined && after !== undefined && after - before < 1e-6) {
    siblings.forEach((s, k) => {
      const p = (k + 1 + (k >= i ? 1 : 0)) * 1024;
      db.run(`UPDATE ${table} SET position = ? WHERE id = ?`, [p, s.id]);
    });
    pos = (i + 1) * 1024;
  }
  return pos;
}

function assertAssignee(db: Sql, boardId: string, assigneeId: string | null | undefined) {
  if (assigneeId && !roleOf(db, boardId, assigneeId)) throw new HttpError(400, "The assignee must be a member of this board.", "validation");
}

function loadBoard(db: Sql, boardId: string, userId: string) {
  const { board, role } = requireBoard(db, boardId, userId, "board:read");
  const members = db
    .all<UserRow & { role: Role }>("SELECT u.id,u.email,u.name,u.color,u.is_demo,m.role FROM board_members m JOIN users u ON u.id = m.user_id WHERE m.board_id = ? ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'member' THEN 1 ELSE 2 END, u.name", [boardId])
    .map((m) => ({ ...publicUser(m), role: m.role }));
  const lists = db.all<ListRow>("SELECT * FROM lists WHERE board_id = ? ORDER BY position", [boardId]).map(mapList);
  const cards = db.all<CardRow>("SELECT * FROM cards WHERE board_id = ? ORDER BY position", [boardId]).map(mapCard);
  return {
    board: { id: board.id, name: board.name, color: board.color, isDemo: !!board.is_demo, version: board.version, updatedAt: board.updated_at },
    myRole: role,
    permissions: permissionsFor(role),
    members,
    lists,
    cards,
  };
}

/* ----------------------------------------------------------------------------
 * App
 * -------------------------------------------------------------------------- */
export function createApp(opts: { storage?: Storage } = {}) {
  const store = new Store(opts.storage ?? storageFromEnv(), seedDatabase);
  const summaryCache = new Map<string, BoardSummary>();
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", true);
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  const h = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);
  const me = (req: Request) => req.userId!;
  const authLimiter = rateLimit(30, 10 * 60 * 1000);

  app.get("/api/health", h(async (_req, res) => {
    const boards = await store.read((db) => db.get<{ n: number }>("SELECT count(*) AS n FROM boards")!.n);
    res.json({ ok: true, boards, storage: process.env.BLOB_READ_WRITE_TOKEN ? "vercel-blob" : "file" });
  }));

  /* ---------------- Auth ---------------- */
  app.post("/api/auth/signup", authLimiter, h(async (req, res) => {
    const body = parse(S.signup, req.body);
    const hash = await bcrypt.hash(body.password, 10);
    const user = await store.write((db) => {
      if (db.get("SELECT 1 FROM users WHERE email = ?", [body.email])) throw new HttpError(409, "An account with that email already exists. Sign in instead.", "conflict");
      const userId = id("usr");
      db.run("INSERT INTO users(id,email,name,password_hash,color,is_demo,created_at) VALUES (?,?,?,?,?,0,?)", [userId, body.email, body.name, hash, colorFor(body.email), now()]);
      seedStarterBoard(db, userId, body.name);
      return db.get<UserRow>("SELECT * FROM users WHERE id = ?", [userId])!;
    });
    setSession(res, user.id);
    res.status(201).json({ user: publicUser(user) });
  }));

  app.post("/api/auth/login", authLimiter, h(async (req, res) => {
    const body = parse(S.login, req.body);
    const user = await store.read((db) => db.get<UserRow>("SELECT * FROM users WHERE email = ?", [body.email]), { fresh: true });
    const ok = user && user.password_hash !== "!" && (await bcrypt.compare(body.password, user.password_hash));
    if (!user || !ok) throw new HttpError(401, "That email and password don't match.", "bad_credentials");
    setSession(res, user.id);
    res.json({ user: publicUser(user) });
  }));

  app.post("/api/auth/demo", authLimiter, h(async (req, res) => {
    const { role } = parse(S.demo, req.body);
    const demo = DEMO_USERS.find((u) => u.role === role)!;
    const user = await store.write((db) => {
      // Self-heal: if the shared demo board was somehow removed, recreate it.
      if (!db.get("SELECT 1 FROM boards WHERE id = ?", [DEMO_BOARD_ID])) seedDemoBoard(db);
      // Boards that visitors make with demo accounts are scratch space: clear them after a day.
      const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      db.run(
        `DELETE FROM boards WHERE id != ? AND created_at < ? AND created_by IN (${DEMO_USERS.map(() => "?").join(",")})`,
        [DEMO_BOARD_ID, cutoff, ...DEMO_USERS.map((u) => u.id)],
      );
      return db.get<UserRow>("SELECT * FROM users WHERE id = ?", [demo.id])!;
    });
    setSession(res, user.id);
    res.json({ user: publicUser(user) });
  }));

  app.post("/api/auth/logout", (_req, res) => {
    clearSession(res);
    res.json({ ok: true });
  });

  app.get("/api/auth/me", requireAuth, h(async (req, res) => {
    const user = await store.read((db) => db.get<UserRow>("SELECT * FROM users WHERE id = ?", [me(req)]));
    if (!user) {
      clearSession(res);
      throw new HttpError(401, "Please sign in.", "unauthenticated");
    }
    res.json({ user: publicUser(user) });
  }));

  /* ---------------- Boards ---------------- */
  app.get("/api/boards", requireAuth, h(async (req, res) => {
    const boards = await store.read((db) =>
      db.all(
        `SELECT b.id, b.name, b.color, b.is_demo AS isDemo, b.updated_at AS updatedAt, m.role,
                (SELECT count(*) FROM cards c WHERE c.board_id = b.id) AS cardCount,
                (SELECT count(*) FROM cards c JOIN lists l ON l.id = c.list_id WHERE c.board_id = b.id AND l.is_done = 1) AS doneCount,
                (SELECT count(*) FROM board_members x WHERE x.board_id = b.id) AS memberCount
         FROM boards b JOIN board_members m ON m.board_id = b.id AND m.user_id = ?
         ORDER BY b.is_demo DESC, b.updated_at DESC`,
        [me(req)],
      ),
      { fresh: true },
    );
    res.json({ boards: boards.map((b) => ({ ...b, isDemo: !!b.isDemo })) });
  }));

  app.post("/api/boards", requireAuth, h(async (req, res) => {
    const body = parse(S.boardCreate, req.body);
    const boardId = await store.write((db) => {
      const user = db.get<UserRow>("SELECT * FROM users WHERE id = ?", [me(req)]);
      if (!user) throw new HttpError(401, "Please sign in.", "unauthenticated");
      const ts = now();
      const bid = id("brd");
      db.run("INSERT INTO boards(id,name,color,is_demo,version,created_by,created_at,updated_at) VALUES (?,?,?,0,1,?,?,?)", [bid, body.name, body.color ?? "#6366f1", me(req), ts, ts]);
      db.run("INSERT INTO board_members(board_id,user_id,role,added_at) VALUES (?,?,'owner',?)", [bid, me(req), ts]);
      ["To do", "In progress", "Done"].forEach((t, i) =>
        db.run("INSERT INTO lists(id,board_id,title,is_done,position,created_at) VALUES (?,?,?,?,?,?)", [id("lst"), bid, t, t === "Done" ? 1 : 0, (i + 1) * 1024, ts]),
      );
      db.run("INSERT INTO activity(board_id,user_id,message,created_at) VALUES (?,?,?,?)", [bid, me(req), "created this board", ts]);
      return bid;
    });
    res.status(201).json({ id: boardId });
  }));

  app.get("/api/boards/:boardId", requireAuth, h(async (req, res) => {
    res.json(await store.read((db) => loadBoard(db, req.params.boardId as string, me(req)), { fresh: true }));
  }));

  /** Cheap endpoint the UI polls every few seconds; when the number changes, it refetches the board. */
  app.get("/api/boards/:boardId/version", requireAuth, h(async (req, res) => {
    const v = await store.read((db) => {
      const { board } = requireBoard(db, req.params.boardId as string, me(req), "board:read");
      const last = db.get<{ name: string; message: string }>(
        "SELECT u.name, a.message FROM activity a LEFT JOIN users u ON u.id = a.user_id WHERE a.board_id = ? ORDER BY a.id DESC LIMIT 1",
        [board.id],
      );
      return { version: board.version, lastActivity: last ? `${last.name ?? "Someone"} ${last.message}` : null };
    });
    res.json(v);
  }));

  app.patch("/api/boards/:boardId", requireAuth, h(async (req, res) => {
    const body = parse(S.boardUpdate, req.body);
    res.json(await store.write((db) => {
      const { board } = requireBoard(db, req.params.boardId as string, me(req), "board:update");
      if (body.name !== undefined) db.run("UPDATE boards SET name = ? WHERE id = ?", [body.name, board.id]);
      if (body.color !== undefined) db.run("UPDATE boards SET color = ? WHERE id = ?", [body.color, board.id]);
      touch(db, board.id, me(req), body.name && body.name !== board.name ? `renamed the board to "${body.name}"` : "updated board settings");
      return loadBoard(db, board.id, me(req));
    }));
  }));

  app.delete("/api/boards/:boardId", requireAuth, h(async (req, res) => {
    await store.write((db) => {
      const { board } = requireBoard(db, req.params.boardId as string, me(req), "board:delete");
      if (board.is_demo) throw forbidden("The shared demo board can't be deleted. Use Reset demo instead.");
      db.run("DELETE FROM boards WHERE id = ?", [board.id]);
    });
    res.status(204).end();
  }));

  app.post("/api/boards/:boardId/reset", requireAuth, h(async (req, res) => {
    const fresh = await store.write((db) => {
      const { board } = requireBoard(db, req.params.boardId as string, me(req), "board:reset");
      if (!board.is_demo) throw new HttpError(400, "Only the demo board can be reset.", "validation");
      seedDemoBoard(db);
      return loadBoard(db, board.id, me(req));
    });
    res.json(fresh);
  }));

  app.get("/api/boards/:boardId/activity", requireAuth, h(async (req, res) => {
    const items = await store.read((db) => {
      const { board } = requireBoard(db, req.params.boardId as string, me(req), "board:read");
      return db.all(
        "SELECT a.id, a.message, a.created_at AS createdAt, u.name AS userName, u.color AS userColor FROM activity a LEFT JOIN users u ON u.id = a.user_id WHERE a.board_id = ? ORDER BY a.id DESC LIMIT 50",
        [board.id],
      );
    }, { fresh: true });
    res.json({ items });
  }));

  /* ---------------- Members ---------------- */
  app.post("/api/boards/:boardId/members", requireAuth, h(async (req, res) => {
    const body = parse(S.memberAdd, req.body);
    res.status(201).json(await store.write((db) => {
      const { board } = requireBoard(db, req.params.boardId as string, me(req), "members:manage");
      if (board.is_demo) throw forbidden("The demo board's team is fixed. Create your own board to try sharing.");
      const user = db.get<UserRow>("SELECT * FROM users WHERE email = ?", [body.email]);
      if (!user) throw notFound("No AtomicFlow account uses that email yet. Ask them to sign up, then add them here.");
      if (roleOf(db, board.id, user.id)) throw new HttpError(409, `${user.name} is already on this board.`, "conflict");
      db.run("INSERT INTO board_members(board_id,user_id,role,added_at) VALUES (?,?,?,?)", [board.id, user.id, body.role, now()]);
      touch(db, board.id, me(req), `added ${user.name} as ${body.role}`);
      return loadBoard(db, board.id, me(req));
    }));
  }));

  app.patch("/api/boards/:boardId/members/:userId", requireAuth, h(async (req, res) => {
    const body = parse(S.memberRole, req.body);
    res.json(await store.write((db) => {
      const { board } = requireBoard(db, req.params.boardId as string, me(req), "members:manage");
      if (board.is_demo) throw forbidden("The demo board's team is fixed. Create your own board to try roles.");
      const target = req.params.userId as string;
      const current = roleOf(db, board.id, target);
      if (!current) throw notFound("That person isn't on this board.");
      const owners = db.get<{ n: number }>("SELECT count(*) AS n FROM board_members WHERE board_id = ? AND role = 'owner'", [board.id])!.n;
      if (current === "owner" && body.role !== "owner" && owners <= 1) throw new HttpError(400, "A board needs at least one owner. Make someone else owner first.", "last_owner");
      db.run("UPDATE board_members SET role = ? WHERE board_id = ? AND user_id = ?", [body.role, board.id, target]);
      const who = db.get<{ name: string }>("SELECT name FROM users WHERE id = ?", [target])!.name;
      touch(db, board.id, me(req), `changed ${who}'s role to ${body.role}`);
      return loadBoard(db, board.id, me(req));
    }));
  }));

  app.delete("/api/boards/:boardId/members/:userId", requireAuth, h(async (req, res) => {
    const target = req.params.userId as string;
    const leaving = target === me(req);
    await store.write((db) => {
      const { board } = requireBoard(db, req.params.boardId as string, me(req), leaving ? "board:read" : "members:manage");
      if (board.is_demo) throw forbidden("The demo board's team is fixed.");
      const current = roleOf(db, board.id, target);
      if (!current) throw notFound("That person isn't on this board.");
      const owners = db.get<{ n: number }>("SELECT count(*) AS n FROM board_members WHERE board_id = ? AND role = 'owner'", [board.id])!.n;
      if (current === "owner" && owners <= 1) throw new HttpError(400, "A board needs at least one owner. Make someone else owner first.", "last_owner");
      const who = db.get<{ name: string }>("SELECT name FROM users WHERE id = ?", [target])!.name;
      db.run("DELETE FROM board_members WHERE board_id = ? AND user_id = ?", [board.id, target]);
      db.run("UPDATE cards SET assignee_id = NULL WHERE board_id = ? AND assignee_id = ?", [board.id, target]);
      touch(db, board.id, me(req), leaving ? "left the board" : `removed ${who}`);
    });
    res.status(204).end();
  }));

  /* ---------------- Lists ---------------- */
  app.post("/api/boards/:boardId/lists", requireAuth, h(async (req, res) => {
    const body = parse(S.listCreate, req.body);
    res.status(201).json(await store.write((db) => {
      const { board } = requireBoard(db, req.params.boardId as string, me(req), "list:create");
      const count = db.get<{ n: number }>("SELECT count(*) AS n FROM lists WHERE board_id = ?", [board.id])!.n;
      if (count >= 20) throw new HttpError(400, "A board can have up to 20 lists.", "limit");
      const max = db.get<{ p: number | null }>("SELECT max(position) AS p FROM lists WHERE board_id = ?", [board.id])!.p ?? 0;
      const listId = id("lst");
      db.run("INSERT INTO lists(id,board_id,title,is_done,position,created_at) VALUES (?,?,?,0,?,?)", [listId, board.id, body.title, max + 1024, now()]);
      touch(db, board.id, me(req), `added the list "${body.title}"`);
      return mapList(db.get<ListRow>("SELECT * FROM lists WHERE id = ?", [listId])!);
    }));
  }));

  app.patch("/api/lists/:listId", requireAuth, h(async (req, res) => {
    const body = parse(S.listUpdate, req.body);
    res.json(await store.write((db) => {
      const boardId = boardIdOfList(db, req.params.listId as string);
      requireBoard(db, boardId, me(req), "list:update");
      const list = db.get<ListRow>("SELECT * FROM lists WHERE id = ?", [req.params.listId])!;
      if (body.title !== undefined) db.run("UPDATE lists SET title = ? WHERE id = ?", [body.title, list.id]);
      if (body.isDone !== undefined) db.run("UPDATE lists SET is_done = ? WHERE id = ?", [body.isDone ? 1 : 0, list.id]);
      const msg = body.title !== undefined && body.title !== list.title ? `renamed the list "${list.title}" to "${body.title}"` : body.isDone !== undefined ? `marked "${list.title}" as ${body.isDone ? "a done column" : "an open column"}` : undefined;
      touch(db, boardId, me(req), msg);
      return mapList(db.get<ListRow>("SELECT * FROM lists WHERE id = ?", [list.id])!);
    }));
  }));

  app.post("/api/lists/:listId/move", requireAuth, h(async (req, res) => {
    const { index } = parse(S.move, req.body);
    res.json(await store.write((db) => {
      const boardId = boardIdOfList(db, req.params.listId as string);
      requireBoard(db, boardId, me(req), "list:move");
      const siblings = db.all<ListRow>("SELECT * FROM lists WHERE board_id = ? AND id != ? ORDER BY position", [boardId, req.params.listId]);
      const pos = positionAt(db, "lists", siblings, index);
      db.run("UPDATE lists SET position = ? WHERE id = ?", [pos, req.params.listId]);
      touch(db, boardId, me(req));
      return mapList(db.get<ListRow>("SELECT * FROM lists WHERE id = ?", [req.params.listId])!);
    }));
  }));

  app.delete("/api/lists/:listId", requireAuth, h(async (req, res) => {
    await store.write((db) => {
      const boardId = boardIdOfList(db, req.params.listId as string);
      requireBoard(db, boardId, me(req), "list:delete");
      const list = db.get<ListRow>("SELECT * FROM lists WHERE id = ?", [req.params.listId])!;
      const n = db.get<{ n: number }>("SELECT count(*) AS n FROM cards WHERE list_id = ?", [list.id])!.n;
      db.run("DELETE FROM lists WHERE id = ?", [list.id]);
      touch(db, boardId, me(req), `deleted the list "${list.title}"${n ? ` and its ${n} card${n === 1 ? "" : "s"}` : ""}`);
    });
    res.status(204).end();
  }));

  /* ---------------- Cards ---------------- */
  app.post("/api/lists/:listId/cards", requireAuth, h(async (req, res) => {
    const body = parse(S.cardCreate, req.body);
    res.status(201).json(await store.write((db) => {
      const boardId = boardIdOfList(db, req.params.listId as string);
      requireBoard(db, boardId, me(req), "card:create");
      assertAssignee(db, boardId, body.assigneeId);
      const count = db.get<{ n: number }>("SELECT count(*) AS n FROM cards WHERE board_id = ?", [boardId])!.n;
      if (count >= 500) throw new HttpError(400, "A board can have up to 500 cards.", "limit");
      const max = db.get<{ p: number | null }>("SELECT max(position) AS p FROM cards WHERE list_id = ?", [req.params.listId])!.p ?? 0;
      const ts = now();
      const cardId = id("crd");
      db.run(
        `INSERT INTO cards(id,board_id,list_id,title,description,priority,due_date,assignee_id,labels,position,created_by,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [cardId, boardId, req.params.listId, body.title, body.description ?? "", body.priority ?? "medium", body.dueDate ?? null, body.assigneeId ?? null, JSON.stringify(body.labels ?? []), max + 1024, me(req), ts, ts],
      );
      const list = db.get<ListRow>("SELECT * FROM lists WHERE id = ?", [req.params.listId])!;
      touch(db, boardId, me(req), `added "${body.title}" to ${list.title}`);
      return mapCard(db.get<CardRow>("SELECT * FROM cards WHERE id = ?", [cardId])!);
    }));
  }));

  app.patch("/api/cards/:cardId", requireAuth, h(async (req, res) => {
    const body = parse(S.cardUpdate, req.body);
    res.json(await store.write((db) => {
      const boardId = boardIdOfCard(db, req.params.cardId as string);
      requireBoard(db, boardId, me(req), "card:update");
      assertAssignee(db, boardId, body.assigneeId);
      const card = db.get<CardRow>("SELECT * FROM cards WHERE id = ?", [req.params.cardId])!;
      const next = {
        title: body.title ?? card.title,
        description: body.description ?? card.description,
        priority: body.priority ?? card.priority,
        due_date: body.dueDate !== undefined ? body.dueDate : card.due_date,
        assignee_id: body.assigneeId !== undefined ? body.assigneeId : card.assignee_id,
        labels: body.labels ? JSON.stringify(body.labels) : card.labels,
      };
      db.run("UPDATE cards SET title=?, description=?, priority=?, due_date=?, assignee_id=?, labels=?, updated_at=? WHERE id = ?", [
        next.title,
        next.description,
        next.priority,
        next.due_date,
        next.assignee_id,
        next.labels,
        now(),
        card.id,
      ]);
      touch(db, boardId, me(req), `updated "${next.title}"`);
      return mapCard(db.get<CardRow>("SELECT * FROM cards WHERE id = ?", [card.id])!);
    }));
  }));

  app.post("/api/cards/:cardId/move", requireAuth, h(async (req, res) => {
    const body = parse(S.cardMove, req.body);
    res.json(await store.write((db) => {
      const boardId = boardIdOfCard(db, req.params.cardId as string);
      requireBoard(db, boardId, me(req), "card:move");
      const target = db.get<ListRow>("SELECT * FROM lists WHERE id = ?", [body.listId]);
      if (!target || target.board_id !== boardId) throw new HttpError(400, "Cards can only move between lists on the same board.", "validation");
      const card = db.get<CardRow>("SELECT * FROM cards WHERE id = ?", [req.params.cardId])!;
      const from = db.get<ListRow>("SELECT * FROM lists WHERE id = ?", [card.list_id])!;
      const siblings = db.all<CardRow>("SELECT * FROM cards WHERE list_id = ? AND id != ? ORDER BY position", [target.id, card.id]);
      const pos = positionAt(db, "cards", siblings, body.index);
      db.run("UPDATE cards SET list_id = ?, position = ?, updated_at = ? WHERE id = ?", [target.id, pos, now(), card.id]);
      touch(db, boardId, me(req), from.id !== target.id ? `moved "${card.title}" from ${from.title} to ${target.title}` : undefined);
      return mapCard(db.get<CardRow>("SELECT * FROM cards WHERE id = ?", [card.id])!);
    }));
  }));

  app.delete("/api/cards/:cardId", requireAuth, h(async (req, res) => {
    await store.write((db) => {
      const boardId = boardIdOfCard(db, req.params.cardId as string);
      requireBoard(db, boardId, me(req), "card:delete");
      const card = db.get<CardRow>("SELECT * FROM cards WHERE id = ?", [req.params.cardId])!;
      db.run("DELETE FROM cards WHERE id = ?", [card.id]);
      touch(db, boardId, me(req), `deleted "${card.title}"`);
    });
    res.status(204).end();
  }));

  /* ---------------- AI summary ---------------- */
  app.post("/api/boards/:boardId/summary", requireAuth, h(async (req, res) => {
    const { today = todayIn() } = parse(S.summary, req.body);
    const facts = await store.read((db) => {
      const { board } = requireBoard(db, req.params.boardId as string, me(req), "board:summary");
      const lists = db.all<ListRow>("SELECT * FROM lists WHERE board_id = ? ORDER BY position", [board.id]);
      const cards = db.all<CardRow & { list_title: string; list_done: number; assignee_name: string | null }>(
        `SELECT c.*, l.title AS list_title, l.is_done AS list_done, u.name AS assignee_name
         FROM cards c JOIN lists l ON l.id = c.list_id LEFT JOIN users u ON u.id = c.assignee_id WHERE c.board_id = ?`,
        [board.id],
      );
      // Fall back to the list name when no list is marked as "done".
      const anyDone = lists.some((l) => l.is_done);
      const isDone = (l: { is_done: number; title: string }) => (anyDone ? !!l.is_done : /^(done|complete|completed|shipped)$/i.test(l.title.trim()));
      return {
        key: `${board.id}:${board.version}:${today}`,
        facts: computeFacts(
          board.name,
          cards.map((c) => ({ id: c.id, title: c.title, priority: c.priority, dueDate: c.due_date, assigneeName: c.assignee_name, listTitle: c.list_title, listDone: isDone({ is_done: c.list_done, title: c.list_title }) })),
          lists.map((l) => ({ title: l.title, isDone: isDone(l) })),
          today,
        ),
      };
    });
    const cached = summaryCache.get(facts.key);
    if (cached) return res.json(cached);
    const oidc = req.headers["x-vercel-oidc-token"];
    const ai = await writeAiSummary(facts.facts, typeof oidc === "string" ? oidc : undefined);
    const text = ai ?? writeRulesSummary(facts.facts);
    const summary: BoardSummary = { ...facts.facts, ...text, source: ai ? "ai" : "rules", model: ai?.model, generatedAt: now() };
    if (summaryCache.size > 200) summaryCache.clear();
    summaryCache.set(facts.key, summary);
    res.json(summary);
  }));

  /* ---------------- Errors ---------------- */
  app.use("/api", (_req, _res, next) => next(notFound("No such API route.")));
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: { message: err.message, code: err.code } });
    if (err && typeof err === "object" && "type" in err && (err as { type: string }).type === "entity.parse.failed") {
      return res.status(400).json({ error: { message: "Invalid JSON.", code: "validation" } });
    }
    console.error(err);
    res.status(500).json({ error: { message: "Something went wrong on our side. Please try again.", code: "server_error" } });
  });

  return app;
}
