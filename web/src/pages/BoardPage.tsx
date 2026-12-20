import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ArrowLeft, Eye, History, MoreHorizontal, RotateCcw, Search, Sparkles, Trash2, UserPlus, X } from "lucide-react";
import { api, ApiError } from "../lib/api";
import type { BoardData, Priority } from "../lib/types";
import { boardKey, useBoard, useBoardMutation } from "../hooks/useBoard";
import { TopBar } from "../components/TopBar";
import { BoardCanvas, filtersActive, type Filters } from "../components/BoardCanvas";
import { CardModal } from "../components/CardModal";
import { SummaryPanel } from "../components/SummaryPanel";
import { ShareDialog } from "../components/ShareDialog";
import { ActivityPanel } from "../components/ActivityPanel";
import { Avatar, Button, ConfirmDialog, RoleBadge, Spinner, useToast } from "../components/ui";
import { BOARD_COLORS } from "./BoardsPage";

export default function BoardPage() {
  const { boardId = "" } = useParams();
  const board = useBoard(boardId);

  if (board.isPending)
    return (
      <div className="flex h-full flex-col">
        <TopBar />
        <div className="flex flex-1 items-center justify-center text-ink-faint">
          <Spinner className="h-7 w-7" />
        </div>
      </div>
    );
  if (board.isError) {
    const status = board.error instanceof ApiError ? board.error.status : 0;
    return (
      <div className="flex h-full flex-col">
        <TopBar />
        <div className="mx-auto mt-24 max-w-md px-5 text-center">
          <h1 className="text-2xl font-extrabold">{status === 404 ? "This board isn't available" : "Couldn't load the board"}</h1>
          <p className="mt-2 text-ink-soft">{status === 404 ? "It may have been deleted, or you're no longer a member." : (board.error as Error).message}</p>
          <Link to="/" className="mt-6 inline-flex h-10 items-center rounded-lg bg-cobalt px-4 font-semibold text-white">
            Back to your boards
          </Link>
        </div>
      </div>
    );
  }
  return <Board data={board.data} />;
}

function Board({ data }: { data: BoardData }) {
  const perms = new Set(data.permissions);
  const [filters, setFilters] = useState<Filters>({ q: "", priority: "all", assignee: "all" });
  const [openCard, setOpenCard] = useState<string | null>(null);
  const [panel, setPanel] = useState<"summary" | "activity" | null>(null);
  const [sharing, setSharing] = useState(false);
  const isViewer = data.myRole === "viewer";
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.title = `${data.board.name} | AtomicFlow`;
    return () => {
      document.title = "AtomicFlow";
    };
  }, [data.board.name]);

  // "/" focuses search, like most tools.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName)) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex h-full flex-col">
      <TopBar>
        <Link to="/" className="ml-2 hidden items-center gap-1 rounded-md px-2 py-1 text-sm font-semibold text-ink-soft hover:bg-paper hover:text-ink md:inline-flex">
          <ArrowLeft className="h-4 w-4" /> Boards
        </Link>
      </TopBar>

      <div className="border-b border-line bg-white" style={{ boxShadow: `inset 0 3px 0 ${data.board.color}` }}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pb-2.5 pt-3.5">
          <BoardTitle data={data} />
          <RoleBadge role={data.myRole} />
          <div className="ml-auto flex items-center gap-1.5">
            <button onClick={() => setSharing(true)} className="mr-1 flex -space-x-1.5 rounded-full" aria-label="See people on this board">
              {data.members.slice(0, 4).map((m) => (
                <Avatar key={m.id} name={m.name} color={m.color} size={30} title={`${m.name} (${m.role})`} />
              ))}
              {data.members.length > 4 && <span className="flex h-[30px] w-[30px] items-center justify-center rounded-full bg-column text-xs font-bold ring-2 ring-white">+{data.members.length - 4}</span>}
            </button>
            {perms.has("members:manage") && (
              <Button size="sm" onClick={() => setSharing(true)} aria-label="Share board">
                <UserPlus className="h-4 w-4" /> <span className="hidden sm:inline">Share</span>
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setPanel("activity")} aria-label="Activity">
              <History className="h-4 w-4" /> <span className="hidden lg:inline">Activity</span>
            </Button>
            <Button size="sm" variant="primary" onClick={() => setPanel("summary")}>
              <Sparkles className="h-4 w-4" /> AI summary
            </Button>
            <BoardMenu data={data} />
          </div>
        </div>
        <FilterBar data={data} filters={filters} setFilters={setFilters} searchRef={searchRef} />
      </div>

      {isViewer && (
        <div className="flex items-center gap-2 border-b border-line bg-cobalt-tint px-4 py-2 text-sm">
          <Eye className="h-4 w-4 shrink-0 text-cobalt" />
          You're a viewer here: you can open cards and run the AI summary, but you can't change anything.
        </div>
      )}
      {!isViewer && filtersActive(filters) && (
        <div className="border-b border-line bg-medium/10 px-4 py-1.5 text-xs font-medium text-[#8a5a00]">Dragging is paused while filters are on, so cards don't land in the wrong place.</div>
      )}

      <BoardCanvas data={data} filters={filters} onOpenCard={setOpenCard} />

      <CardModal data={data} cardId={openCard} onClose={() => setOpenCard(null)} />
      <SummaryPanel boardId={data.board.id} version={data.board.version} open={panel === "summary"} onClose={() => setPanel(null)} />
      <ActivityPanel boardId={data.board.id} open={panel === "activity"} onClose={() => setPanel(null)} />
      <ShareDialog data={data} open={sharing} onClose={() => setSharing(false)} />
    </div>
  );
}

