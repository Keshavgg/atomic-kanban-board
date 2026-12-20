/* app.js -- UI rendering, drag-and-drop, RBAC enforcement, and localStorage persistence */
(function () {
  const { ROLE_PERMISSIONS, can, uid, createSeedState, moveCard, generateBoardSummary } = window.AtomicCore;
  const STORAGE_KEY = "atomicflow_state_v1";

  let state = loadState();
  let dragCtx = null;
  let editing = null; // { listId, cardId } or null

  const $ = id => document.getElementById(id);

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.boards) && parsed.boards.length) return parsed;
      }
    } catch (_) {}
    return createSeedState();
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function activeBoard() {
    return state.boards.find(b => b.id === state.activeBoardId) || state.boards[0];
  }

  function toast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add("hidden"), 2400);
  }

  function applyRBAC() {
    const role = state.role;
    $("role-select").value = role;
    $("role-desc").textContent = ROLE_PERMISSIONS[role].description;
    const pill = $("role-pill");
    pill.textContent = role.toUpperCase();
    pill.className = `pill ${role}`;
    document.querySelectorAll("[data-perm]").forEach(el => {
      el.disabled = !can(role, el.dataset.perm);
    });
  }

  function matchesFilter(card) {
    const q = $("search-input").value.trim().toLowerCase();
    const pri = $("priority-filter").value;
    if (pri !== "all" && card.priority !== pri) return false;
    if (!q) return true;
    const hay = `${card.title} ${card.description || ""} ${card.assignee || ""} ${(card.tags || []).join(" ")}`.toLowerCase();
    return hay.includes(q);
  }

  function render() {
    applyRBAC();
    const board = activeBoard();
    state.activeBoardId = board.id;

    // Sidebar board list
    const bList = $("board-list");
    bList.innerHTML = "";
    for (const b of state.boards) {
      const div = document.createElement("div");
      div.className = `board-item ${b.id === board.id ? "active" : ""}`;
      div.innerHTML = `<span>${escapeHtml(b.name)}</span>`;
      div.addEventListener("click", () => { state.activeBoardId = b.id; saveState(); render(); });
      if (state.boards.length > 1 && can(state.role, "manageBoard")) {
        const del = document.createElement("button");
        del.className = "board-del";
        del.title = "Delete board";
        del.textContent = "×";
        del.addEventListener("click", e => {
          e.stopPropagation();
          if (!confirm(`Delete board "${b.name}"?`)) return;
          state.boards = state.boards.filter(x => x.id !== b.id);
          state.activeBoardId = state.boards[0].id;
          saveState();
          render();
          toast("Board deleted");
        });
        div.appendChild(del);
      }
      bList.appendChild(div);
    }

    $("board-title").textContent = board.name;
    const today = new Date().toISOString().slice(0, 10);
    const totalCards = board.lists.reduce((s, l) => s + l.cards.length, 0);
    const overdueCount = board.lists.reduce((s, l) => s + l.cards.filter(c => c.due && c.due < today && !/done/i.test(l.title)).length, 0);
    $("board-stats").innerHTML = `
      <span>Lists: <strong>${board.lists.length}</strong></span>
      <span>Cards: <strong>${totalCards}</strong></span>
      <span>Overdue: <strong style="color:${overdueCount ? "#fca5a5" : "#6ee7b7"}">${overdueCount}</strong></span>
      <span>Saved locally in <strong>localStorage</strong></span>
    `;

    // Render lists & cards
    const canvas = $("board-canvas");
    canvas.innerHTML = "";
    const editable = can(state.role, "editContent");

    for (const list of board.lists) {
      const col = document.createElement("div");
      col.className = "list-col";
      col.dataset.listId = list.id;

      const head = document.createElement("div");
      head.className = "list-head";
      head.innerHTML = `<div class="list-title">${escapeHtml(list.title)} <span class="list-count">${list.cards.length}</span></div>`;
      if (editable) {
        const delList = document.createElement("button");
        delList.className = "icon-btn";
        delList.title = "Delete list";
        delList.textContent = "×";
        delList.addEventListener("click", () => {
          if (!confirm(`Delete list "${list.title}" and its ${list.cards.length} card(s)?`)) return;
          board.lists = board.lists.filter(l => l.id !== list.id);
          saveState();
          render();
        });
        head.appendChild(delList);
      }
      col.appendChild(head);

      const stack = document.createElement("div");
      stack.className = "card-stack";
      stack.dataset.listId = list.id;

      for (const card of list.cards.filter(matchesFilter)) {
        const cardEl = document.createElement("div");
        cardEl.className = `card ${editable ? "" : "card-readonly"}`;
        cardEl.draggable = editable;
        cardEl.dataset.cardId = card.id;
        cardEl.dataset.listId = list.id;

        const isOverdue = card.due && card.due < today && !/done/i.test(list.title);
        const tagsHtml = (card.tags || []).map(t => `<span class="tag">${escapeHtml(t)}</span>`).join("");
        cardEl.innerHTML = `
          <div class="card-title">${escapeHtml(card.title)}</div>
          ${card.description ? `<div class="card-desc">${escapeHtml(card.description)}</div>` : ""}
          <div class="card-meta">
            <span class="tag ${card.priority}">${card.priority.toUpperCase()}</span>
            ${tagsHtml}
            ${card.assignee ? `<span class="tag">${escapeHtml(card.assignee)}</span>` : ""}
            ${card.due ? `<span class="due ${isOverdue ? "overdue" : ""}">${card.due}</span>` : ""}
          </div>
        `;

        cardEl.addEventListener("click", () => openCardModal(list.id, card.id));
        if (editable) {
          cardEl.addEventListener("dragstart", e => {
            dragCtx = { cardId: card.id, fromListId: list.id };
            cardEl.classList.add("dragging");
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", card.id);
          });
          cardEl.addEventListener("dragend", () => {
            cardEl.classList.remove("dragging");
            document.querySelectorAll(".list-col.drag-over").forEach(x => x.classList.remove("drag-over"));
            dragCtx = null;
          });
        }
        stack.appendChild(cardEl);
      }

      if (editable) {
        col.addEventListener("dragover", e => {
          e.preventDefault();
          col.classList.add("drag-over");
        });
        col.addEventListener("dragleave", e => {
          if (!col.contains(e.relatedTarget)) col.classList.remove("drag-over");
        });
        col.addEventListener("drop", e => {
          e.preventDefault();
          col.classList.remove("drag-over");
          if (!dragCtx) return;
          if (!can(state.role, "editContent")) return toast("Viewers cannot move cards.");
          moveCard(board, dragCtx.cardId, dragCtx.fromListId, list.id);
          saveState();
          render();
          toast(`Moved to ${list.title}`);
        });
      }

      col.appendChild(stack);
      const addBtn = document.createElement("button");
      addBtn.className = "add-card-btn";
      addBtn.textContent = "+ Add card";
      addBtn.disabled = !editable;
      addBtn.addEventListener("click", () => openCardModal(list.id, null));
      col.appendChild(addBtn);
      canvas.appendChild(col);
    }
  }

  function openCardModal(listId, cardId) {
    editing = { listId, cardId };
    const list = activeBoard().lists.find(l => l.id === listId);
    const card = cardId ? list.cards.find(c => c.id === cardId) : null;
    $("card-modal-title").textContent = card ? (can(state.role, "editContent") ? "Edit Card" : "View Card (Read-Only)") : "New Card";
    $("card-title").value = card ? card.title : "";
    $("card-desc").value = card ? card.description || "" : "";
    $("card-priority").value = card ? card.priority : "medium";
    $("card-due").value = card ? card.due || "" : "";
    $("card-assignee").value = card ? card.assignee || "" : "";
    $("card-tags").value = card ? (card.tags || []).join(", ") : "";
    $("btn-delete-card").style.display = card ? "inline-block" : "none";
    const readonly = !can(state.role, "editContent");
    ["card-title", "card-desc", "card-priority", "card-due", "card-assignee", "card-tags"].forEach(id => { $(id).disabled = readonly; });
    applyRBAC();
    $("card-modal").classList.remove("hidden");
  }

  function closeCardModal() { $("card-modal").classList.add("hidden"); editing = null; }

  $("card-form").addEventListener("submit", e => {
    e.preventDefault();
    if (!can(state.role, "editContent")) return toast("Read-only role.");
    const board = activeBoard();
    const list = board.lists.find(l => l.id === editing.listId);
    const payload = {
      title: $("card-title").value.trim(),
      description: $("card-desc").value.trim(),
      priority: $("card-priority").value,
      due: $("card-due").value,
      assignee: $("card-assignee").value.trim(),
      tags: $("card-tags").value.split(",").map(t => t.trim()).filter(Boolean),
    };
    if (!payload.title) return;
    if (editing.cardId) {
      const idx = list.cards.findIndex(c => c.id === editing.cardId);
      list.cards[idx] = { ...list.cards[idx], ...payload };
      toast("Card updated");
    } else {
      list.cards.push({ id: uid("card"), ...payload });
      toast("Card added");
    }
    saveState(); closeCardModal(); render();
  });

  $("btn-delete-card").addEventListener("click", () => {
    if (!can(state.role, "editContent") || !editing || !editing.cardId) return;
    const list = activeBoard().lists.find(l => l.id === editing.listId);
    list.cards = list.cards.filter(c => c.id !== editing.cardId);
    saveState(); closeCardModal(); render(); toast("Card deleted");
  });

  $("card-modal-close").addEventListener("click", closeCardModal);
  $("btn-cancel-card").addEventListener("click", closeCardModal);

  $("btn-new-board").addEventListener("click", () => {
    if (!can(state.role, "manageBoard")) return;
    const name = prompt("Board name:");
    if (!name || !name.trim()) return;
    const b = { id: uid("board"), name: name.trim(), lists: [{ id: uid("list"), title: "To Do", cards: [] }, { id: uid("list"), title: "In Progress", cards: [] }, { id: uid("list"), title: "Done", cards: [] }] };
    state.boards.push(b);
    state.activeBoardId = b.id;
    saveState(); render(); toast("Board created");
  });

  $("btn-add-list").addEventListener("click", () => {
    if (!can(state.role, "editContent")) return;
    const title = prompt("List title:");
    if (!title || !title.trim()) return;
    activeBoard().lists.push({ id: uid("list"), title: title.trim(), cards: [] });
    saveState(); render(); toast("List added");
  });

  $("role-select").addEventListener("change", e => {
    state.role = e.target.value;
    saveState(); render();
    toast(`Switched role to ${state.role.toUpperCase()}`);
  });

  $("search-input").addEventListener("input", render);
  $("priority-filter").addEventListener("change", render);

  $("btn-export").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "atomicflow-boards.json";
    a.click();
    toast("Exported JSON");
  });

  $("btn-reset").addEventListener("click", () => {
    if (!can(state.role, "manageBoard")) return;
    if (!confirm("Reset all boards to demo data?")) return;
    state = createSeedState();
    saveState(); render(); toast("Reset to demo data");
  });

  let lastSummaryText = "";
  $("btn-ai-summary").addEventListener("click", () => {
    const s = generateBoardSummary(activeBoard());
    const workloadItems = Object.entries(s.workload).map(([k, v]) => `<li><strong>${escapeHtml(k)}:</strong> ${v} open card(s)</li>`).join("") || "<li>No open cards assigned</li>";
    const recs = s.recommendations.map(r => `<li>${escapeHtml(r)}</li>`).join("");
    const overdueBlock = s.overdueTitles.length
      ? `<div class="summary-box"><h3>Overdue Risks</h3><ul>${s.overdueTitles.map(t => `<li>${escapeHtml(t)}</li>`).join("")}</ul></div>`
      : "";
    $("summary-content").innerHTML = `
      <div class="summary-grid">
        <div class="summary-stat"><div class="n">${s.completionPct}%</div><div class="k">Completion (${s.doneCount}/${s.totalCards})</div></div>
        <div class="summary-stat"><div class="n" style="color:${s.overdueCount ? "#fca5a5" : "#6ee7b7"}">${s.overdueCount}</div><div class="k">Overdue Cards</div></div>
        <div class="summary-stat"><div class="n">${s.highPriorityOpen}</div><div class="k">High-Priority Open</div></div>
      </div>
      <div class="summary-box"><h3>Bottleneck &amp; Workload</h3><p>Largest active queue: <strong>${escapeHtml(s.bottleneckName)}</strong> (${s.bottleneckCount} card(s))</p><ul>${workloadItems}</ul></div>
      ${overdueBlock}
      <div class="summary-box"><h3>Recommended Actions</h3><ul>${recs}</ul></div>
    `;
    lastSummaryText = `${s.boardName} — ${s.completionPct}% done (${s.doneCount}/${s.totalCards}), ${s.overdueCount} overdue, ${s.highPriorityOpen} high-priority open. Bottleneck: ${s.bottleneckName} (${s.bottleneckCount}). Next: ${s.recommendations.join(" ")}`;
    $("summary-modal").classList.remove("hidden");
  });

  $("summary-copy").addEventListener("click", () => {
    navigator.clipboard?.writeText(lastSummaryText).then(() => toast("Summary copied"));
  });
  $("summary-close").addEventListener("click", () => $("summary-modal").classList.add("hidden"));
  $("summary-ok").addEventListener("click", () => $("summary-modal").classList.add("hidden"));

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  }

  render();
})();
