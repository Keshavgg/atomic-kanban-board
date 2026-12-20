import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../lib/api";
import type { BoardData } from "../lib/types";
import { useToast } from "../components/ui";
import { useMe } from "../auth";

export const boardKey = (id: string) => ["board", id] as const;

/**
 * Loads a board and keeps it live: polls a tiny /version endpoint every 4s while the tab is visible
 * and refetches the board when someone else changed it.
 */
export function useBoard(boardId: string) {
  const qc = useQueryClient();
  const toast = useToast();
  const me = useMe();
  const board = useQuery({ queryKey: boardKey(boardId), queryFn: () => api.board(boardId) });
  const version = useQuery({
    queryKey: ["board-version", boardId],
    queryFn: () => api.version(boardId),
    refetchInterval: 4000,
    refetchIntervalInBackground: false,
    staleTime: 0,
    enabled: board.isSuccess,
  });
  const lastSeenActivity = useRef<string | null>(null);

  useEffect(() => {
    const v = version.data;
    const current = qc.getQueryData<BoardData>(boardKey(boardId));
    if (!v || !current) return;
    if (v.version > current.board.version && qc.isMutating({ mutationKey: boardKey(boardId) }) === 0) {
      const mine = me.data && v.lastActivity?.startsWith(me.data.name);
      if (v.lastActivity && !mine && v.lastActivity !== lastSeenActivity.current && Date.now() - (lastLocalWrite.get(boardId) ?? 0) > 3000) {
        toast(v.lastActivity);
      }
      lastSeenActivity.current = v.lastActivity;
      qc.invalidateQueries({ queryKey: boardKey(boardId) });
      qc.invalidateQueries({ queryKey: ["activity", boardId] });
    }
  }, [version.data, boardId, qc, toast, me.data]);

  return board;
}

const lastLocalWrite = new Map<string, number>();

/**
 * Wraps a board write with an optimistic update: the UI changes instantly, the API call runs,
 * and on failure we roll back and show the server's message (e.g. a 403 for viewers).
 */
export function useBoardMutation<V>(boardId: string, fn: (vars: V) => Promise<unknown>, optimistic?: (data: BoardData, vars: V) => BoardData) {
  const qc = useQueryClient();
  const toast = useToast();
  const key = boardKey(boardId);
  return useMutation({
    mutationKey: key,
    mutationFn: fn,
    onMutate: async (vars: V) => {
      lastLocalWrite.set(boardId, Date.now());
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<BoardData>(key);
      if (prev && optimistic) qc.setQueryData<BoardData>(key, optimistic(prev, vars));
      return { prev };
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(key, ctx.prev);
      toast(err instanceof ApiError ? err.message : "That change didn't save. Please try again.", "error");
    },
    onSettled: () => {
      lastLocalWrite.set(boardId, Date.now());
      // Only refetch once the last queued write has finished, so the board doesn't flicker.
      if (qc.isMutating({ mutationKey: key }) <= 1) {
        qc.invalidateQueries({ queryKey: key });
        qc.invalidateQueries({ queryKey: ["activity", boardId] });
        qc.invalidateQueries({ queryKey: ["boards"] });
      }
    },
  });
}
