import { forwardRef, type HTMLAttributes } from "react";
import clsx from "clsx";
import { AlignLeft, CalendarClock } from "lucide-react";
import type { Card, Member } from "../lib/types";
import { daysFromToday, dueLabel } from "../lib/dates";
import { Avatar } from "./ui";

export const PRIORITY_COLOR = { high: "var(--color-high)", medium: "var(--color-medium)", low: "var(--color-low)" } as const;
export const PRIORITY_LABEL = { high: "High priority", medium: "Medium priority", low: "Low priority" } as const;

type Props = HTMLAttributes<HTMLDivElement> & {
  card: Card;
  assignee?: Member;
  done?: boolean;
  dragging?: boolean;
  overlay?: boolean;
};

/** Presentational card. Drag wiring lives in BoardCanvas so this stays reusable for the drag overlay. */
export const CardTile = forwardRef<HTMLDivElement, Props>(function CardTile({ card, assignee, done, dragging, overlay, className, ...rest }, ref) {
  const days = card.dueDate ? daysFromToday(card.dueDate) : null;
  const late = days !== null && days < 0 && !done;
  const soon = days !== null && days >= 0 && days <= 1 && !done;
  return (
    <div
      ref={ref}
      {...rest}
      className={clsx(
        "group relative cursor-pointer select-none overflow-hidden rounded-lg border border-line bg-white py-2.5 pl-4 pr-3 text-left outline-none",
        "hover:border-ink/25 focus-visible:ring-2 focus-visible:ring-cobalt",
        dragging && "opacity-40",
        overlay && "rotate-[1.5deg] cursor-grabbing shadow-[0_18px_40px_-16px_rgb(27_42_65/0.55)]",
        className,
      )}
    >
      <span aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ background: PRIORITY_COLOR[card.priority] }} />
      <span className="sr-only">{PRIORITY_LABEL[card.priority]}. </span>
      <p className={clsx("text-[14px] font-semibold leading-snug", done && "text-ink-soft line-through decoration-ink/30")}>{card.title}</p>
      {card.labels.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {card.labels.slice(0, 3).map((l) => (
            <span key={l} className="rounded bg-paper px-1.5 py-0.5 text-[11px] font-medium text-ink-soft">
              {l}
            </span>
          ))}
          {card.labels.length > 3 && <span className="text-[11px] text-ink-faint">+{card.labels.length - 3}</span>}
        </div>
      )}
      {(card.dueDate || card.description || assignee) && (
        <div className="mt-2 flex items-center gap-2 text-xs text-ink-soft">
          {card.dueDate && (
            <span className={clsx("inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium", late ? "bg-high/12 text-[#b3262b]" : soon ? "bg-medium/15 text-[#8a5a00]" : done ? "text-ink-faint" : "")}>
              <CalendarClock className="h-3.5 w-3.5" />
              {done ? "Done" : dueLabel(card.dueDate)}
            </span>
          )}
          {card.description && <AlignLeft className="h-3.5 w-3.5 text-ink-faint" aria-label="Has a description" />}
          <span className="flex-1" />
          {assignee && <Avatar name={assignee.name} color={assignee.color} size={24} />}
        </div>
      )}
    </div>
  );
});