function BoardTitle({ data }: { data: BoardData }) {
  const canEdit = data.permissions.includes("board:update");
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(data.board.name);
  const update = useBoardMutation(data.board.id, (n: string) => api.updateBoard(data.board.id, { name: n }), (d, n) => ({ ...d, board: { ...d.board, name: n } }));
  useEffect(() => setName(data.board.name), [data.board.name]);
  const save = () => {
    setEditing(false);
    const n = name.trim();
    if (n && n !== data.board.name) update.mutate(n);
    else setName(data.board.name);
  };
  if (editing)
    return (
      <input
        autoFocus
        value={name}
        maxLength={80}
        onChange={(e) => setName(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter") save();
          if (e.key === "Escape") {
            setName(data.board.name);
            setEditing(false);
          }
        }}
        aria-label="Board name"
        className="h-9 min-w-0 rounded-md border border-cobalt px-2 text-xl font-extrabold outline-none"
      />
    );
  return (
    <h1
      className={clsx("min-w-0 truncate rounded-md px-1 text-xl font-extrabold tracking-tight", canEdit && "cursor-text hover:bg-paper")}
      onClick={() => canEdit && setEditing(true)}
      title={canEdit ? "Click to rename" : undefined}
    >
      {data.board.name}
    </h1>
  );
}

