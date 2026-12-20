const assert = require("assert");
const { can, createSeedState, moveCard, generateBoardSummary } = require("./core.js");

// 1. RBAC permission tests
assert.strictEqual(can("owner", "manageBoard"), true);
assert.strictEqual(can("owner", "editContent"), true);
assert.strictEqual(can("member", "manageBoard"), false);
assert.strictEqual(can("member", "editContent"), true);
assert.strictEqual(can("viewer", "manageBoard"), false);
assert.strictEqual(can("viewer", "editContent"), false);

// 2. Card movement across lists
const state = createSeedState();
const board = state.boards[0];
const backlogBefore = board.lists[0].cards.length;
const doneBefore = board.lists[3].cards.length;
const moved = moveCard(board, "c1", "list_backlog", "list_done", 0);
assert.strictEqual(moved, true);
assert.strictEqual(board.lists[0].cards.length, backlogBefore - 1);
assert.strictEqual(board.lists[3].cards.length, doneBefore + 1);
assert.strictEqual(board.lists[3].cards[0].id, "c1");

// 3. AI Board Summary calculation
const summary = generateBoardSummary(board, "2026-12-20");
assert.strictEqual(summary.totalCards, 8);
assert.strictEqual(summary.doneCount, 3);
assert.strictEqual(summary.completionPct, 38);
assert.ok(summary.overdueCount >= 1);
assert.ok(summary.recommendations.length >= 1);

console.log("All AtomicFlow unit tests PASSED (RBAC, drag-drop moveCard, AI summary).");
