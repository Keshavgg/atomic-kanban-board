import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "../server/app.js";
import { MemoryStorage } from "../server/db.js";

let app: ReturnType<typeof createApp>;
let storage: MemoryStorage;
beforeEach(() => {
  storage = new MemoryStorage();
  app = createApp({ storage });
});

async function signup(nameStr: string, emailStr: string) {
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/signup").send({ name: nameStr, email: emailStr, password: "password123" });
  expect(res.status).toBe(201);
  return { agent, user: res.body.user };
}
async function demo(role: "owner" | "member" | "viewer") {
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/demo").send({ role });
  expect(res.status).toBe(200);
  return agent;
}

describe("auth", () => {
  it("signs up, reads /me, logs out, logs back in", async () => {
    const { agent, user } = await signup("Keshav", "k@example.com");
    expect(user.email).toBe("k@example.com");
    expect((await agent.get("/api/auth/me")).body.user.name).toBe("Keshav");
    await agent.post("/api/auth/logout");
    expect((await agent.get("/api/auth/me")).status).toBe(401);
    expect((await agent.post("/api/auth/login").send({ email: "k@example.com", password: "wrong-pass" })).status).toBe(401);
    expect((await agent.post("/api/auth/login").send({ email: "K@Example.com", password: "password123" })).status).toBe(200);
  });

  it("rejects duplicate emails and weak passwords", async () => {
    await signup("A", "a@example.com");
    expect((await request(app).post("/api/auth/signup").send({ name: "B", email: "a@example.com", password: "password123" })).status).toBe(409);
    const weak = await request(app).post("/api/auth/signup").send({ name: "B", email: "b@example.com", password: "short" });
    expect(weak.status).toBe(400);
    expect(weak.body.error.message).toMatch(/8 characters/);
  });

  it("demo accounts can't sign in with a password", async () => {
    expect((await request(app).post("/api/auth/login").send({ email: "owner@atomicflow.demo", password: "!" })).status).toBe(401);
  });

  it("blocks API calls without a session", async () => {
    expect((await request(app).get("/api/boards")).status).toBe(401);
  });
});

