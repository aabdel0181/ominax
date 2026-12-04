import { clean } from "./lessonPath.ts";

const WRITES = new Set(
  "checkout switch reset commit merge rebase cherry-pick revert clean restore rm mv apply am gc update-ref config add bisect worktree notes init submodule stash".split(
    " ",
  ),
);
export function gitWritesOutside(parts: ReadonlyArray<string>): boolean {
  const index = parts.findIndex((part) => clean(part) === "git");
  if (index < 0) return false;
  let verb: string | undefined;
  for (let i = index + 1; i < parts.length; i += 1) {
    const value = clean(parts[i]!);
    if (["-C", "--git-dir", "--work-tree", "-c"].includes(value)) {
      i += 1;
      continue;
    }
    if (/^(?:--git-dir|--work-tree|GIT_DIR|GIT_WORK_TREE)=/u.test(value)) {
      continue;
    }
    if (!value.startsWith("-") && !/^\w+=/u.test(value)) {
      verb = value;
      break;
    }
  }
  if (verb === undefined) return false;
  const verbIndex = parts.findIndex((part) => clean(part) === verb);
  const args = parts.slice(verbIndex + 1).map(clean);
  const readConfig =
    verb === "config" &&
    !args.some((part) =>
      [
        "--add",
        "--unset",
        "--unset-all",
        "--rename-section",
        "--remove-section",
        "--edit",
      ].includes(part),
    ) &&
    (args.some((part) =>
      ["--get", "--get-all", "--get-regexp", "--list", "-l", "--show-origin"].includes(part),
    ) ||
      args.filter((part) => !part.startsWith("-")).length <= 1);
  const dryRun = verb === "clean" && args.some((part) => ["-n", "--dry-run"].includes(part));
  const readStash = verb === "stash" && args.some((part) => ["list", "show"].includes(part));
  const readWorktree = verb === "worktree" && args[0] === "list";
  const readNotes = verb === "notes" && args.some((part) => ["list", "show"].includes(part));
  if (WRITES.has(verb) && !readConfig && !dryRun && !readStash && !readWorktree && !readNotes)
    return true;
  if (verb === "branch") {
    if (args.some((part) => ["-d", "-D", "-m", "-M"].includes(part))) return true;
    const listing = args.some((part) =>
      ["-a", "--all", "-l", "--list", "--contains", "--merged", "--no-merged"].includes(part),
    );
    if (!listing && args.some((part) => part === "-d" || part === "-D" || !part.startsWith("-")))
      return true;
  }
  if (verb === "tag") {
    const listing = args.some((part) =>
      ["-l", "--list", "--contains", "--merged", "--no-merged"].includes(part),
    );
    if (!listing && args.some((part) => part === "-d" || part === "-D" || !part.startsWith("-")))
      return true;
  }
  if (verb === "remote" && parts.some((part) => ["add", "remove", "set-url"].includes(clean(part))))
    return true;
  if (verb === "log" || verb === "diff") {
    if (parts.some((part) => /^--?output(?:=|$)/u.test(clean(part)))) return true;
  }
  return false;
}
