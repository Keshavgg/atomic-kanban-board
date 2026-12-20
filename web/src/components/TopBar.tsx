import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { LogOut } from "lucide-react";
import { useMe, useSignOut } from "../auth";
import { Avatar, Logo } from "./ui";

export function TopBar({ children }: { children?: ReactNode }) {
  const me = useMe();
  const signOut = useSignOut();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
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

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-white/90 px-4 backdrop-blur">
      <Link to="/" className="rounded-md" aria-label="AtomicFlow home">
        <Logo />
      </Link>
      <div className="flex min-w-0 flex-1 items-center gap-2">{children}</div>
      {me.data && (
        <div className="relative" ref={ref}>
          <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-2 rounded-full p-0.5 pr-2 hover:bg-paper" aria-haspopup="menu" aria-expanded={open}>
            <Avatar name={me.data.name} color={me.data.color} size={30} />
            <span className="hidden text-sm font-semibold sm:inline">{me.data.name.split(" ")[0]}</span>
          </button>
          {open && (
            <div role="menu" className="anim-pop absolute right-0 top-11 w-64 rounded-xl border border-line bg-white p-1.5 shadow-xl">
              <div className="px-3 py-2">
                <div className="font-semibold">{me.data.name}</div>
                <div className="truncate text-sm text-ink-soft">{me.data.email}</div>
                {me.data.isDemo && <div className="mt-1 text-xs text-ink-faint">Demo account, shared with other visitors</div>}
              </div>
              <button role="menuitem" onClick={signOut} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium hover:bg-paper">
                <LogOut className="h-4 w-4" /> Sign out
              </button>
            </div>
          )}
        </div>
      )}
    </header>
  );
}