describe("boards, lists and cards", () => {
  it("new users get a starter board they own", async () => {
    const { agent } = await signup("Keshav", "k@example.com");
    const boards = (await agent.get("/api/boards")).body.boards;
    expect(boards).toHaveLength(1);
    expect(boards[0].role).toBe("owner");
    const board = (await agent.get(`/api/boards/${boards[0].id}`)).body;
    expect(board.lists.map((l: { title: string }) => l.title)).toEqual(["To do", "Doing", "Done"]);
    expect(board.cards.length).toBe(3);
  });

  it("full CRUD and drag-drop ordering is persisted", async () => {
    const { agent } = await signup("Keshav", "k@example.com");
    const created = await agent.post("/api/boards").send({ name: "Sprint 1" });
    const boardId = created.body.id;
    let board = (await agent.get(`/api/boards/${boardId}`)).body;
    const [todo, doing] = board.lists;

    const a = (await agent.post(`/api/lists/${todo.id}/cards`).send({ title: "A", priority: "high", labels: ["api"] })).body;
    const b = (await agent.post(`/api/lists/${todo.id}/cards`).send({ title: "B" })).body;
    const c = (await agent.post(`/api/lists/${todo.id}/cards`).send({ title: "C", dueDate: "2030-01-01" })).body;
    expect(a.priority).toBe("high");

    // reorder within the list: C to the top
    await agent.post(`/api/cards/${c.id}/move`).send({ listId: todo.id, index: 0 });
    // move B to the other list
    await agent.post(`/api/cards/${b.id}/move`).send({ listId: doing.id, index: 0 });

    board = (await agent.get(`/api/boards/${boardId}`)).body;
    const titlesIn = (listId: string) => board.cards.filter((x: { listId: string }) => x.listId === listId).sort((x: { position: number }, y: { position: number }) => x.position - y.position).map((x: { title: string }) => x.title);
    expect(titlesIn(todo.id)).toEqual(["C", "A"]);
    expect(titlesIn(doing.id)).toEqual(["B"]);

    const edited = await agent.patch(`/api/cards/${a.id}`).send({ title: "A2", description: "notes", dueDate: null });
    expect(edited.body.title).toBe("A2");
    expect(edited.body.dueDate).toBeNull();

    expect((await agent.delete(`/api/cards/${a.id}`)).status).toBe(204);
    const renamed = await agent.patch(`/api/lists/${doing.id}`).send({ title: "Doing now" });
    expect(renamed.body.title).toBe("Doing now");

    // move list to the front
    await agent.post(`/api/lists/${doing.id}/move`).send({ index: 0 });
    board = (await agent.get(`/api/boards/${boardId}`)).body;
    expect(board.lists[0].title).toBe("Doing now");

    // version increments so other clients notice changes
    const v = (await agent.get(`/api/boards/${boardId}/version`)).body;
    expect(v.version).toBeGreaterThan(5);
    expect(v.lastActivity).toMatch(/Keshav/);
  });

  it("many moves into the same gap stay ordered (renumbering)", async () => {
    const { agent } = await signup("K", "k@example.com");
    const boardId = (await agent.post("/api/boards").send({ name: "B" })).body.id;
    const list = (await agent.get(`/api/boards/${boardId}`)).body.lists[0];
    const ids: string[] = [];
    for (const t of ["1", "2", "3"]) ids.push((await agent.post(`/api/lists/${list.id}/cards`).send({ title: t })).body.id);
    // repeatedly move the last card into index 1 (between first two)
    for (let i = 0; i < 60; i++) {
      const board = (await agent.get(`/api/boards/${boardId}`)).body;
      const order = board.cards.sort((x: { position: number }, y: { position: number }) => x.position - y.position);
      await agent.post(`/api/cards/${order[order.length - 1].id}/move`).send({ listId: list.id, index: 1 });
    }
    const board = (await agent.get(`/api/boards/${boardId}`)).body;
    const positions = board.cards.map((x: { position: number }) => x.position);
    expect(new Set(positions).size).toBe(3);
  });

  it("can't move a card to a list on another board", async () => {
    const { agent } = await signup("K", "k@example.com");
    const b1 = (await agent.post("/api/boards").send({ name: "One" })).body.id;
    const b2 = (await agent.post("/api/boards").send({ name: "Two" })).body.id;
    const l1 = (await agent.get(`/api/boards/${b1}`)).body.lists[0];
    const l2 = (await agent.get(`/api/boards/${b2}`)).body.lists[0];
    const card = (await agent.post(`/api/lists/${l1.id}/cards`).send({ title: "x" })).body;
    expect((await agent.post(`/api/cards/${card.id}/move`).send({ listId: l2.id, index: 0 })).status).toBe(400);
  });
});

