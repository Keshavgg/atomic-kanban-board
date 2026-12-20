import { describe, it, expect } from "vitest";
import { computeFacts, writeRulesSummary, type SummaryCard } from "../server/summary.js";
import { can } from "../server/permissions.js";

const lists = [
  { title: "Backlog", isDone: false },
  { title: "Doing", isDone: false },
  { title: "Done", isDone: true },
];
const card = (over: Partial<SummaryCard>): SummaryCard => ({ id: Math.random().toString(), title: "t", priority: "medium", dueDate: null, assigneeName: "Riya", listTitle: "Backlog", listDone: false, ...over });

describe("computeFacts", () => {
  it("handles an empty board", () => {
    const f = computeFacts("Empty", [], lists, "2026-12-20");
    expect(f.stats.completion).toBe(0);
    expect(f.health).toBe("on_track");
    expect(writeRulesSummary(f).headline).toMatch(/empty/);
  });

  it("finds overdue, due-soon, completion and workload", () => {
    const f = computeFacts(
      "B",
      [
        card({ title: "late high", priority: "high", dueDate: "2026-12-18", assigneeName: "Keshav" }),
        card({ title: "soon", dueDate: "2026-12-21" }),
        card({ title: "done", listTitle: "Done", listDone: true, dueDate: "2026-12-01" }),
        card({ title: "nobody", assigneeName: null }),
      ],
      lists,
      "2026-12-20",
    );
    expect(f.stats).toMatchObject({ total: 4, done: 1, open: 3, completion: 25, overdue: 1, dueSoon: 1, highOpen: 1, unassigned: 1 });
    expect(f.overdue[0]).toMatchObject({ title: "late high", daysLate: 2 });
    expect(f.health).toBe("off_track"); // a high-priority card is late
    expect(f.actions[0]).toMatch(/late high/);
    expect(f.workload.find((w) => w.name === "Keshav")?.overdue).toBe(1);
  });

  it("flags a bottleneck column and suggests rebalancing", () => {
    const many = Array.from({ length: 5 }, (_, i) => card({ title: `d${i}`, listTitle: "Doing", assigneeName: "Riya" }));
    const f = computeFacts("B", [...many, card({ title: "x", assigneeName: "Dev" })], lists, "2026-12-20");
    expect(f.bottleneck?.listTitle).toBe("Doing");
    expect(f.actions.join(" ")).toMatch(/Rebalance/);
    expect(f.health).toBe("on_track");
  });

  it("done cards are never overdue", () => {
    const f = computeFacts("B", [card({ listTitle: "Done", listDone: true, dueDate: "2020-01-01" })], lists, "2026-12-20");
    expect(f.stats.overdue).toBe(0);
  });
});

describe("permission matrix", () => {
  it("matches the documented roles", () => {
    expect(can("viewer", "board:read")).toBe(true);
    expect(can("viewer", "card:move")).toBe(false);
    expect(can("member", "card:move")).toBe(true);
    expect(can("member", "list:delete")).toBe(false);
    expect(can("member", "members:manage")).toBe(false);
    expect(can("owner", "board:delete")).toBe(true);
    expect(can(null, "board:read")).toBe(false);
  });
});
