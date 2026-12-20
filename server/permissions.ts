/**
 * Role-based access control. One table, used by the API (enforced) and sent to the UI (to hide controls).
 * The browser can never grant itself a permission: every write route calls `requireBoard(..., action)`.
 */
export type Role = "owner" | "member" | "viewer";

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

const MATRIX: Record<Role, ReadonlySet<Action>> = {
  viewer: new Set<Action>(["board:read", "board:summary"]),
  member: new Set<Action>([
    "board:read",
    "board:summary",
    "list:create",
    "list:update",
    "list:move",
    "card:create",
    "card:update",
    "card:move",
    "card:delete",
  ]),
  owner: new Set<Action>([
    "board:read",
    "board:summary",
    "board:update",
    "board:delete",
    "board:reset",
    "members:manage",
    "list:create",
    "list:update",
    "list:move",
    "list:delete",
    "card:create",
    "card:update",
    "card:move",
    "card:delete",
  ]),
};

export function can(role: Role | null | undefined, action: Action): boolean {
  return !!role && MATRIX[role].has(action);
}

export function permissionsFor(role: Role): Action[] {
  return [...MATRIX[role]];
}

export const ROLE_LABEL: Record<Role, string> = {
  owner: "Owner",
  member: "Member",
  viewer: "Viewer",
};
