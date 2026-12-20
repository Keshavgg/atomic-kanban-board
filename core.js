/*
 * core.js -- Pure state, RBAC permission checks, drag-drop moves, and AI board summary engine.
 * Exported for both browser (window.AtomicCore) and Node unit tests (module.exports).
 */
(function (root) {
  const ROLE_PERMISSIONS = {
    owner: { manageBoard: true, editContent: true, description: "Full access: create/delete boards, edit lists & cards, drag-and-drop, reset workspace." },
    member: { manageBoard: false, editContent: true, description: "Can add, edit, and drag-and-drop cards & lists. Cannot delete boards or reset workspace." },
    viewer: { manageBoard: false, editContent: false, description: "Strictly read-only. Drag-and-drop and all edit/create/delete controls are locked." },
  };

  function can(role, permission) {
    return Boolean((ROLE_PERMISSIONS[role] || ROLE_PERMISSIONS.viewer)[permission]);
  }

  function uid(prefix) {
    return `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function createSeedState() {
    const today = new Date();
    const fmt = offsetDays => {
      const d = new Date(today.getTime() + offsetDays * 86400000);
      return d.toISOString().slice(0, 10);
    };
    return {
      role: "owner",
      activeBoardId: "board_launch",
      boards: [
        {
          id: "board_launch",
          name: "Product Launch Q1",
          lists: [
            {
              id: "list_backlog",
              title: "Backlog",
              cards: [
                { id: "c1", title: "Add webhook retry queue", description: "Exponential backoff with DLQ alerts for failed callbacks.", priority: "medium", due: fmt(6), assignee: "Keshav", tags: ["backend", "infra"] },
                { id: "c2", title: "Write API rate-limit docs", description: "Document burst limits and 429 retry headers.", priority: "low", due: fmt(10), assignee: "Riya", tags: ["docs"] },
              ],
            },
            {
              id: "list_progress",
              title: "In Progress",
              cards: [
                { id: "c3", title: "Fix OAuth callback race", description: "Gate initial route mount until session state resolves.", priority: "high", due: fmt(-1), assignee: "Keshav", tags: ["auth", "bug"] },
                { id: "c4", title: "Optimize KV cache memory", description: "Benchmark fp8 quantization for 4k context prompts.", priority: "high", due: fmt(2), assignee: "Ananya", tags: ["ai", "perf"] },
                { id: "c5", title: "Mobile responsive kanban", description: "Ensure 44px touch targets and horizontal snap scroll.", priority: "medium", due: fmt(4), assignee: "Dev", tags: ["ui"] },
              ],
            },
            {
              id: "list_review",
              title: "In Review",
              cards: [
                { id: "c6", title: "RBAC permission middleware", description: "Enforce owner/member/viewer roles on all mutations.", priority: "high", due: fmt(1), assignee: "Keshav", tags: ["security"] },
              ],
            },
            {
              id: "list_done",
              title: "Done",
              cards: [
                { id: "c7", title: "Set up CI pipeline", description: "Automated lint + unit tests on every pull request.", priority: "medium", due: fmt(-4), assignee: "Dev", tags: ["devops"] },
                { id: "c8", title: "Design board color tokens", description: "Accessible dark-mode palette with AA contrast.", priority: "low", due: fmt(-6), assignee: "Riya", tags: ["design"] },
              ],
            },
          ],
        },
        {
          id: "board_hiring",
          name: "AI Team Hiring",
          lists: [
            {
              id: "list_src",
              title: "Applied",
              cards: [
                { id: "h1", title: "Screen AI Engineer portfolios", description: "Check production LLM/RAG & evaluation harness depth.", priority: "high", due: fmt(1), assignee: "Mike", tags: ["hiring"] },
              ],
            },
            {
              id: "list_int",
              title: "Build Task",
              cards: [
                { id: "h2", title: "Review Trello-style submissions", description: "Check drag-drop UX, persistence, RBAC, and walkthrough.", priority: "medium", due: fmt(3), assignee: "Mike", tags: ["eval"] },
              ],
            },
            { id: "list_offer", title: "Final Call", cards: [] },
          ],
        },
      ],
    };
  }

  function moveCard(board, cardId, fromListId, toListId, toIndex) {
    const fromList = board.lists.find(l => l.id === fromListId);
    const toList = board.lists.find(l => l.id === toListId);
    if (!fromList || !toList) return false;
    const oldIdx = fromList.cards.findIndex(c => c.id === cardId);
    if (oldIdx === -1) return false;
    const [card] = fromList.cards.splice(oldIdx, 1);
    const targetIdx = typeof toIndex === "number" ? Math.max(0, Math.min(toIndex, toList.cards.length)) : toList.cards.length;
    toList.cards.splice(targetIdx, 0, card);
    return true;
  }

  function generateBoardSummary(board, todayStr) {
    const today = todayStr || new Date().toISOString().slice(0, 10);
    const allCards = board.lists.flatMap(l => l.cards.map(c => ({ ...c, listTitle: l.title })));
    const doneList = board.lists.find(l => /done|complete|shipped/i.test(l.title));
    const doneCount = doneList ? doneList.cards.length : 0;
    const completionPct = allCards.length ? Math.round((doneCount / allCards.length) * 100) : 0;
    const highPriority = allCards.filter(c => c.priority === "high" && c.listTitle !== (doneList && doneList.title));
    const overdue = allCards.filter(c => c.due && c.due < today && c.listTitle !== (doneList && doneList.title));
    const bottleneck = board.lists
      .filter(l => l !== doneList)
      .sort((a, b) => b.cards.length - a.cards.length)[0];

    const byAssignee = {};
    for (const c of allCards) {
      if (c.listTitle === (doneList && doneList.title)) continue;
      const who = c.assignee || "Unassigned";
      byAssignee[who] = (byAssignee[who] || 0) + 1;
    }

    const recommendations = [];
    if (overdue.length) recommendations.push(`Unblock ${overdue.length} overdue item(s) immediately, starting with "${overdue[0].title}".`);
    if (highPriority.length) recommendations.push(`Focus standup on ${highPriority.length} open high-priority card(s) to protect launch timeline.`);
    if (bottleneck && bottleneck.cards.length >= 3) recommendations.push(`"${bottleneck.title}" holds ${bottleneck.cards.length} cards — consider setting a WIP limit or reassigning.`);
    if (!recommendations.length) recommendations.push("Board flow looks healthy — keep pulling highest-priority backlog items.");

    return {
      boardName: board.name,
      totalCards: allCards.length,
      doneCount,
      completionPct,
      overdueCount: overdue.length,
      highPriorityOpen: highPriority.length,
      bottleneckName: bottleneck ? bottleneck.title : "None",
      bottleneckCount: bottleneck ? bottleneck.cards.length : 0,
      workload: byAssignee,
      overdueTitles: overdue.map(c => `${c.title} (due ${c.due})`),
      recommendations,
    };
  }

  const api = { ROLE_PERMISSIONS, can, uid, createSeedState, moveCard, generateBoardSummary };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.AtomicCore = api;
})(typeof window !== "undefined" ? window : globalThis);
