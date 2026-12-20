import { useEffect, useState, type KeyboardEvent } from "react";
import clsx from "clsx";
import { Trash2, X } from "lucide-react";
import type { BoardData, Card, Priority } from "../lib/types";
import { api, type CardInput } from "../lib/api";
import { useBoardMutation } from "../hooks/useBoard";
import { Avatar, Button, ConfirmDialog, Modal } from "./ui";
import { PRIORITY_COLOR } from "./CardTile";
import { dueLabel, timeAgo } from "../lib/dates";

const PRIORITIES: Priority[] = ["high", "medium", "low"];

/** Card details. Each field saves on its own (on blur or change), like most team tools. */
export function CardModal({ data, cardId, onClose }: { data: BoardData; cardId: string | null; onClose: () => void }) {
  const card = data.cards.find((c) => c.id === cardId);
  return (
    <Modal open={!!cardId} onClose={onClose} width="max-w-2xl" labelledBy="card-title">
      {card ? <CardBody key={card.id} data={data} card={card} onClose={onClose} /> : <div className="p-6 text-sm text-ink-soft">This card was deleted or moved off the board.</div>}
    </Modal>
  );
}

function CardBody({ data, card, onClose }: { data: BoardData; card: Card; onClose: () => void }) {
  const boardId = data.board.id;
  const perms = new Set(data.permissions);
  const canEdit = perms.has("card:update");
  const [title, setTitle] = useState(card.title);
  const [description, setDescription] = useState(card.description);
  const [labelDraft, setLabelDraft] = useState("");
  const [confirm, setConfirm] = useState(false);
  const list = data.lists.find((l) => l.id === card.listId);

  useEffect(() => setTitle(card.title), [card.title]);
  useEffect(() => setDescription(card.description), [card.description]);

  const update = useBoardMutation(boardId, (v: CardInput) => api.updateCard(card.id, v), (d, v) => ({ ...d, cards: d.cards.map((c) => (c.id === card.id ? { ...c, ...v } : c)) }));
  const move = useBoardMutation(boardId, (listId: string) => api.moveCard(card.id, listId, data.cards.filter((c) => c.listId === listId && c.id !== card.id).length), (d, listId) => ({
    ...d,
    cards: d.cards.map((c) => (c.id === card.id ? { ...c, listId, position: Math.max(0, ...d.cards.filter((x) => x.listId === listId).map((x) => x.position)) + 1024 } : c)),
  }));
  const remove = useBoardMutation(boardId, () => api.deleteCard(card.id), (d) => ({ ...d, cards: d.cards.filter((c) => c.id !== card.id) }));

  const save = (v: CardInput) => canEdit && update.mutate(v);
  const assignee = data.members.find((m) => m.id === card.assigneeId);

  function addLabel() {
    const l = labelDraft.trim().toLowerCase().slice(0, 20);
    setLabelDraft("");
    if (!l || card.labels.includes(l) || card.labels.length >= 6) return;
    save({ labels: [...card.labels, l] });
  }

  return (
    <div className="grid md:grid-cols-[1fr_220px]">
      <div className="min-w-0 p-5 md:p-6">
        <div className="flex items-start gap-2">
          <span aria-hidden className="mt-2.5 h-3 w-3 shrink-0 rounded-full" style={{ background: PRIORITY_COLOR[card.priority] }} />
          {canEdit ? (
            <textarea
              id="card-title"
              value={title}
              maxLength={140}
              rows={1}
              onChange={(e) => setTitle(e.target.value.replace(/\n/g, ""))}
              onBlur={() => (title.trim() && title.trim() !== card.title ? save({ title: title.trim() }) : setTitle(card.title))}
              onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), (e.target as HTMLTextAreaElement).blur())}
              className="field-sizing-content min-w-0 flex-1 resize-none rounded-md px-1 text-xl font-bold leading-snug outline-none hover:bg-paper focus:bg-white focus:ring-2 focus:ring-cobalt/30"
              aria-label="Card title"
            />
          ) : (
            <h2 id="card-title" className="flex-1 text-xl font-bold leading-snug">
              {card.title}
            </h2>
          )}
          <button onClick={onClose} className="rounded-md p-1 text-ink-faint hover:bg-paper hover:text-ink" aria-label="Close card">
            <X className="h-5 w-5" />
          </button>
        </div>
        <p className="ml-6 mt-1 text-sm text-ink-soft">
          In <span className="font-semibold text-ink">{list?.title}</span>, updated {timeAgo(card.updatedAt)}
        </p>

        <h3 className="mt-6 text-sm font-bold">Description</h3>
        {canEdit ? (
          <textarea
            value={description}
            maxLength={4000}
            rows={5}
            onChange={(e) => setDescription(e.target.value)}
            onBlur={() => description !== card.description && save({ description })}
            placeholder="Add more detail: links, acceptance criteria, notes…"
            className="mt-2 w-full resize-y rounded-lg border border-line px-3 py-2 text-sm leading-relaxed outline-none focus:border-cobalt focus:ring-2 focus:ring-cobalt/20"
          />
        ) : (
          <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-ink-soft">{card.description || "No description."}</p>
        )}

        <h3 className="mt-6 text-sm font-bold">Labels</h3>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {card.labels.map((l) => (
            <span key={l} className="inline-flex items-center gap-1 rounded-md bg-paper px-2 py-1 text-xs font-medium text-ink-soft">
              {l}
              {canEdit && (
                <button onClick={() => save({ labels: card.labels.filter((x) => x !== l) })} className="text-ink-faint hover:text-ink" aria-label={`Remove label ${l}`}>
                  <X className="h-3 w-3" />
                </button>
              )}
            </span>
          ))}
          {canEdit && card.labels.length < 6 && (
            <input
              value={labelDraft}
              onChange={(e) => setLabelDraft(e.target.value)}
              onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                if (e.key === "Enter" || e.key === ",") {
                  e.preventDefault();
                  addLabel();
                }
              }}
              onBlur={addLabel}
              maxLength={20}
              placeholder="Add label"
              aria-label="Add a label"
              className="h-7 w-28 rounded-md border border-dashed border-line px-2 text-xs outline-none focus:border-cobalt"
            />
          )}
          {!canEdit && card.labels.length === 0 && <span className="text-sm text-ink-faint">None</span>}
        </div>
      </div>

      <aside className="grid content-start gap-5 border-t border-line bg-paper/60 p-5 md:rounded-r-2xl md:border-l md:border-t-0">
        <div>
          <div className="text-xs font-bold text-ink-soft">Priority</div>
          <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-lg bg-white p-1 ring-1 ring-line" role="radiogroup" aria-label="Priority">
            {PRIORITIES.map((p) => (
              <button
                key={p}
                role="radio"
                aria-checked={card.priority === p}
                disabled={!canEdit}
                onClick={() => card.priority !== p && save({ priority: p })}
                className={clsx("h-8 rounded-md text-xs font-semibold capitalize disabled:cursor-default", card.priority === p ? "text-white" : "text-ink-soft enabled:hover:bg-paper")}
                style={card.priority === p ? { background: PRIORITY_COLOR[p] } : undefined}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        <label className="grid gap-1.5 text-xs font-bold text-ink-soft">
          Due date
          <input
            type="date"
            value={card.dueDate ?? ""}
            disabled={!canEdit}
            onChange={(e) => save({ dueDate: e.target.value || null })}
            className="h-9 rounded-lg border border-line bg-white px-2 text-sm font-normal text-ink outline-none focus:border-cobalt disabled:bg-transparent"
          />
          {card.dueDate && <span className="font-medium text-ink-faint">{dueLabel(card.dueDate)}</span>}
        </label>

        <label className="grid gap-1.5 text-xs font-bold text-ink-soft">
          Assignee
          {canEdit ? (
            <select
              value={card.assigneeId ?? ""}
              onChange={(e) => save({ assigneeId: e.target.value || null })}
              className="h-9 rounded-lg border border-line bg-white px-2 text-sm font-normal text-ink outline-none focus:border-cobalt"
            >
              <option value="">Nobody yet</option>
              {data.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          ) : assignee ? (
            <span className="flex items-center gap-2 text-sm font-normal text-ink">
              <Avatar name={assignee.name} color={assignee.color} size={24} /> {assignee.name}
            </span>
          ) : (
            <span className="text-sm font-normal text-ink-faint">Nobody yet</span>
          )}
        </label>

        {perms.has("card:move") && (
          <label className="grid gap-1.5 text-xs font-bold text-ink-soft">
            List
            <select
              value={card.listId}
              onChange={(e) => move.mutate(e.target.value)}
              className="h-9 rounded-lg border border-line bg-white px-2 text-sm font-normal text-ink outline-none focus:border-cobalt"
            >
              {data.lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.title}
                </option>
              ))}
            </select>
          </label>
        )}

        {perms.has("card:delete") && (
          <Button variant="ghost" size="sm" className="justify-start text-[#b3262b] hover:bg-high/10 hover:text-[#b3262b]" onClick={() => setConfirm(true)}>
            <Trash2 className="h-4 w-4" /> Delete card
          </Button>
        )}
        {!canEdit && <p className="text-xs text-ink-faint">You're viewing this board as a viewer, so cards are read-only.</p>}
      </aside>

      <ConfirmDialog
        open={confirm}
        title="Delete this card?"
        body={`"${card.title}" will be removed for everyone on the board.`}
        confirmLabel="Delete card"
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false);
          onClose();
          remove.mutate(undefined);
        }}
      />
    </div>
  );
}
