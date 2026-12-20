import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  getFirstCollision,
  pointerWithin,
  rectIntersection,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, horizontalListSortingStrategy, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import clsx from "clsx";
import { CheckCircle2, GripVertical, MoreHorizontal, Plus, Trash2, X } from "lucide-react";
import type { BoardData, Card, List, Priority } from "../lib/types";
import { api } from "../lib/api";
import { useBoardMutation } from "../hooks/useBoard";
import { CardTile } from "./CardTile";
import { Button, ConfirmDialog } from "./ui";

export interface Filters {
  q: string;
  priority: Priority | "all";
  assignee: string | "all";
}
export const filtersActive = (f: Filters) => !!f.q.trim() || f.priority !== "all" || f.assignee !== "all";

type Columns = Record<string, string[]>;

function columnsFrom(data: BoardData): Columns {
  const cols: Columns = {};
  for (const l of data.lists) cols[l.id] = [];
  for (const c of [...data.cards].sort((a, b) => a.position - b.position)) cols[c.listId]?.push(c.id);
  return cols;
}

function matches(card: Card, f: Filters, memberName: (id: string | null) => string) {
  if (f.priority !== "all" && card.priority !== f.priority) return false;
  if (f.assignee !== "all" && (f.assignee === "none" ? card.assigneeId !== null : card.assigneeId !== f.assignee)) return false;
  const q = f.q.trim().toLowerCase();
  if (!q) return true;
  return [card.title, card.description, card.labels.join(" "), memberName(card.assigneeId)].join(" ").toLowerCase().includes(q);
}

