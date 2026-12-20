export type Role = "owner" | "member" | "viewer";
export type Priority = "low" | "medium" | "high";
export type Action =
  | "board:read"
  | "board:summary"
  | "board:update"
  | "board:delete"
  | "board:reset"
  | "members:manage"
  | "list:create"
  | "list:update"
  | "list:move"
  | "list:delete"
  | "card:create"
  | "card:update"
  | "card:move"
  | "card:delete";

export interface User {
  id: string;
  email: string;
  name: string;
  color: string;
  isDemo: boolean;
}
export interface Member extends User {
  role: Role;
}
export interface List {
  id: string;
  title: string;
  isDone: boolean;
  position: number;
}
export interface Card {
  id: string;
  listId: string;
  title: string;
  description: string;
  priority: Priority;
  dueDate: string | null;
  assigneeId: string | null;
  labels: string[];
  position: number;
  updatedAt: string;
}
export interface BoardData {
  board: { id: string; name: string; color: string; isDemo: boolean; version: number; updatedAt: string };
  myRole: Role;
  permissions: Action[];
  members: Member[];
  lists: List[];
  cards: Card[];
}
export interface BoardSummaryRow {
  id: string;
  name: string;
  color: string;
  isDemo: boolean;
  updatedAt: string;
  role: Role;
  cardCount: number;
  doneCount: number;
  memberCount: number;
}
export interface ActivityItem {
  id: number;
  message: string;
  createdAt: string;
  userName: string | null;
  userColor: string | null;
}
export interface BoardSummary {
  boardName: string;
  today: string;
  health: "on_track" | "at_risk" | "off_track";
  headline: string;
  narrative: string;
  source: "ai" | "rules";
  model?: string;
  generatedAt: string;
  stats: { total: number; done: number; open: number; completion: number; overdue: number; dueSoon: number; highOpen: number; unassigned: number };
  overdue: { id: string; title: string; assignee: string | null; daysLate: number; priority: string }[];
  dueSoon: { id: string; title: string; assignee: string | null; inDays: number }[];
  bottleneck: { listTitle: string; count: number; share: number } | null;
  workload: { name: string; open: number; high: number; overdue: number }[];
  actions: string[];
}