describe("role-based access control (enforced on the server)", () => {
  async function teamBoard() {
    const owner = await signup("Olivia Owner", "owner@example.com");
    const member = await signup("Mo Member", "member@example.com");
    const viewer = await signup("Vic Viewer", "viewer@example.com");
    const outsider = await signup("Oscar Out", "out@example.com");
    const boardId = (await owner.agent.post("/api/boards").send({ name: "Team" })).body.id;
    expect((await owner.agent.post(`/api/boards/${boardId}/members`).send({ email: "member@example.com", role: "member" })).status).toBe(201);
    expect((await owner.agent.post(`/api/boards/${boardId}/members`).send({ email: "viewer@example.com", role: "viewer" })).status).toBe(201);
    const board = (await owner.agent.get(`/api/boards/${boardId}`)).body;
    const card = (await owner.agent.post(`/api/lists/${board.lists[0].id}/cards`).send({ title: "Shared card" })).body;
    return { owner, member, viewer, outsider, boardId, board, card };
  }

  it("viewer can read and summarise but every write is 403", async () => {
    const t = await teamBoard();
    const v = t.viewer.agent;
    const board = await v.get(`/api/boards/${t.boardId}`);
    expect(board.status).toBe(200);
    expect(board.body.myRole).toBe("viewer");
    expect(board.body.permissions).not.toContain("card:move");
    expect((await v.post(`/api/boards/${t.boardId}/summary`).send({})).status).toBe(200);

    const writes = [
      v.post(`/api/lists/${t.board.lists[0].id}/cards`).send({ title: "nope" }),
      v.patch(`/api/cards/${t.card.id}`).send({ title: "nope" }),
      v.post(`/api/cards/${t.card.id}/move`).send({ listId: t.board.lists[1].id, index: 0 }),
      v.delete(`/api/cards/${t.card.id}`),
      v.post(`/api/boards/${t.boardId}/lists`).send({ title: "nope" }),
      v.patch(`/api/lists/${t.board.lists[0].id}`).send({ title: "nope" }),
      v.delete(`/api/lists/${t.board.lists[0].id}`),
      v.patch(`/api/boards/${t.boardId}`).send({ name: "nope" }),
      v.delete(`/api/boards/${t.boardId}`),
      v.post(`/api/boards/${t.boardId}/members`).send({ email: "out@example.com", role: "member" }),
    ];
    for (const r of await Promise.all(writes)) expect(r.status).toBe(403);
  });

  it("member edits cards and lists but can't delete lists, the board or manage people", async () => {
    const t = await teamBoard();
    const m = t.member.agent;
    expect((await m.post(`/api/lists/${t.board.lists[0].id}/cards`).send({ title: "by member" })).status).toBe(201);
    expect((await m.post(`/api/cards/${t.card.id}/move`).send({ listId: t.board.lists[1].id, index: 0 })).status).toBe(200);
    expect((await m.post(`/api/boards/${t.boardId}/lists`).send({ title: "QA" })).status).toBe(201);
    expect((await m.delete(`/api/lists/${t.board.lists[0].id}`)).status).toBe(403);
    expect((await m.delete(`/api/boards/${t.boardId}`)).status).toBe(403);
    expect((await m.patch(`/api/boards/${t.boardId}`).send({ name: "x" })).status).toBe(403);
    expect((await m.post(`/api/boards/${t.boardId}/members`).send({ email: "out@example.com", role: "viewer" })).status).toBe(403);
  });

  it("outsiders get 404, not a hint that the board exists", async () => {
    const t = await teamBoard();
    expect((await t.outsider.agent.get(`/api/boards/${t.boardId}`)).status).toBe(404);
    expect((await t.outsider.agent.patch(`/api/cards/${t.card.id}`).send({ title: "x" })).status).toBe(404);
  });

  it("owner changes roles, can't remove the last owner, and assignees must be members", async () => {
    const t = await teamBoard();
    const memberId = t.board.members.find((x: { email: string }) => x.email === "member@example.com").id;
    const ownerId = t.board.members.find((x: { email: string }) => x.email === "owner@example.com").id;
    const outsiderId = t.outsider.user.id;

    expect((await t.owner.agent.patch(`/api/boards/${t.boardId}/members/${memberId}`).send({ role: "viewer" })).status).toBe(200);
    expect((await t.member.agent.post(`/api/lists/${t.board.lists[0].id}/cards`).send({ title: "now viewer" })).status).toBe(403);

    expect((await t.owner.agent.patch(`/api/boards/${t.boardId}/members/${ownerId}`).send({ role: "member" })).status).toBe(400);
    expect((await t.owner.agent.delete(`/api/boards/${t.boardId}/members/${ownerId}`)).status).toBe(400);

    expect((await t.owner.agent.patch(`/api/cards/${t.card.id}`).send({ assigneeId: outsiderId })).status).toBe(400);
    expect((await t.owner.agent.patch(`/api/cards/${t.card.id}`).send({ assigneeId: ownerId })).status).toBe(200);

    // viewer can leave by themselves
    const viewerId = t.board.members.find((x: { email: string }) => x.email === "viewer@example.com").id;
    expect((await t.viewer.agent.delete(`/api/boards/${t.boardId}/members/${viewerId}`)).status).toBe(204);
    expect((await t.viewer.agent.get(`/api/boards/${t.boardId}`)).status).toBe(404);
  });
});