function FilterBar({ data, filters, setFilters, searchRef }: { data: BoardData; filters: Filters; setFilters: (f: Filters) => void; searchRef: React.RefObject<HTMLInputElement | null> }) {
  const priorities: (Priority | "all")[] = ["all", "high", "medium", "low"];
  return (
    <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
      <label className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
        <input
          ref={searchRef}
          value={filters.q}
          onChange={(e) => setFilters({ ...filters, q: e.target.value })}
          placeholder="Search cards"
          aria-label="Search cards by title, description, label or person"
          className="h-8 w-48 rounded-lg border border-line bg-paper/60 pl-8 pr-2 text-sm outline-none focus:border-cobalt focus:bg-white sm:w-60"
        />
      </label>
      <div className="flex rounded-lg border border-line p-0.5" role="group" aria-label="Filter by priority">
        {priorities.map((p) => (
          <button
            key={p}
            onClick={() => setFilters({ ...filters, priority: p })}
            aria-pressed={filters.priority === p}
            className={clsx("h-7 rounded-md px-2.5 text-xs font-semibold", filters.priority === p ? "bg-ink text-white" : "text-ink-soft hover:bg-paper")}
          >
            {p === "all" ? "Any priority" : p[0].toUpperCase() + p.slice(1)}
          </button>
        ))}
      </div>
      <select
        value={filters.assignee}
        onChange={(e) => setFilters({ ...filters, assignee: e.target.value })}
        aria-label="Filter by assignee"
        className="h-8 rounded-lg border border-line bg-white px-2 text-xs font-semibold text-ink-soft"
      >
        <option value="all">Anyone</option>
        <option value="none">Unassigned</option>
        {data.members.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
      {filtersActive(filters) && (
        <button onClick={() => setFilters({ q: "", priority: "all", assignee: "all" })} className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-cobalt hover:bg-cobalt-tint">
          <X className="h-3.5 w-3.5" /> Clear filters
        </button>
      )}
    </div>
  );
}

function BoardMenu({ data }: { data: BoardData }) {
  const perms = new Set(data.permissions);
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<"delete" | "reset" | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const recolor = useBoardMutation(data.board.id, (c: string) => api.updateBoard(data.board.id, { color: c }), (d, c) => ({ ...d, board: { ...d.board, color: c } }));
  const del = useMutation({
    mutationFn: () => api.deleteBoard(data.board.id),
    onSuccess: () => {
      qc.removeQueries({ queryKey: boardKey(data.board.id) });
      qc.invalidateQueries({ queryKey: ["boards"] });
      toast("Board deleted", "success");
      navigate("/");
    },
    onError: (e) => toast(e instanceof ApiError ? e.message : "Couldn't delete the board.", "error"),
  });
  const reset = useMutation({
    mutationFn: () => api.resetDemo(data.board.id),
    onSuccess: (fresh) => {
      qc.setQueryData(boardKey(data.board.id), fresh);
      setConfirm(null);
      toast("Demo board reset", "success");
    },
    onError: (e) => toast(e instanceof ApiError ? e.message : "Couldn't reset the board.", "error"),
  });
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const canReset = perms.has("board:reset") && data.board.isDemo;
  const canDelete = perms.has("board:delete") && !data.board.isDemo;
  const canColor = perms.has("board:update");
  if (!canReset && !canDelete && !canColor) return null;

  return (
    <div className="relative" ref={ref}>
      <Button size="sm" variant="ghost" onClick={() => setOpen((o) => !o)} aria-label="Board options" aria-haspopup="menu" aria-expanded={open}>
        <MoreHorizontal className="h-4 w-4" />
      </Button>
      {open && (
        <div role="menu" className="anim-pop absolute right-0 top-10 z-30 w-60 rounded-xl border border-line bg-white p-1.5 text-sm shadow-xl">
          {canColor && (
            <div className="px-3 py-2">
              <div className="text-xs font-semibold text-ink-soft">Board colour</div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {BOARD_COLORS.map((c) => (
                  <button key={c} onClick={() => recolor.mutate(c)} aria-label={`Colour ${c}`} aria-pressed={data.board.color === c} className={clsx("h-6 w-6 rounded-full ring-offset-1", data.board.color === c && "ring-2 ring-ink")} style={{ background: c }} />
                ))}
              </div>
            </div>
          )}
          {canReset && (
            <button role="menuitem" onClick={() => { setOpen(false); setConfirm("reset"); }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-paper">
              <RotateCcw className="h-4 w-4" /> Reset demo board
            </button>
          )}
          {canDelete && (
            <button role="menuitem" onClick={() => { setOpen(false); setConfirm("delete"); }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[#b3262b] hover:bg-high/10">
              <Trash2 className="h-4 w-4" /> Delete board
            </button>
          )}
        </div>
      )}
      <ConfirmDialog
        open={confirm === "delete"}
        title={`Delete "${data.board.name}"?`}
        body="All lists and cards on it will be deleted for everyone. This can't be undone."
        confirmLabel="Delete board"
        busy={del.isPending}
        onCancel={() => setConfirm(null)}
        onConfirm={() => del.mutate()}
      />
      <ConfirmDialog
        open={confirm === "reset"}
        title="Reset the demo board?"
        body="Every visitor shares this board. Resetting puts back the original lists and cards with fresh due dates."
        confirmLabel="Reset board"
        busy={reset.isPending}
        onCancel={() => setConfirm(null)}
        onConfirm={() => reset.mutate()}
      />
    </div>
  );
}
