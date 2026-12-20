import { useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ChevronRight } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useMe } from "../auth";
import type { Role } from "../lib/types";
import { Avatar, Button, Logo, RoleBadge } from "../components/ui";

const DEMOS: { role: Role; name: string; color: string; can: string }[] = [
  { role: "owner", name: "Aarav Mehta", color: "#6366f1", can: "Edits everything, manages lists and resets the demo." },
  { role: "member", name: "Riya Sharma", color: "#0ea5e9", can: "Adds, edits and drags cards. Can't delete lists or the board." },
  { role: "viewer", name: "Dev Patel", color: "#f59e0b", can: "Read-only. Can browse the board and run the AI summary." },
];

export default function LoginPage() {
  const me = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // While a sign-in is finishing, let it navigate itself (to the demo board, for example).
  if (me.data && !busy) return <Navigate to="/" replace />;
  const next = (location.state as { from?: string } | null)?.from ?? "/";

  async function finish(fn: () => Promise<{ user: unknown }>, key: string, goTo = next) {
    setError(null);
    setBusy(key);
    try {
      const { user } = await fn();
      qc.setQueryData(["me"], user);
      navigate(goTo, { replace: true }); // busy stays set so the redirect below can't race this navigation
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
      setBusy(null);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (mode === "signin") finish(() => api.login({ email: form.email, password: form.password }), "form");
    else finish(() => api.signup(form), "form", "/");
  }

  async function demo(role: Role) {
    setError(null);
    setBusy(role);
    try {
      const { user } = await api.demo(role);
      qc.setQueryData(["me"], user);
      const { boards } = await api.boards();
      const demoBoard = boards.find((b) => b.isDemo);
      navigate(demoBoard ? `/b/${demoBoard.id}` : "/", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't start the demo. Please try again.");
      setBusy(null);
    }
  }

  return (
    <div className="board-canvas min-h-full">
      <div className="mx-auto grid min-h-full max-w-6xl items-center gap-10 px-5 py-10 lg:grid-cols-[1.1fr_1fr] lg:gap-16">
        <section>
          <Logo className="text-xl" />
          <h1 className="mt-8 max-w-[18ch] text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-5xl">Your team's work, one board, the right access.</h1>
          <p className="mt-4 max-w-[52ch] text-[17px] leading-relaxed text-ink-soft">
            Drag cards between lists, decide who can edit and who can only look, and get a written status update of the whole board in one click.
          </p>

          <h2 className="mt-9 text-sm font-bold text-ink">Try the shared demo board as</h2>
          <ul className="mt-3 grid max-w-xl gap-2">
            {DEMOS.map((d) => (
              <li key={d.role}>
                <button
                  onClick={() => demo(d.role)}
                  disabled={!!busy}
                  className="group flex w-full items-center gap-3 rounded-xl border border-line bg-white px-3.5 py-3 text-left transition-colors hover:border-cobalt disabled:opacity-60"
                >
                  <Avatar name={d.name} color={d.color} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="font-bold">{d.name}</span>
                      <RoleBadge role={d.role} />
                    </span>
                    <span className="mt-0.5 block text-sm text-ink-soft">{d.can}</span>
                  </span>
                  {busy === d.role ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-cobalt border-r-transparent" /> : <ChevronRight className="h-5 w-5 text-ink-faint group-hover:text-cobalt" />}
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-3 max-w-xl text-sm text-ink-faint">Open a second role in a private window to watch changes arrive on the other screen.</p>
        </section>

        <section className="rounded-2xl border border-line bg-white p-6 shadow-[0_30px_60px_-40px_rgb(27_42_65/0.45)] sm:p-8">
          <div role="tablist" className="grid grid-cols-2 rounded-xl bg-paper p-1 text-sm font-semibold">
            {(["signin", "signup"] as const).map((m) => (
              <button
                key={m}
                role="tab"
                aria-selected={mode === m}
                onClick={() => {
                  setMode(m);
                  setError(null);
                }}
                className={clsx("h-9 rounded-lg", mode === m ? "bg-white text-ink shadow-sm" : "text-ink-soft hover:text-ink")}
              >
                {m === "signin" ? "Sign in" : "Create account"}
              </button>
            ))}
          </div>
          <form onSubmit={submit} className="mt-6 grid gap-4" noValidate>
            {mode === "signup" && (
              <Field label="Your name" value={form.name} onChange={(v) => setForm({ ...form, name: v })} autoComplete="name" />
            )}
            <Field label="Email" type="email" value={form.email} onChange={(v) => setForm({ ...form, email: v })} autoComplete="email" />
            <Field
              label="Password"
              type="password"
              value={form.password}
              onChange={(v) => setForm({ ...form, password: v })}
              autoComplete={mode === "signin" ? "current-password" : "new-password"}
              hint={mode === "signup" ? "At least 8 characters." : undefined}
            />
            {error && (
              <p role="alert" className="rounded-lg bg-high/10 px-3 py-2 text-sm font-medium text-[#b3262b]">
                {error}
              </p>
            )}
            <Button type="submit" variant="primary" className="mt-1 h-11" loading={busy === "form"} disabled={!!busy && busy !== "form"}>
              {mode === "signin" ? "Sign in" : "Create account"}
            </Button>
            <p className="text-center text-sm text-ink-soft">
              {mode === "signin" ? "New here? " : "Already have an account? "}
              <button type="button" className="font-semibold text-cobalt hover:underline" onClick={() => setMode(mode === "signin" ? "signup" : "signin")}>
                {mode === "signin" ? "Create an account" : "Sign in"}
              </button>
            </p>
          </form>
        </section>
      </div>
    </div>
  );
}

function Field({ label, value, onChange, type = "text", autoComplete, hint }: { label: string; value: string; onChange: (v: string) => void; type?: string; autoComplete?: string; hint?: string }) {
  return (
    <label className="grid gap-1.5 text-sm font-semibold">
      {label}
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        required
        className="h-11 rounded-lg border border-line bg-white px-3 text-[15px] font-normal outline-none transition-colors focus:border-cobalt focus:ring-2 focus:ring-cobalt/20"
      />
      {hint && <span className="text-xs font-normal text-ink-faint">{hint}</span>}
    </label>
  );
}
