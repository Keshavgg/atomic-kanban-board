import type { Sql } from "./db.js";
import { addDays, id, now, todayIn } from "./util.js";
import type { Role } from "./permissions.js";

/** Demo accounts. They sign in with one click and cannot sign in with a password ("!" never matches a bcrypt hash). */
export const DEMO_USERS: { id: string; name: string; email: string; role: Role; color: string }[] = [
  { id: "usr_demo_owner", name: "Aarav Mehta", email: "owner@atomicflow.demo", role: "owner", color: "#6366f1" },
  { id: "usr_demo_member", name: "Riya Sharma", email: "member@atomicflow.demo", role: "member", color: "#0ea5e9" },
  { id: "usr_demo_viewer", name: "Dev Patel", email: "viewer@atomicflow.demo", role: "viewer", color: "#f59e0b" },
  { id: "usr_demo_ananya", name: "Ananya Rao", email: "ananya@atomicflow.demo", role: "member", color: "#ec4899" },
];
export const DEMO_BOARD_ID = "brd_demo_launch";

export function seedDatabase(db: Sql) {
  const ts = now();
  for (const u of DEMO_USERS) {
    db.run(
      "INSERT OR IGNORE INTO users(id,email,name,password_hash,color,is_demo,created_at) VALUES (?,?,?,?,?,1,?)",
      [u.id, u.email, u.name, "!", u.color, ts],
    );
  }
  seedDemoBoard(db);
}

type SeedCard = {
  title: string;
  description?: string;
  priority: "low" | "medium" | "high";
  due?: number; // days from today
  assignee?: string;
  labels?: string[];
};

/** (Re)creates the shared demo board with dates relative to today, so "overdue" always means something. */
export function seedDemoBoard(db: Sql) {
  const ts = now();
  const today = todayIn();
  db.run("DELETE FROM boards WHERE id = ?", [DEMO_BOARD_ID]);
  db.run(
    "INSERT INTO boards(id,name,color,is_demo,version,created_by,created_at,updated_at) VALUES (?,?,?,1,1,?,?,?)",
    [DEMO_BOARD_ID, "Product Launch Q1", "#6366f1", "usr_demo_owner", ts, ts],
  );
  for (const u of DEMO_USERS) {
    db.run("INSERT INTO board_members(board_id,user_id,role,added_at) VALUES (?,?,?,?)", [DEMO_BOARD_ID, u.id, u.role, ts]);
  }
  const lists: { title: string; done?: boolean; cards: SeedCard[] }[] = [
    {
      title: "Backlog",
      cards: [
        { title: "Webhook retry queue", description: "Exponential backoff with a dead-letter queue and alerts for failed callbacks.", priority: "medium", due: 6, assignee: "usr_demo_owner", labels: ["backend", "infra"] },
        { title: "Write API rate-limit docs", description: "Document burst limits and the Retry-After header on 429 responses.", priority: "low", due: 10, assignee: "usr_demo_member", labels: ["docs"] },
        { title: "Usage-based billing research", priority: "low", labels: ["research"] },
      ],
    },
    {
      title: "In Progress",
      cards: [
        { title: "Fix OAuth callback race", description: "Wait for the session to resolve before mounting the first route.", priority: "high", due: -1, assignee: "usr_demo_owner", labels: ["auth", "bug"] },
        { title: "Cut KV-cache memory for 4k prompts", description: "Benchmark fp8 quantisation against the current fp16 baseline.", priority: "high", due: 2, assignee: "usr_demo_ananya", labels: ["ai", "perf"] },
        { title: "Mobile layout for the board", description: "44px touch targets and horizontal snap scrolling.", priority: "medium", due: 4, assignee: "usr_demo_member", labels: ["ui"] },
        { title: "Onboarding checklist copy", priority: "low", due: 3, labels: ["ui", "docs"] },
      ],
    },
    {
      title: "In Review",
      cards: [
        { title: "Role-based access middleware", description: "Owner / member / viewer enforced on every write route.", priority: "high", due: 1, assignee: "usr_demo_owner", labels: ["security"] },
        { title: "Board activity feed", priority: "medium", due: -2, assignee: "usr_demo_ananya", labels: ["backend"] },
      ],
    },
    {
      title: "Done",
      done: true,
      cards: [
        { title: "Postgres-ready schema design", priority: "medium", due: -4, assignee: "usr_demo_ananya", labels: ["backend"] },
        { title: "Design system tokens", priority: "low", due: -6, assignee: "usr_demo_member", labels: ["ui"] },
        { title: "CI pipeline with tests", priority: "medium", due: -3, assignee: "usr_demo_owner", labels: ["infra"] },
      ],
    },
  ];
  lists.forEach((l, li) => {
    const listId = `lst_demo_${li}`;
    db.run("INSERT INTO lists(id,board_id,title,is_done,position,created_at) VALUES (?,?,?,?,?,?)", [listId, DEMO_BOARD_ID, l.title, l.done ? 1 : 0, (li + 1) * 1024, ts]);
    l.cards.forEach((c, ci) => {
      db.run(
        `INSERT INTO cards(id,board_id,list_id,title,description,priority,due_date,assignee_id,labels,position,created_by,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id("crd"), DEMO_BOARD_ID, listId, c.title, c.description ?? "", c.priority, c.due === undefined ? null : addDays(today, c.due), c.assignee ?? null, JSON.stringify(c.labels ?? []), (ci + 1) * 1024, "usr_demo_owner", ts, ts],
      );
    });
  });
  db.run("INSERT INTO activity(board_id,user_id,message,created_at) VALUES (?,?,?,?)", [DEMO_BOARD_ID, "usr_demo_owner", "reset the demo board", ts]);
}

/** Every new account gets a small board so the first screen is never empty. */
export function seedStarterBoard(db: Sql, userId: string, name: string) {
  const ts = now();
  const today = todayIn();
  const boardId = id("brd");
  db.run("INSERT INTO boards(id,name,color,is_demo,version,created_by,created_at,updated_at) VALUES (?,?,?,0,1,?,?,?)", [boardId, `${name.split(" ")[0]}'s first board`, "#0ea5e9", userId, ts, ts]);
  db.run("INSERT INTO board_members(board_id,user_id,role,added_at) VALUES (?,?,?,?)", [boardId, userId, "owner", ts]);
  const titles = ["To do", "Doing", "Done"];
  const listIds = titles.map((t, i) => {
    const lid = id("lst");
    db.run("INSERT INTO lists(id,board_id,title,is_done,position,created_at) VALUES (?,?,?,?,?,?)", [lid, boardId, t, t === "Done" ? 1 : 0, (i + 1) * 1024, ts]);
    return lid;
  });
  const cards: [number, string, string, "low" | "medium" | "high", number | null][] = [
    [0, "Drag me to Doing", "Cards move between lists by drag and drop, and the order is saved.", "medium", 2],
    [0, "Invite a teammate", "Open Share, add someone by email and pick Owner, Member or Viewer.", "high", 1],
    [1, "Try the AI board summary", "Click AI summary in the top bar for progress, risks and next steps.", "low", null],
  ];
  cards.forEach(([li, title, desc, pr, due], i) => {
    db.run(
      `INSERT INTO cards(id,board_id,list_id,title,description,priority,due_date,assignee_id,labels,position,created_by,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id("crd"), boardId, listIds[li], title, desc, pr, due === null ? null : addDays(today, due), userId, '["getting started"]', (i + 1) * 1024, userId, ts, ts],
    );
  });
  db.run("INSERT INTO activity(board_id,user_id,message,created_at) VALUES (?,?,?,?)", [boardId, userId, "created this board", ts]);
  return boardId;
}
