import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { RefreshCw, Sparkles } from "lucide-react";
import { api } from "../lib/api";
import { todayLocal, timeAgo } from "../lib/dates";
import type { BoardSummary } from "../lib/types";
import { Button, SidePanel, Spinner } from "./ui";

const HEALTH = {
  on_track: { word: "On track", color: "var(--color-low)", bg: "bg-low/10" },
  at_risk: { word: "At risk", color: "var(--color-medium)", bg: "bg-medium/12" },
  off_track: { word: "Off track", color: "var(--color-high)", bg: "bg-high/10" },
} as const;

export function SummaryPanel({ boardId, version, open, onClose }: { boardId: string; version: number; open: boolean; onClose: () => void }) {
  const q = useQuery({
    queryKey: ["summary", boardId, version],
    queryFn: () => api.summary(boardId, todayLocal()),
    enabled: open,
    staleTime: 60_000,
  });
  return (
    <SidePanel open={open} onClose={onClose} title="AI board summary" icon={<Sparkles className="h-5 w-5 text-cobalt" />}>
      {q.isPending ? (
        <div className="flex h-64 flex-col items-center justify-center gap-3 text-sm text-ink-soft">
          <Spinner className="h-6 w-6 text-cobalt" />
          Reading the board…
        </div>
      ) : q.isError ? (
        <div className="p-5 text-sm">
          <p className="text-high">{(q.error as Error).message}</p>
          <Button className="mt-3" size="sm" onClick={() => q.refetch()}>
            Try again
          </Button>
        </div>
      ) : (
        <SummaryBody s={q.data} refreshing={q.isFetching} onRefresh={() => q.refetch()} />
      )}
    </SidePanel>
  );
}

function Ring({ pct, color }: { pct: number; color: string }) {
  const r = 30;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 76 76" className="h-[88px] w-[88px] -rotate-90" aria-hidden>
      <circle cx="38" cy="38" r={r} fill="none" stroke="var(--color-column)" strokeWidth="9" />
      <circle cx="38" cy="38" r={r} fill="none" stroke={color} strokeWidth="9" strokeLinecap="round" strokeDasharray={`${(pct / 100) * c} ${c}`} />
    </svg>
  );
}

function SummaryBody({ s, refreshing, onRefresh }: { s: BoardSummary; refreshing: boolean; onRefresh: () => void }) {
  const h = HEALTH[s.health];
  const maxOpen = Math.max(1, ...s.workload.map((w) => w.open));
  return (
    <div className="pb-6">
      <section className={clsx("px-5 pb-5 pt-5", h.bg)}>
        <div className="flex items-center gap-4">
          <div className="relative shrink-0">
            <Ring pct={s.stats.completion} color={h.color} />
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-xl font-extrabold leading-none">{s.stats.completion}%</span>
              <span className="text-[10px] font-semibold text-ink-soft">done</span>
            </div>
          </div>
          <div className="min-w-0">
            <div className="text-3xl font-extrabold tracking-tight" style={{ color: h.color }}>
              {h.word}
            </div>
            <p className="mt-1 text-sm font-semibold leading-snug">{s.headline}</p>
          </div>
        </div>
        <p className="mt-4 text-[15px] leading-relaxed text-ink">{s.narrative}</p>
      </section>

      <dl className="grid grid-cols-4 border-y border-line text-center">
        {[
          ["Open", s.stats.open],
          ["Overdue", s.stats.overdue],
          ["Due soon", s.stats.dueSoon],
          ["High", s.stats.highOpen],
        ].map(([label, n]) => (
          <div key={label} className="border-r border-line py-3 last:border-r-0">
            <dt className="text-xs text-ink-soft">{label}</dt>
            <dd className={clsx("text-xl font-extrabold", label === "Overdue" && Number(n) > 0 && "text-high")}>{n}</dd>
          </div>
        ))}
      </dl>

      <section className="px-5 pt-5">
        <h3 className="text-sm font-bold">Do next</h3>
        <ol className="mt-2 grid gap-2">
          {s.actions.map((a, i) => (
            <li key={i} className="flex gap-2.5 text-sm leading-snug">
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ink text-[11px] font-bold text-white">{i + 1}</span>
              {a}
            </li>
          ))}
        </ol>
      </section>

      {s.overdue.length > 0 && (
        <section className="px-5 pt-6">
          <h3 className="text-sm font-bold">Late cards</h3>
          <ul className="mt-2 divide-y divide-line rounded-lg border border-line">
            {s.overdue.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{o.title}</span>
                  <span className="text-xs text-ink-soft">{o.assignee ?? "Unassigned"}, {o.priority} priority</span>
                </span>
                <span className="shrink-0 text-xs font-bold text-high">{o.daysLate}d late</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {s.workload.length > 0 && (
        <section className="px-5 pt-6">
          <h3 className="text-sm font-bold">Open work by person</h3>
          <ul className="mt-2 grid gap-2">
            {s.workload.map((w) => (
              <li key={w.name} className="grid grid-cols-[110px_1fr_28px] items-center gap-2 text-sm">
                <span className="truncate">{w.name}</span>
                <span className="h-2.5 overflow-hidden rounded-full bg-column">
                  <span className="block h-full rounded-full bg-cobalt" style={{ width: `${(w.open / maxOpen) * 100}%` }} />
                </span>
                <span className="text-right font-semibold">{w.open}</span>
              </li>
            ))}
          </ul>
          {s.bottleneck && (
            <p className="mt-3 text-sm text-ink-soft">
              {s.bottleneck.listTitle} holds {s.bottleneck.share}% of open cards.
            </p>
          )}
        </section>
      )}

      <footer className="mx-5 mt-7 flex items-center justify-between gap-3 border-t border-line pt-4 text-xs text-ink-faint">
        <span>
          {s.source === "ai" ? `Written by ${s.model} from the numbers above` : "Written from the board's numbers, no AI service connected"}, {timeAgo(s.generatedAt)}
        </span>
        <Button size="sm" variant="ghost" onClick={onRefresh} disabled={refreshing} aria-label="Refresh summary">
          <RefreshCw className={clsx("h-4 w-4", refreshing && "animate-spin")} />
        </Button>
      </footer>
    </div>
  );
}