describe("shared demo board", () => {
  it("one-click demo roles share one board with the right roles", async () => {
    const owner = await demo("owner");
    const viewer = await demo("viewer");
    const boards = (await owner.get("/api/boards")).body.boards;
    expect(boards[0].isDemo).toBe(true);
    const board = (await viewer.get(`/api/boards/${boards[0].id}`)).body;
    expect(board.myRole).toBe("viewer");
    expect(board.members).toHaveLength(4);
  });

  it("demo board can't be deleted or have its team changed, but the owner can reset it", async () => {
    const owner = await demo("owner");
    const member = await demo("member");
    const boardId = (await owner.get("/api/boards")).body.boards[0].id;
    expect((await owner.delete(`/api/boards/${boardId}`)).status).toBe(403);
    expect((await owner.post(`/api/boards/${boardId}/members`).send({ email: "x@example.com", role: "viewer" })).status).toBe(403);
    // Demo owners can make scratch boards and share them with the other demo accounts.
    const scratch = (await owner.post("/api/boards").send({ name: "Scratch" })).body.id;
    expect((await owner.post(`/api/boards/${scratch}/members`).send({ email: "viewer@atomicflow.demo", role: "viewer" })).status).toBe(201);
    const viewer = await demo("viewer");
    expect((await viewer.get(`/api/boards/${scratch}`)).body.myRole).toBe("viewer");

    const list = (await member.get(`/api/boards/${boardId}`)).body.lists[0];
    await member.delete(`/api/cards/${(await member.get(`/api/boards/${boardId}`)).body.cards[0].id}`);
    expect((await member.post(`/api/boards/${boardId}/reset`)).status).toBe(403);
    expect((await owner.post(`/api/boards/${boardId}/reset`)).status).toBe(200);
    const after = (await owner.get(`/api/boards/${boardId}`)).body;
    expect(after.cards.length).toBe(12);
    expect(after.lists[0].title).toBe(list.title);
  });
});

describe("AI summary endpoint", () => {
  it("returns computed facts and a written summary (rule-based without AI credentials)", async () => {
    const owner = await demo("owner");
    const boardId = (await owner.get("/api/boards")).body.boards[0].id;
    const res = await owner.post(`/api/boards/${boardId}/summary`).send({});
    expect(res.status).toBe(200);
    expect(res.body.source).toBe("rules");
    expect(res.body.stats.total).toBe(12);
    expect(res.body.stats.done).toBe(3);
    expect(res.body.stats.completion).toBe(25);
    expect(res.body.stats.overdue).toBe(2);
    expect(res.body.health).toBe("off_track");
    expect(res.body.headline).toMatch(/off track/);
    expect(res.body.actions.length).toBeGreaterThan(0);
  });
});

describe("storage", () => {
  it("survives a cold start: a new server instance reads the saved database", async () => {
    const { agent } = await signup("K", "k@example.com");
    const boardId = (await agent.post("/api/boards").send({ name: "Persisted" })).body.id;
    const app2 = createApp({ storage });
    const res = await request(app2).post("/api/auth/login").send({ email: "k@example.com", password: "password123" });
    const cookie = res.headers["set-cookie"];
    const board = await request(app2).get(`/api/boards/${boardId}`).set("Cookie", cookie);
    expect(board.body.board.name).toBe("Persisted");
  });

  it("two server instances writing at once don't lose each other's changes", async () => {
    const { agent } = await signup("K", "k@example.com");
    const boardId = (await agent.post("/api/boards").send({ name: "Race" })).body.id;
    const listId = (await agent.get(`/api/boards/${boardId}`)).body.lists[0].id;
    const login = await request(app).post("/api/auth/login").send({ email: "k@example.com", password: "password123" });
    const cookie = login.headers["set-cookie"];
    const app2 = createApp({ storage });
    await request(app2).get(`/api/boards/${boardId}`).set("Cookie", cookie); // warm instance 2
    await Promise.all([
      ...Array.from({ length: 5 }, (_, i) => request(app).post(`/api/lists/${listId}/cards`).set("Cookie", cookie).send({ title: `one-${i}` })),
      ...Array.from({ length: 5 }, (_, i) => request(app2).post(`/api/lists/${listId}/cards`).set("Cookie", cookie).send({ title: `two-${i}` })),
    ]);
    const board = (await request(createApp({ storage })).get(`/api/boards/${boardId}`).set("Cookie", cookie)).body;
    expect(board.cards.length).toBe(10);
  });
});
