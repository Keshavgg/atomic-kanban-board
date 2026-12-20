/**
 * AI board summary.
 *
 * Step 1 (always): compute the facts from the database. Pure function, unit tested.
 * Step 2 (when available): ask an LLM, through the Vercel AI Gateway, to turn those facts into a
 *   short status update. The model only sees the computed facts, so it can't invent numbers.
 *   If the gateway isn't configured or is slow, we fall back to a written summary from step 1.
 */
import { daysBetween } from "./util.js";

export interface SummaryCard {
  id: string;
  title: string;
  priority: "low" | "medium" | "high";
  dueDate: string | null;
  assigneeName: string | null;
  listTitle: string;
  listDone: boolean;
}

export interface BoardFacts {
  boardName: string;
  today: string;
  health: "on_track" | "at_risk" | "off_track";
  stats: { total: number; done: number; open: number; completion: number; overdue: number; dueSoon: number; highOpen: number; unassigned: number };
  overdue: { id: string; title: string; assignee: string | null; daysLate: number; priority: string }[];
  dueSoon: { id: string; title: string; assignee: string | null; inDays: number }[];
  bottleneck: { listTitle: string; count: number; share: number } | null;
  workload: { name: string; open: number; high: number; overdue: number }[];
  actions: string[];
}

export interface BoardSummary extends BoardFacts {
  headline: string;
  narrative: string;
  source: "ai" | "rules";
  model?: string;
  generatedAt: string;
}

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 } as const;

export function computeFacts(boardName: string, cards: SummaryCard[], lists: { title: string; isDone: boolean }[], today: string): BoardFacts {
  const total = cards.length;
  const done = cards.filter((c) => c.listDone).length;
  const open = cards.filter((c) => !c.listDone);
  const completion = total ? Math.round((done / total) * 100) : 0;

  const overdue = open
    .filter((c) => c.dueDate && c.dueDate < today)
    .map((c) => ({ id: c.id, title: c.title, assignee: c.assigneeName, daysLate: daysBetween(c.dueDate!, today), priority: c.priority }))
    .sort((a, b) => PRIORITY_RANK[a.priority as keyof typeof PRIORITY_RANK] - PRIORITY_RANK[b.priority as keyof typeof PRIORITY_RANK] || b.daysLate - a.daysLate);

  const dueSoon = open
    .filter((c) => c.dueDate && c.dueDate >= today && daysBetween(today, c.dueDate) <= 2)
    .map((c) => ({ id: c.id, title: c.title, assignee: c.assigneeName, inDays: daysBetween(today, c.dueDate!) }))
    .sort((a, b) => a.inDays - b.inDays);

  const highOpen = open.filter((c) => c.priority === "high").length;
  const unassigned = open.filter((c) => !c.assigneeName).length;

  // Bottleneck: the open (not-done) list holding the most cards, if it holds a real share of open work.
  const perList = new Map<string, number>();
  for (const l of lists) if (!l.isDone) perList.set(l.title, 0);
  for (const c of open) perList.set(c.listTitle, (perList.get(c.listTitle) ?? 0) + 1);
  let bottleneck: BoardFacts["bottleneck"] = null;
  for (const [listTitle, count] of perList) {
    if (!bottleneck || count > bottleneck.count) bottleneck = { listTitle, count, share: 0 };
  }
  if (bottleneck) bottleneck.share = open.length ? Math.round((bottleneck.count / open.length) * 100) : 0;
  if (!bottleneck || bottleneck.count < 3 || bottleneck.share < 40) bottleneck = null;

  const byPerson = new Map<string, { name: string; open: number; high: number; overdue: number }>();
  for (const c of open) {
    const name = c.assigneeName ?? "Unassigned";
    const w = byPerson.get(name) ?? { name, open: 0, high: 0, overdue: 0 };
    w.open++;
    if (c.priority === "high") w.high++;
    if (c.dueDate && c.dueDate < today) w.overdue++;
    byPerson.set(name, w);
  }
  const workload = [...byPerson.values()].sort((a, b) => b.open - a.open || b.high - a.high);

  const health: BoardFacts["health"] =
    overdue.some((o) => o.priority === "high") || overdue.length >= 3 ? "off_track" : overdue.length > 0 || dueSoon.length >= 3 || (highOpen >= 4 && total > 0) ? "at_risk" : "on_track";

  const actions: string[] = [];
  for (const o of overdue.slice(0, 2)) {
    actions.push(`Unblock "${o.title}"${o.assignee ? ` with ${o.assignee}` : ""}: it is ${o.daysLate} day${o.daysLate === 1 ? "" : "s"} late.`);
  }
  const busiest = workload.find((w) => w.name !== "Unassigned");
  const lightest = [...workload].reverse().find((w) => w.name !== "Unassigned" && w.name !== busiest?.name);
  if (busiest && busiest.open >= 3 && lightest && busiest.open - lightest.open >= 2) {
    actions.push(`Rebalance work: ${busiest.name} has ${busiest.open} open cards, ${lightest.name} has ${lightest.open}.`);
  }
  if (bottleneck) actions.push(`Clear the "${bottleneck.listTitle}" column: it holds ${bottleneck.share}% of open work.`);
  if (unassigned > 0) actions.push(`Give an owner to ${unassigned} unassigned card${unassigned === 1 ? "" : "s"}.`);
  if (dueSoon.length) actions.push(`Check in on ${dueSoon.length} card${dueSoon.length === 1 ? "" : "s"} due in the next 2 days.`);
  if (!actions.length) actions.push(total ? "Nothing is at risk. Pull the next highest-priority card from the backlog." : "Add your first cards to get a summary.");

  return {
    boardName,
    today,
    health,
    stats: { total, done, open: open.length, completion, overdue: overdue.length, dueSoon: dueSoon.length, highOpen, unassigned },
    overdue: overdue.slice(0, 5),
    dueSoon: dueSoon.slice(0, 5),
    bottleneck,
    workload: workload.slice(0, 6),
    actions: actions.slice(0, 5),
  };
}