export function BoardCanvas({ data, filters, onOpenCard }: { data: BoardData; filters: Filters; onOpenCard: (id: string) => void }) {
  const boardId = data.board.id;
  const perms = new Set(data.permissions);
  const filtering = filtersActive(filters);
  const canDragCards = perms.has("card:move") && !filtering;
  const canDragLists = perms.has("list:move") && !filtering;

  const cardsById = useMemo(() => new Map(data.cards.map((c) => [c.id, c])), [data.cards]);
  const listsById = useMemo(() => new Map(data.lists.map((l) => [l.id, l])), [data.lists]);
  const membersById = useMemo(() => new Map(data.members.map((m) => [m.id, m])), [data.members]);
  const memberName = (id: string | null) => (id ? membersById.get(id)?.name ?? "" : "");

  // Local copy of the layout so dragging feels instant; re-synced from the server when idle.
  const [columns, setColumns] = useState<Columns>(() => columnsFrom(data));
  const [listOrder, setListOrder] = useState<string[]>(() => data.lists.map((l) => l.id));
  const [active, setActive] = useState<{ id: string; type: "card" | "list" } | null>(null);
  const dragOrigin = useRef<{ listId: string; index: number } | null>(null);
  const lastOverId = useRef<UniqueIdentifier | null>(null);

  useEffect(() => {
    if (active) return;
    setColumns(columnsFrom(data));
    setListOrder(data.lists.map((l) => l.id));
  }, [data, active]);

  const moveCard = useBoardMutation(
    boardId,
    (v: { cardId: string; listId: string; index: number }) => api.moveCard(v.cardId, v.listId, v.index),
    (d, v) => {
      // Mirror the server's rule: card lands at `index` among the other cards in the target list.
      const target = d.cards.filter((c) => c.listId === v.listId && c.id !== v.cardId).sort((a, b) => a.position - b.position);
      const before = target[v.index - 1]?.position;
      const after = target[v.index]?.position;
      const pos = before === undefined && after === undefined ? 1024 : before === undefined ? after! - 1024 : after === undefined ? before + 1024 : (before + after) / 2;
      return { ...d, cards: d.cards.map((c) => (c.id === v.cardId ? { ...c, listId: v.listId, position: pos } : c)) };
    },
  );
  const moveList = useBoardMutation(
    boardId,
    (v: { listId: string; index: number; order: string[] }) => api.moveList(v.listId, v.index),
    (d, v) => ({ ...d, lists: v.order.map((id, i) => ({ ...d.lists.find((l) => l.id === id)!, position: (i + 1) * 1024 })) }),
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const findColumn = (id: UniqueIdentifier) => {
    const key = String(id);
    if (key in columns) return key;
    return Object.keys(columns).find((k) => columns[k].includes(key));
  };

  /** Lists collide only with lists; cards prefer the card under the pointer, then the column. */
  const collision: CollisionDetection = (args) => {
    if (active?.type === "list") {
      return closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((c) => c.data.current?.type === "list") });
    }
    const pointer = pointerWithin(args);
    const hits = pointer.length ? pointer : rectIntersection(args);
    let overId = getFirstCollision(hits, "id");
    if (overId != null) {
      if (String(overId) in columns) {
        const ids = columns[String(overId)];
        if (ids.length) {
          const closest = closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((c) => ids.includes(String(c.id))) });
          if (closest[0]) overId = closest[0].id;
        }
      }
      lastOverId.current = overId;
      return [{ id: overId }];
    }
    return lastOverId.current ? [{ id: lastOverId.current }] : [];
  };

  function onDragStart(e: DragStartEvent) {
    const type = e.active.data.current?.type as "card" | "list";
    setActive({ id: String(e.active.id), type });
    if (type === "card") {
      const col = findColumn(e.active.id)!;
      dragOrigin.current = { listId: col, index: columns[col].indexOf(String(e.active.id)) };
    }
  }

  function onDragOver(e: DragOverEvent) {
    if (active?.type !== "card" || !e.over) return;
    const from = findColumn(e.active.id);
    const to = findColumn(e.over.id);
    if (!from || !to || from === to) return;
    setColumns((prev) => {
      const target = prev[to];
      const overIsColumn = String(e.over!.id) in prev;
      const overIndex = target.indexOf(String(e.over!.id));
      const translated = e.active.rect.current.translated;
      const below = translated && e.over!.rect && translated.top > e.over!.rect.top + e.over!.rect.height / 2;
      const index = overIsColumn || overIndex < 0 ? target.length : overIndex + (below ? 1 : 0);
      return {
        ...prev,
        [from]: prev[from].filter((id) => id !== String(e.active.id)),
        [to]: [...target.slice(0, index), String(e.active.id), ...target.slice(index)],
      };
    });
  }

  function onDragEnd(e: DragEndEvent) {
    const was = active;
    setActive(null);
    if (!was || !e.over) {
      setColumns(columnsFrom(data));
      setListOrder(data.lists.map((l) => l.id));
      return;
    }
    if (was.type === "list") {
      const oldIndex = listOrder.indexOf(was.id);
      const newIndex = listOrder.indexOf(String(e.over.id));
      if (newIndex < 0 || oldIndex === newIndex) return;
      const order = arrayMove(listOrder, oldIndex, newIndex);
      setListOrder(order);
      moveList.mutate({ listId: was.id, index: newIndex, order });
      return;
    }
    const col = findColumn(was.id);
    const overCol = findColumn(e.over.id);
    if (!col || !overCol) return;
    let next = columns;
    if (col === overCol && !(String(e.over.id) in columns)) {
      const oldIndex = columns[col].indexOf(was.id);
      const newIndex = columns[col].indexOf(String(e.over.id));
      if (oldIndex !== newIndex) {
        next = { ...columns, [col]: arrayMove(columns[col], oldIndex, newIndex) };
        setColumns(next);
      }
    }
    const index = next[col].indexOf(was.id);
    const origin = dragOrigin.current;
    if (origin && origin.listId === col && origin.index === index) return;
    moveCard.mutate({ cardId: was.id, listId: col, index });
  }

  const activeCard = active?.type === "card" ? cardsById.get(active.id) : undefined;
  const activeList = active?.type === "list" ? listsById.get(active.id) : undefined;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collision}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        setActive(null);
        setColumns(columnsFrom(data));
        setListOrder(data.lists.map((l) => l.id));
      }}
      accessibility={{
        screenReaderInstructions: { draggable: "To pick up a card or list, press space or enter. Use the arrow keys to move it, space or enter to drop, escape to cancel." },
      }}
    >
      <div className="board-canvas scroll-thin flex flex-1 snap-x items-start gap-3 overflow-x-auto px-4 pb-6 pt-4 sm:snap-none">
        <SortableContext items={listOrder} strategy={horizontalListSortingStrategy}>
          {listOrder.map((listId) => {
            const list = listsById.get(listId);
            if (!list) return null;
            const ids = columns[listId] ?? [];
            const visible = filtering ? ids.filter((id) => matches(cardsById.get(id)!, filters, memberName)) : ids;
            return (
              <ListColumn key={listId} boardId={boardId} list={list} total={ids.length} canDrag={canDragLists} perms={perms}>
                <SortableContext items={visible} strategy={verticalListSortingStrategy}>
                  <div className="flex min-h-[8px] flex-col gap-2">
                    {visible.map((id) => {
                      const card = cardsById.get(id);
                      if (!card) return null;
                      return <SortableCard key={id} card={card} assignee={card.assigneeId ? membersById.get(card.assigneeId) : undefined} done={list.isDone} disabled={!canDragCards} onOpen={() => onOpenCard(id)} />;
                    })}
                    {filtering && visible.length === 0 && <p className="px-1 py-2 text-center text-xs text-ink-faint">No matching cards</p>}
                  </div>
                </SortableContext>
              </ListColumn>
            );
          })}
        </SortableContext>
        {perms.has("list:create") && !filtering && <AddList boardId={boardId} />}
      </div>
      <DragOverlay dropAnimation={{ duration: 160, easing: "ease-out" }}>
        {activeCard ? (
          <div className="w-[272px]">
            <CardTile card={activeCard} assignee={activeCard.assigneeId ? membersById.get(activeCard.assigneeId) : undefined} overlay />
          </div>
        ) : activeList ? (
          <div className="w-[288px] rotate-[1deg] rounded-xl bg-column p-3 opacity-95 shadow-2xl">
            <div className="font-bold">{activeList.title}</div>
            <div className="mt-1 text-xs text-ink-soft">{columns[activeList.id]?.length ?? 0} {(columns[activeList.id]?.length ?? 0) === 1 ? "card" : "cards"}</div>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

function SortableCard({ card, assignee, done, disabled, onOpen }: { card: Card; assignee?: BoardData["members"][number]; done: boolean; disabled: boolean; onOpen: () => void }) {
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: card.id, data: { type: "card" }, disabled });
  return (
    <CardTile
      ref={setNodeRef}
      card={card}
      assignee={assignee}
      done={done}
      dragging={isDragging}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      {...attributes}
      {...listeners}
      // dnd-kit marks non-draggable items aria-disabled, but the card can still be opened.
      aria-disabled={false}
      role="button"
      aria-roledescription={disabled ? "card" : "draggable card"}
      aria-label={`${card.title}. Open card`}
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e: ReactKeyboardEvent<HTMLDivElement>) => {
        if (e.key === "Enter" && !isDragging) {
          e.preventDefault();
          onOpen();
          return;
        }
        listeners?.onKeyDown?.(e);
      }}
    />
  );
}

