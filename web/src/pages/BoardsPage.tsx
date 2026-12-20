import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { Plus, Users } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useMe, useSignOut } from "../auth";
import { TopBar } from "../components/TopBar";
import { Button, Modal, RoleBadge, Spinner, useToast } from "../components/ui";
import { timeAgo } from "../lib/dates";

export const BOARD_COLORS = ["#6366f1", "#2f5bea", "#0ea5e9", "#0f9f8f", "#3a9d5d", "#d97706", "#e5484d", "#c026d3", "#1b2a41"];

export default function BoardsPage() {
  const me = useMe();
  const signOut = useSignOut();
  const boards = useQuery({ queryKey: ["boards"], queryFn: api.boards });
  const [creating, setCreating] = useState(false);

  return (
    <div className="min-h-full">
      <TopBar />
      <main className="mx-auto max-w-6xl px-5 py-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-3xl font-extrabold tracking-tight">Your boards</h1>
            <p className="mt-1 text-ink-soft">Pick up where your team left off.</p>
          </div>
          {!me.data?.isDemo && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" /> New board
            </Button>
          )}
        </div>

        {me.data?.isDemo && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-cobalt/30 bg-cobalt-tint px-4 py-3 text-sm">
            <span>You're on a shared demo account, so new boards are switched off. Create a free account to make your own boards and invite people.</span>
            <Button size="sm" onClick={signOut}>
              Create an account
            </Button>
          </div>
        )}

        {boards.isPending ? (
          <div className="mt-16 flex justify-center text-ink-faint">
            <Spinner />
          </div>
        ) : boards.isError ? (
          <p className="mt-10 text-high">{(boards.error as Error).message}</p>
        ) : (
          <ul className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {boards.data.boards.map((b) => {
              const pct = b.cardCount ? Math.round((b.doneCount / b.cardCount) * 100) : 0;
              return (
                <li key={b.id}>
                  <Link to={`/b/${b.id}`} className="group block overflow-hidden rounded-2xl border border-line bg-white transition-colors hover:border-ink/30">
                    <div className="h-2" style={{ background: b.color }} />
                    <div className="p-4">
                      <div className="flex items-start justify-between gap-2">
                        <h2 className="text-lg font-bold leading-snug group-hover:text-cobalt">{b.name}</h2>
                        <RoleBadge role={b.role} />
                      </div>
                      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-paper" aria-hidden>
                        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: b.color }} />
                      </div>
                      <div className="mt-2 flex items-center justify-between text-sm text-ink-soft">
                        <span>
                          {b.doneCount} of {b.cardCount} cards done
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Users className="h-3.5 w-3.5" /> {b.memberCount}
                        </span>
                      </div>
                      <div className="mt-1 text-xs text-ink-faint">
                        {b.isDemo ? "Shared demo board, updated " : "Updated "}{timeAgo(b.updatedAt)}
                      </div>
                    </div>
                  </Link>
                </li>
              );
            })}
            {!me.data?.isDemo && (
              <li>
                <button
                  onClick={() => setCreating(true)}
                  className="flex h-full min-h-[148px] w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-line text-ink-soft hover:border-cobalt hover:text-cobalt"
                >
                  <Plus className="h-6 w-6" />
                  <span className="font-semibold">Create a board</span>
                </button>
              </li>
            )}
          </ul>
        )}
      </main>
      <NewBoardDialog open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}

function NewBoardDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [name, setName] = useState("");
  const [color, setColor] = useState(BOARD_COLORS[1]);
  const [error, setError] = useState<string | null>(null);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const create = useMutation({
    mutationFn: () => api.createBoard({ name: name.trim(), color }),
    onSuccess: ({ id }) => {
      qc.invalidateQueries({ queryKey: ["boards"] });
      toast("Board created", "success");
      onClose();
      setName("");
      navigate(`/b/${id}`);
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Couldn't create the board."),
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Give the board a name.");
    setError(null);
    create.mutate();
  }
  return (
    <Modal open={open} onClose={onClose} title="Create a board" width="max-w-md">
      <form onSubmit={submit} className="grid gap-4 p-5">
        <label className="grid gap-1.5 text-sm font-semibold">
          Board name
          <input
            data-autofocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            placeholder="e.g. Website relaunch"
            className="h-11 rounded-lg border border-line px-3 text-[15px] font-normal outline-none focus:border-cobalt focus:ring-2 focus:ring-cobalt/20"
          />
        </label>
        <fieldset>
          <legend className="text-sm font-semibold">Colour</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {BOARD_COLORS.map((c) => (
              <button
                type="button"
                key={c}
                onClick={() => setColor(c)}
                aria-label={`Colour ${c}`}
                aria-pressed={color === c}
                className={clsx("h-8 w-8 rounded-full ring-offset-2", color === c && "ring-2 ring-ink")}
                style={{ background: c }}
              />
            ))}
          </div>
        </fieldset>
        <p className="text-sm text-ink-soft">It starts with To do, In progress and Done lists. You'll be its owner.</p>
        {error && <p className="text-sm font-medium text-high">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={create.isPending}>
            Create board
          </Button>
        </div>
      </form>
    </Modal>
  );
}
