import type { ActivityItem, BoardData, BoardSummary, BoardSummaryRow, Card, List, Priority, Role, User } from "./types";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data?.error?.message ?? "Something went wrong. Please try again.", data?.error?.code);
  return data as T;
}

export interface CardInput {
  title?: string;
  description?: string;
  priority?: Priority;
  dueDate?: string | null;
  assigneeId?: string | null;
  labels?: string[];
}

export const api = {
  me: () => call<{ user: User }>("GET", "/auth/me"),
  signup: (b: { name: string; email: string; password: string }) => call<{ user: User }>("POST", "/auth/signup", b),
  login: (b: { email: string; password: string }) => call<{ user: User }>("POST", "/auth/login", b),
  demo: (role: Role) => call<{ user: User }>("POST", "/auth/demo", { role }),
  logout: () => call<{ ok: true }>("POST", "/auth/logout"),

  boards: () => call<{ boards: BoardSummaryRow[] }>("GET", "/boards"),
  createBoard: (b: { name: string; color: string }) => call<{ id: string }>("POST", "/boards", b),
  board: (id: string) => call<BoardData>("GET", `/boards/${id}`),
  version: (id: string) => call<{ version: number; lastActivity: string | null }>("GET", `/boards/${id}/version`),
  updateBoard: (id: string, b: { name?: string; color?: string }) => call<BoardData>("PATCH", `/boards/${id}`, b),
  deleteBoard: (id: string) => call<void>("DELETE", `/boards/${id}`),
  resetDemo: (id: string) => call<{ ok: true }>("POST", `/boards/${id}/reset`),
  activity: (id: string) => call<{ items: ActivityItem[] }>("GET", `/boards/${id}/activity`),
  summary: (id: string, today: string) => call<BoardSummary>("POST", `/boards/${id}/summary`, { today }),

  addMember: (id: string, email: string, role: Role) => call<BoardData>("POST", `/boards/${id}/members`, { email, role }),
  setRole: (id: string, userId: string, role: Role) => call<BoardData>("PATCH", `/boards/${id}/members/${userId}`, { role }),
  removeMember: (id: string, userId: string) => call<void>("DELETE", `/boards/${id}/members/${userId}`),

  createList: (boardId: string, title: string) => call<List>("POST", `/boards/${boardId}/lists`, { title }),
  updateList: (id: string, b: { title?: string; isDone?: boolean }) => call<List>("PATCH", `/lists/${id}`, b),
  moveList: (id: string, index: number) => call<List>("POST", `/lists/${id}/move`, { index }),
  deleteList: (id: string) => call<void>("DELETE", `/lists/${id}`),

  createCard: (listId: string, b: CardInput & { title: string }) => call<Card>("POST", `/lists/${listId}/cards`, b),
  updateCard: (id: string, b: CardInput) => call<Card>("PATCH", `/cards/${id}`, b),
  moveCard: (id: string, listId: string, index: number) => call<Card>("POST", `/cards/${id}/move`, { listId, index }),
  deleteCard: (id: string) => call<void>("DELETE", `/cards/${id}`),
};
