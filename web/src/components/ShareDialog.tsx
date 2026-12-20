import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../lib/api";
import type { BoardData, Role } from "../lib/types";
import { useMe } from "../auth";
import { boardKey } from "../hooks/useBoard";
import { Avatar, Button, Modal, RoleBadge, useToast } from "./ui";

const ROLE_HELP: Record<Role, string> = {
  owner: "Everything, including people and deleting the board",
  member: "Add, edit, move and delete cards; add and rename lists",
  viewer: "Read-only; can run the AI summary",
};

export function ShareDialog({ data, open, onClose }: { data: BoardData; open: boolean; onClose: () => void }) {
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [error, setError] = useState<string | null>(null);
  const isOwner = data.permissions.includes("members:manage");
  const locked = data.board.isDemo;
  const key = boardKey(data.board.id);

  const onErr = (err: unknown) => setError(err instanceof ApiError ? err.message : "That didn't work. Please try again.");
  const add = useMutation({
    mutationFn: () => api.addMember(data.board.id, email.trim(), role),
    onSuccess: (b) => {
      qc.setQueryData(key, b);
      toast(`Added ${email.trim()} as ${role}`, "success");
      setEmail("");
      setError(null);
    },
    onError: onErr,
  });
  const setMemberRole = useMutation({
    mutationFn: (v: { userId: string; role: Role }) => api.setRole(data.board.id, v.userId, v.role),
    onSuccess: (b) => {
      qc.setQueryData(key, b);
      setError(null);
    },
    onError: onErr,
  });
  const remove = useMutation({
    mutationFn: (userId: string) => api.removeMember(data.board.id, userId),
    onSuccess: (_r, userId) => {
      if (userId === me.data?.id) {
        qc.invalidateQueries({ queryKey: ["boards"] });
        navigate("/");
        toast("You left the board", "success");
        return;
      }
      qc.invalidateQueries({ queryKey: key });
      setError(null);
    },
    onError: onErr,
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!email.trim()) return setError("Enter the email of someone with an AtomicFlow account.");
    add.mutate();
  }

  return (
    <Modal open={open} onClose={onClose} title={isOwner ? "Share this board" : "People on this board"} width="max-w-lg">
      <div className="p-5">
        {locked && <p className="mb-4 rounded-lg bg-cobalt-tint px-3 py-2 text-sm">This is the shared demo board, so its team is fixed. Create your own account and board to try inviting people and changing roles.</p>}
        {isOwner && !locked && (
          <form onSubmit={submit} className="mb-5">
            <label htmlFor="share-email" className="text-sm font-semibold">
              Add someone by email
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                id="share-email"
                data-autofocus
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.com"
                className="h-10 min-w-0 flex-1 rounded-lg border border-line px-3 text-sm outline-none focus:border-cobalt focus:ring-2 focus:ring-cobalt/20"
              />
              <select value={role} onChange={(e) => setRole(e.target.value as Role)} aria-label="Role for the new person" className="h-10 rounded-lg border border-line bg-white px-2 text-sm">
                <option value="member">Member</option>
                <option value="viewer">Viewer</option>
                <option value="owner">Owner</option>
              </select>
              <Button type="submit" variant="primary" loading={add.isPending}>
                Add
              </Button>
            </div>
            <p className="mt-1.5 text-xs text-ink-soft">
              {ROLE_HELP[role]}. They need an AtomicFlow account first.
              {me.data?.isDemo && " Demo accounts you can add: member@atomicflow.demo, viewer@atomicflow.demo."}
            </p>
          </form>
        )}
        {error && (
          <p role="alert" className="mb-4 rounded-lg bg-high/10 px-3 py-2 text-sm font-medium text-[#b3262b]">
            {error}
          </p>
        )}
        <ul className="divide-y divide-line">
          {data.members.map((m) => {
            const isMe = m.id === me.data?.id;
            const soleOwner = m.role === "owner" && data.members.filter((x) => x.role === "owner").length === 1;
            return (
              <li key={m.id} className="flex items-center gap-3 py-2.5">
                <Avatar name={m.name} color={m.color} size={34} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">
                    {m.name}
                    {isMe && <span className="font-normal text-ink-faint"> (you)</span>}
                  </div>
                  <div className="truncate text-xs text-ink-soft">{m.email}</div>
                </div>
                {isOwner && !locked ? (
                  <>
                    <select
                      value={m.role}
                      onChange={(e) => setMemberRole.mutate({ userId: m.id, role: e.target.value as Role })}
                      aria-label={`Role for ${m.name}`}
                      disabled={soleOwner}
                      title={soleOwner ? "Every board needs at least one owner" : undefined}
                      className="h-8 rounded-lg border border-line bg-white px-2 text-sm disabled:opacity-60"
                    >
                      <option value="owner">Owner</option>
                      <option value="member">Member</option>
                      <option value="viewer">Viewer</option>
                    </select>
                    {!soleOwner && (
                      <button onClick={() => remove.mutate(m.id)} className="rounded-md px-2 py-1 text-xs font-semibold text-ink-soft hover:bg-high/10 hover:text-[#b3262b]">
                        {isMe ? "Leave" : "Remove"}
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <RoleBadge role={m.role} />
                    {isMe && !locked && (
                      <button onClick={() => remove.mutate(m.id)} className="rounded-md px-2 py-1 text-xs font-semibold text-ink-soft hover:bg-high/10 hover:text-[#b3262b]">
                        Leave
                      </button>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </Modal>
  );
}
