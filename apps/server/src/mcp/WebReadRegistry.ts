import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";

// The URL checked is the URL fetched: no trimming here (a trimmed check would let a fetch append
// characters an allowed link lacks). Links pulled from message text are trimmed where they're found.
const canonical = (value: string) => {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return undefined;
    url.hash = "";
    if (url.pathname !== "/") url.pathname = url.pathname.replace(/\/$/u, "");
    if (url.hostname === "www.github.com") url.hostname = "github.com";
    return url.toString();
  } catch {
    return undefined;
  }
};
const githubRepo = (value: string) => {
  try {
    const url = new URL(value);
    if (url.hostname !== "github.com" && url.hostname !== "raw.githubusercontent.com") return;
    const parts = url.pathname.split("/").filter(Boolean);
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}`.toLowerCase() : undefined;
  } catch {
    return undefined;
  }
};

/** Whether `raw` is one of the allowed links, or a page or raw file in a GitHub repo one of them is in. */
export function webReadAllows(allowedLinks: ReadonlyArray<string>, raw: string): boolean {
  const target = canonical(raw);
  if (!target) return false;
  const targetRepo = githubRepo(target);
  return allowedLinks.some((link) => {
    const allowed = canonical(link);
    if (allowed === undefined) return false;
    if (allowed === target) return true;
    const allowedRepo = githubRepo(allowed);
    if (!targetRepo || !allowedRepo || targetRepo !== allowedRepo) return false;
    const targetHost = new URL(target).hostname;
    return new URL(allowed).hostname === "github.com"
      ? targetHost === "github.com" || targetHost === "raw.githubusercontent.com"
      : new URL(allowed).hostname === targetHost;
  });
}

/**
 * Links a finished WebSearch returned. Search results carry a title; the item Claude's adapter builds
 * for WebFetch (even a refused one) carries the model's own URL with no title, and patterns hold
 * the model's query or opened pages, so neither counts: a page could make the model name any URL.
 */
const searchResultUrls = (item: OrchestrationV2TurnItem): ReadonlyArray<string> =>
  item.type === "web_search" && item.status === "completed"
    ? (item.results ?? []).flatMap((result) =>
        result.title !== undefined && result.url !== undefined ? [result.url] : [],
      )
    : [];

// In memory, per thread: lessons strip search results from stored turn items (APP-175), and a
// server restart forgets them, so the tutor searches again. Capped so a long lesson stays small.
const MAX_LINKS_PER_THREAD = 500;
const links = new Map<string, Set<string>>();

export function recordSearchResults(item: OrchestrationV2TurnItem) {
  const urls = searchResultUrls(item);
  if (urls.length === 0) return;
  const set = links.get(item.threadId) ?? new Set<string>();
  for (const url of urls) if (set.size < MAX_LINKS_PER_THREAD) set.add(url);
  links.set(item.threadId, set);
}

export const recordedLinks = (threadIds: ReadonlyArray<string>): ReadonlyArray<string> =>
  threadIds.flatMap((threadId) => [...(links.get(threadId) ?? [])]);