const HEALTH_WORD = { on_track: "on track", at_risk: "at risk", off_track: "off track" } as const;

export function writeRulesSummary(f: BoardFacts): { headline: string; narrative: string } {
  const s = f.stats;
  if (!s.total) return { headline: "This board is empty.", narrative: "Add a few cards and I'll summarise progress, risks and next steps." };
  const headline = `${f.boardName} is ${HEALTH_WORD[f.health]}: ${s.completion}% done, ${s.overdue} overdue.`;
  const parts = [`${s.done} of ${s.total} cards are done and ${s.open} are open, ${s.highOpen} of them high priority.`];
  if (f.overdue[0]) parts.push(`The biggest risk is "${f.overdue[0].title}", ${f.overdue[0].daysLate} day${f.overdue[0].daysLate === 1 ? "" : "s"} late.`);
  if (f.bottleneck) parts.push(`Work is piling up in ${f.bottleneck.listTitle} (${f.bottleneck.count} cards).`);
  if (!f.overdue.length && !f.bottleneck) parts.push("Nothing is late right now.");
  return { headline, narrative: parts.join(" ") };
}

let gatewayRefused = false;

/** Where to send the prompt: Google Gemini (free key), any OpenAI-compatible API, or the Vercel AI Gateway. */
function aiProvider(oidcToken?: string): { url: string; token: string; model: string } | null {
  if (process.env.AI_SUMMARY === "off") return null;
  if (process.env.GEMINI_API_KEY) {
    return {
      url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      token: process.env.GEMINI_API_KEY,
      model: process.env.AI_SUMMARY_MODEL || "gemini-2.5-flash",
    };
  }
  if (process.env.AI_API_KEY && process.env.AI_BASE_URL) {
    return {
      url: process.env.AI_BASE_URL.replace(/\/$/, "") + "/chat/completions",
      token: process.env.AI_API_KEY,
      model: process.env.AI_SUMMARY_MODEL || "gpt-4.1-mini",
    };
  }
  // On Vercel, each request carries a short-lived OIDC token that the AI Gateway accepts.
  const token = process.env.AI_GATEWAY_API_KEY || oidcToken || process.env.VERCEL_OIDC_TOKEN;
  if (!token || gatewayRefused) return null;
  return { url: "https://ai-gateway.vercel.sh/v1/chat/completions", token, model: process.env.AI_SUMMARY_MODEL || "openai/gpt-4.1-mini" };
}

/** Optional LLM step. Returns null (and the caller uses the rule-based text) when no provider is set up or the call fails. */
export async function writeAiSummary(f: BoardFacts, oidcToken?: string): Promise<{ headline: string; narrative: string; model: string } | null> {
  const provider = aiProvider(oidcToken);
  if (!provider) {
    if (process.env.VERCEL) console.info("AI summary: no AI provider configured, using the rule-based summary");
    return null;
  }
  const { url, token, model } = provider;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(url, {
      method: "POST",
      signal: controller.signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({
        model,
        temperature: 0.3,
        max_tokens: 300,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              'You are a delivery lead writing a stand-up update for a project board. Use ONLY the JSON facts given; never invent numbers, names or cards. Reply as JSON: {"headline": string (max 14 words), "narrative": string (2-3 plain sentences: progress, the biggest risk, what to do next)}.',
          },
          { role: "user", content: JSON.stringify(f) },
        ],
      }),
    });
    if (!res.ok) {
      console.warn("AI summary unavailable:", res.status, (await res.text()).slice(0, 200));
      // The gateway answers 401/403 until the account is verified; stop asking on every summary.
      if (url.includes("ai-gateway.vercel.sh") && (res.status === 401 || res.status === 403)) gatewayRefused = true;
      return null;
    }
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const parsed = JSON.parse(data.choices?.[0]?.message?.content ?? "{}");
    if (typeof parsed.headline !== "string" || typeof parsed.narrative !== "string") return null;
    return { headline: parsed.headline.slice(0, 160), narrative: parsed.narrative.slice(0, 700), model };
  } catch (err) {
    console.warn("AI summary failed:", (err as Error).message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
