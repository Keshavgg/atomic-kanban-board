import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { api } from "../lib/api";
import { timeAgo } from "../lib/dates";
import { Avatar, SidePanel, Spinner } from "./ui";

export function ActivityPanel({ boardId, open, onClose }: { boardId: string; open: boolean; onClose: () => void }) {
  const q = useQuery({ queryKey: ["activity", boardId], queryFn: () => api.activity(boardId), enabled: open });
  return (
    <SidePanel open={open} onClose={onClose} title="Activity" icon={<History className="h-5 w-5 text-ink-soft" />}>
      {q.isPending ? (
        <div className="flex h-40 items-center justify-center text-ink-faint">
          <Spinner />
        </div>
      ) : q.isError ? (
        <p className="p-5 text-sm text-high">{(q.error as Error).message}</p>
      ) : q.data.items.length === 0 ? (
        <p className="p-5 text-sm text-ink-soft">Nothing has happened on this board yet.</p>
      ) : (
        <ol className="grid gap-4 p-5">
          {q.data.items.map((a) => (
            <li key={a.id} className="flex gap-3 text-sm">
              <Avatar name={a.userName ?? "?"} color={a.userColor ?? "#7a879b"} size={28} />
              <div className="min-w-0">
                <p className="leading-snug">
                  <span className="font-semibold">{a.userName ?? "Someone"}</span> {a.message}
                </p>
                <time className="text-xs text-ink-faint" dateTime={a.createdAt}>
                  {timeAgo(a.createdAt)}
                </time>
              </div>
            </li>
          ))}
        </ol>
      )}
    </SidePanel>
  );
}
