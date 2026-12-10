import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

const trimUrl = (value: string) => value.replace(/[).,>\]]+$/u, "");
const canonical = (value: string) => {
  try {
    const url = new URL(trimUrl(value));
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

/** Links WebSearch returned per thread; lessons strip them from stored turn items (APP-175). */
export class WebReadRegistry extends Context.Service<
  WebReadRegistry,
  {
    readonly record: (threadId: string, urls: ReadonlyArray<string>) => Effect.Effect<void>;
    readonly recorded: (threadIds: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<string>>;
  }
>()("t3/mcp/WebReadRegistry") {}

// In memory: a server restart forgets search results, and the tutor searches again. One module-level
// map, so the run service and the MCP handler share it however their layers are built.
const urls = new Map<string, Set<string>>();
const service = WebReadRegistry.of({
  record: Effect.fn("WebReadRegistry.record")((threadId, values) =>
    Effect.sync(() => {
      const set = urls.get(threadId) ?? new Set<string>();
      for (const value of values) {
        const normalized = canonical(value);
        if (normalized) set.add(normalized);
      }
      urls.set(threadId, set);
    }),
  ),
  recorded: Effect.fn("WebReadRegistry.recorded")((threadIds) =>
    Effect.sync(() => threadIds.flatMap((threadId) => [...(urls.get(threadId) ?? [])])),
  ),
});

export const layer = Layer.succeed(WebReadRegistry, service);
