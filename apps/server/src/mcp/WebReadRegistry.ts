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

export class WebReadRegistry extends Context.Service<
  WebReadRegistry,
  {
    readonly record: (threadId: string, urls: ReadonlyArray<string>) => Effect.Effect<void>;
    readonly allows: (threadIds: ReadonlyArray<string>, url: string) => Effect.Effect<boolean>;
  }
>()("t3/mcp/WebReadRegistry") {}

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
  allows: Effect.fn("WebReadRegistry.allows")((threadIds, raw) =>
    Effect.sync(() => {
      const target = canonical(raw);
      if (!target) return false;
      const targetRepo = githubRepo(target);
      return threadIds.some((threadId) =>
        [...(urls.get(threadId) ?? [])].some((allowed) => {
          if (allowed === target) return true;
          const allowedRepo = githubRepo(allowed);
          if (!targetRepo || !allowedRepo || targetRepo !== allowedRepo) return false;
          const allowedUrl = new URL(allowed);
          const targetUrl = new URL(target);
          return allowedUrl.hostname === "github.com"
            ? targetUrl.hostname === "github.com" ||
                targetUrl.hostname === "raw.githubusercontent.com"
            : allowedUrl.hostname === targetUrl.hostname;
        }),
      );
    }),
  ),
});

export const layer = Layer.succeed(WebReadRegistry, service);
export { canonical as normalizeWebReadUrl };