function ListColumn({ boardId, list, total, canDrag, perms, children }: { boardId: string; list: List; total: number; canDrag: boolean; perms: Set<string>; children: React.ReactNode }) {
  const { setNodeRef, attributes, listeners, transform, transition, isDragging, setActivatorNodeRef } = useSortable({ id: list.id, data: { type: "list" }, disabled: !canDrag });
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(list.title);
  const [menu, setMenu] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const update = useBoardMutation(boardId, (v: { title?: string; isDone?: boolean }) => api.updateList(list.id, v), (d, v) => ({ ...d, lists: d.lists.map((l) => (l.id === list.id ? { ...l, ...v } : l)) }));
  const remove = useBoardMutation(boardId, () => api.deleteList(list.id), (d) => ({ ...d, lists: d.lists.filter((l) => l.id !== list.id), cards: d.cards.filter((c) => c.listId !== list.id) }));

  useEffect(() => setTitle(list.title), [list.title]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [menu]);

  function saveTitle() {
    setRenaming(false);
    const t = title.trim();
    if (t && t !== list.title) update.mutate({ title: t });
    else setTitle(list.title);
  }

  const canEdit = perms.has("list:update");
  const canDelete = perms.has("list:delete");

  return (
    <section
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={clsx("flex max-h-full w-[288px] shrink-0 snap-start flex-col rounded-xl bg-column", isDragging && "opacity-40")}
      aria-label={`${list.title}, ${total} ${total === 1 ? "card" : "cards"}`}
    >
      <header className="flex items-center gap-1 px-2 pb-1 pt-2">
        {canDrag && (
          <button ref={setActivatorNodeRef} {...attributes} {...listeners} className="cursor-grab rounded p-1 text-ink-faint hover:bg-ink/5 hover:text-ink active:cursor-grabbing" aria-label={`Move list ${list.title}`}>
            <GripVertical className="h-4 w-4" />
          </button>
        )}
        {renaming ? (
          <input
            autoFocus
            value={title}
            maxLength={60}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={saveTitle}
            onKeyDown={(e) => {
              if (e.key === "Enter") saveTitle();
              if (e.key === "Escape") {
                setTitle(list.title);
                setRenaming(false);
              }
            }}
            className="h-8 min-w-0 flex-1 rounded-md border border-cobalt bg-white px-2 text-sm font-bold outline-none"
            aria-label="List name"
          />
        ) : (
          <h3 className={clsx("min-w-0 flex-1 truncate px-1 text-sm font-bold", canEdit && "cursor-text")} onClick={() => canEdit && setRenaming(true)} title={canEdit ? "Click to rename" : undefined}>
            {list.title}
          </h3>
        )}
        {list.isDone && <CheckCircle2 className="h-4 w-4 shrink-0 text-low" aria-label="Done column" />}
        <span className="rounded-full bg-white/70 px-2 text-xs font-semibold text-ink-soft">{total}</span>
        {(canEdit || canDelete) && (
          <div className="relative" ref={menuRef}>
            <button onClick={() => setMenu((m) => !m)} className="rounded p-1 text-ink-faint hover:bg-ink/5 hover:text-ink" aria-label={`Options for ${list.title}`} aria-haspopup="menu" aria-expanded={menu}>
              <MoreHorizontal className="h-4 w-4" />
            </button>
            {menu && (
              <div role="menu" className="anim-pop absolute right-0 top-8 z-20 w-56 rounded-xl border border-line bg-white p-1.5 text-sm shadow-xl">
                {canEdit && (
                  <>
                    <button role="menuitem" className="w-full rounded-lg px-3 py-2 text-left hover:bg-paper" onClick={() => { setMenu(false); setRenaming(true); }}>
                      Rename list
                    </button>
                    <button role="menuitem" className="w-full rounded-lg px-3 py-2 text-left hover:bg-paper" onClick={() => { setMenu(false); update.mutate({ isDone: !list.isDone }); }}>
                      {list.isDone ? "Stop counting as done" : "Count cards here as done"}
                    </button>
                  </>
                )}
                {canDelete && (
                  <button role="menuitem" className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[#b3262b] hover:bg-high/10" onClick={() => { setMenu(false); setConfirmDelete(true); }}>
                    <Trash2 className="h-4 w-4" /> Delete list
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </header>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-2 pb-1 pt-1">{children}</div>
      {perms.has("card:create") && <AddCard boardId={boardId} listId={list.id} />}
      <ConfirmDialog
        open={confirmDelete}
        title={`Delete "${list.title}"?`}
        body={total ? `Its ${total} card${total === 1 ? "" : "s"} will be deleted too. This can't be undone.` : "This can't be undone."}
        confirmLabel="Delete list"
        busy={remove.isPending}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => {
          setConfirmDelete(false);
          remove.mutate(undefined);
        }}
      />
    </section>
  );
}

function AddCard({ boardId, listId }: { boardId: string; listId: string }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const create = useBoardMutation(
    boardId,
    (t: string) => api.createCard(listId, { title: t }),
    (d, t) => {
      const max = Math.max(0, ...d.cards.filter((c) => c.listId === listId).map((c) => c.position));
      const temp: Card = { id: `tmp_${Date.now()}`, listId, title: t, description: "", priority: "medium", dueDate: null, assigneeId: null, labels: [], position: max + 1024, updatedAt: new Date().toISOString() };
      return { ...d, cards: [...d.cards, temp] };
    },
  );
  function submit(e?: FormEvent) {
    e?.preventDefault();
    const t = title.trim();
    if (!t) return;
    create.mutate(t);
    setTitle(""); // stay open for the next card
  }
  if (!open)
    return (
      <button onClick={() => setOpen(true)} className="m-2 mt-1 flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-semibold text-ink-soft hover:bg-white/70 hover:text-ink">
        <Plus className="h-4 w-4" /> Add a card
      </button>
    );
  return (
    <form onSubmit={submit} className="p-2 pt-1">
      <textarea
        autoFocus
        value={title}
        maxLength={140}
        rows={2}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            submit();
          }
          if (e.key === "Escape") setOpen(false);
        }}
        placeholder="What needs doing?"
        aria-label="New card title"
        className="w-full resize-none rounded-lg border border-cobalt bg-white px-3 py-2 text-sm outline-none ring-2 ring-cobalt/15"
      />
      <div className="mt-1.5 flex items-center gap-1.5">
        <Button type="submit" variant="primary" size="sm">
          Add card
        </Button>
        <button type="button" onClick={() => { setOpen(false); setTitle(""); }} className="rounded-md p-1.5 text-ink-faint hover:bg-white/70 hover:text-ink" aria-label="Stop adding cards">
          <X className="h-4 w-4" />
        </button>
      </div>
    </form>
  );
}

function AddList({ boardId }: { boardId: string }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const create = useBoardMutation(boardId, (t: string) => api.createList(boardId, t), (d, t) => ({
    ...d,
    lists: [...d.lists, { id: `tmp_${Date.now()}`, title: t, isDone: false, position: Math.max(0, ...d.lists.map((l) => l.position)) + 1024 }],
  }));
  function submit(e: FormEvent) {
    e.preventDefault();
    const t = title.trim();
    if (!t) return;
    create.mutate(t);
    setTitle("");
  }
  if (!open)
    return (
      <button onClick={() => setOpen(true)} className="flex w-[288px] shrink-0 items-center gap-2 rounded-xl border-2 border-dashed border-ink/15 px-4 py-3 text-sm font-semibold text-ink-soft hover:border-cobalt hover:text-cobalt">
        <Plus className="h-4 w-4" /> Add a list
      </button>
    );
  return (
    <form onSubmit={submit} className="w-[288px] shrink-0 rounded-xl bg-column p-2">
      <input
        autoFocus
        value={title}
        maxLength={60}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
        placeholder="List name, e.g. QA"
        aria-label="New list name"
        className="h-9 w-full rounded-lg border border-cobalt bg-white px-3 text-sm outline-none"
      />
      <div className="mt-1.5 flex items-center gap-1.5">
        <Button type="submit" variant="primary" size="sm">
          Add list
        </Button>
        <button type="button" onClick={() => setOpen(false)} className="rounded-md p-1.5 text-ink-faint hover:bg-white/70 hover:text-ink" aria-label="Cancel">
          <X className="h-4 w-4" />
        </button>
      </div>
    </form>
  );
}
