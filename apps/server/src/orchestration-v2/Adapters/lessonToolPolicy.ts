import { gitWrites } from "./lessonGitWrites.ts";
import { commandIndex, commandName, nestedShellCommands, shellTokens } from "./lessonShell.ts";
import { clean } from "./lessonPath.ts";
export const LESSON_TOOL_DENIAL_REASON =
  "Lessons can read anywhere but can't write or delete files, use the network from the shell, or run git fetch/pull/push/clone, and pictures are previewed by passing inline HTML to html_preview, not a file. OminaX has no `!` command mode, so the learner runs commands in their own terminal.";
export const LESSON_WEB_FETCH_DENIAL_REASON =
  "WebFetch is off in lessons. Use WebSearch to find pages, and web_read to open a link the learner gave or WebSearch returned.";
export const LESSON_DISK_SCAN_DENIAL_REASON =
  "Lessons can't scan the whole disk; it takes minutes while the learner waits. Search the project or a named folder instead.";
const WRITE_TOOLS = new Set(["Edit", "Write", "NotebookEdit"]);
// Each of these can write or delete a file, even from stdin alone (patch, split).
const WRITE_COMMANDS = new Set(
  "chmod chown cp install ln mkdir mv rm rmdir unlink mktemp tee touch dd truncate shred gzip gunzip bzip2 bunzip2 xz unxz zip unzip tar rsync patch split".split(
    " ",
  ),
);
const IN_PLACE = /^(?:-[A-Za-z]*i|--in-place)/u;
const NETWORK_COMMANDS = new Set("curl wget ssh scp sftp nc ncat telnet ftp npx gh".split(" "));
const PACKAGE_COMMANDS = new Set(
  "pip pip3 pip3.12 pipx npm pnpm yarn uv uvx cargo go apt apt-get brew conda gem bun bunx".split(
    " ",
  ),
);
const SEPARATORS = new Set([";", "&&", "||", "|", "(", ")"]);
const PYTHON = /^python(?:[23](?:\.\d+)?)?$/u;
// The flag that takes inline code, per interpreter; `-` or no script means stdin.
const INLINE_CODE_FLAG: ReadonlyArray<readonly [RegExp, RegExp]> = [
  [PYTHON, /^-[A-Za-z]*c$/u],
  [/^(?:node|nodejs|bun)$/u, /^(?:-p?e|-p|--eval|--print)$/u],
  [/^(?:perl|ruby)$/u, /^-[A-Za-z]*[eE]$/u],
  [/^(?:Rscript|julia|lua)$/u, /^-e$/u],
  [/^php$/u, /^-r$/u],
  [/^deno$/u, /^eval$/u],
];
const RUNNERS = new Set(["uv", "poetry", "pipenv", "conda"]);
// Code that may reach the network, run a process or write a file; maths and reads pass.
const UNSAFE_CODE = [
  /['"](?:node:)?(?:net|dgram|tls|https?)['"]|\b(?:socket|urllib\d?|requests|https?|httpx|aiohttp|ftplib|smtplib|telnetlib|xmlrpc|websockets?|WebSocket|XMLHttpRequest|fetch|fetch_\w+|dgram|tls|undici|axios|Net::\w+|download|from_pretrained|load_dataset|install\.packages|Pkg\.add)\b/u,
  /\b(?:subprocess|popen|spawn\w*|execSync|execFile\w*|fork|child_process|ctypes|importlib|__import__|getattr)\b|\b(?:os\.(?:system|exec\w*)|Deno\.|Bun\.)|(?<![.\w])(?:eval|exec|compile|system)\s*\(/u,
  /\b(?:os|shutil|fs|FileUtils|File|IO|pathlib)\.\w*(?:write|remove|unlink|rename|replace|copy|move|mkdir|makedirs|rmtree|rmdir|rm|chmod|chown|symlink|truncate|utime|touch)\w*|\b(?:write_text|write_bytes|writeFile\w*|appendFile\w*|createWriteStream|shutil)\b/u,
  /\bopen\s*\([^)]*,\s*(?:mode\s*=\s*)?['"][^'"]*[wax+]|\bopen\s*\(?[^)]*['"]\s*\+?[>|]/u,
];
export interface LessonToolPolicyInput {
  readonly toolName: string;
  readonly toolInput: unknown;
}
export type LessonToolPolicyResult =
  | { readonly allow: true }
  | { readonly allow: false; readonly reason: string };
const deny = (reason = LESSON_TOOL_DENIAL_REASON): LessonToolPolicyResult => ({
  allow: false,
  reason,
});
function network(parts: ReadonlyArray<string>): boolean {
  const name = commandName(parts);
  if (name === undefined) return false;
  const values = parts.map(clean);
  if (name === "git") {
    const i = commandIndex(parts) ?? parts.length;
    let verb: string | undefined;
    for (let j = i + 1; j < values.length; j += 1) {
      if (["-C", "--git-dir", "--work-tree", "-c"].includes(values[j]!)) {
        j += 1;
        continue;
      }
      if (!values[j]!.startsWith("-") && !/^(?:GIT_DIR|GIT_WORK_TREE)=/u.test(values[j]!)) {
        verb = values[j];
        break;
      }
    }
    return (
      (verb !== undefined && ["fetch", "pull", "push", "clone", "ls-remote"].includes(verb)) ||
      (verb === "remote" && values.includes("update")) ||
      (verb === "submodule" && values.some((value) => ["update", "foreach"].includes(value)))
    );
  }
  if (NETWORK_COMMANDS.has(name)) {
    // Only a bare help or version flag stays offline; `gh pr comment 1 --body --help` posts.
    const i = commandIndex(parts) ?? 0;
    return !(
      values.length === i + 2 && ["--version", "--help", "-V", "-h"].includes(values[i + 1]!)
    );
  }
  if (name === "rsync") return parts.some((part) => /\S+:\S+/u.test(clean(part)));
  if (name === "docker") return parts.some((part) => clean(part) === "pull");
  if (PYTHON.test(name) && values.some((value, i) => value === "-m" && values[i + 1] === "pip")) {
    return values.some((value) => ["install", "download"].includes(value));
  }
  if (!PACKAGE_COMMANDS.has(name)) return false;
  return values.some((value, i) =>
    name === "pip" || name === "pip3" || name === "pip3.12"
      ? ["install", "download"].includes(value)
      : name === "npm"
        ? ["i", "install", "ci", "update"].includes(value)
        : name === "pnpm"
          ? ["i", "add", "install", "dlx"].includes(value)
          : name === "yarn"
            ? ["add", "install"].includes(value)
            : name === "uv"
              ? ["sync", "add", "tool", "uvx"].includes(value) ||
                (value === "run" && values.includes("--with")) ||
                (value === "pip" && values[i + 1] === "install")
              : name === "uvx"
                ? true
                : name === "pipx" || name === "conda" || name === "gem"
                  ? value === "install"
                  : name === "bun"
                    ? ["add", "install"].includes(value)
                    : name === "bunx"
                      ? true
                      : name === "cargo"
                        ? value === "install"
                        : name === "go"
                          ? ["get", "install"].includes(value)
                          : ["install"].includes(value),
  );
}
function unsafeInlineCode(parts: ReadonlyArray<string>, command: string): boolean {
  const i = commandIndex(parts);
  const name = commandName(parts);
  if (i === undefined || name === undefined) return false;
  const values = parts.slice(i + 1).map(clean);
  if (RUNNERS.has(name) && values[0] === "run")
    return unsafeInlineCode(parts.slice(i + 2), command);
  const codeFlag = INLINE_CODE_FLAG.find(([pattern]) => pattern.test(name))?.[1];
  if (codeFlag === undefined) return false;
  const unsafe = (code: string) => UNSAFE_CODE.some((pattern) => pattern.test(code));
  const inline = values.findIndex(
    (value) => codeFlag.test(value) || /^--(?:eval|print)=/u.test(value),
  );
  // perl -pi and ruby -i edit files in place; -M, -I and -r load modules.
  const options = values.filter((_, k) => inline < 0 || k !== inline + 1);
  if (/^(?:perl|ruby)$/u.test(name) && options.some((value) => /^-(?![MIr])\w*i/u.test(value)))
    return true;
  if (inline >= 0) {
    const flag = values[inline]!;
    return unsafe(
      flag.includes("=") ? flag.slice(flag.indexOf("=") + 1) : (values[inline + 1] ?? ""),
    );
  }
  const module = values.indexOf("-m");
  if (module >= 0) return unsafe(values[module + 1] ?? "");
  const script = values.find(
    (value, k) => !/^[<>-]/u.test(value) && !/^[<>]/u.test(values[k - 1] ?? ""),
  );
  if (script !== undefined && !values.includes("-")) return false;
  // shortcut: code piped in from another command is judged on the whole command text.
  // Like bash: `<<` ends on the exact delimiter line, `<<-` also allows leading tabs.
  const bodies = [
    ...command.matchAll(/<<(?!-)\s*(['"]?)(\w+)\1(?=[\s;|&<>)])[^\n]*\n([\s\S]*?)\n\2(?:\n|$)/gu),
    ...command.matchAll(/<<-\s*(['"]?)(\w+)\1(?=[\s;|&<>)])[^\n]*\n([\s\S]*?)\n\t*\2(?:\n|$)/gu),
  ].map((match) => match[3]!);
  // Any heredoc we couldn't parse means judging the whole command.
  const openers = command.match(/<<(?!<)/gu)?.length ?? 0;
  return (bodies.length === 0 || bodies.length < openers ? [command] : bodies).some(unsafe);
}
function writesFiles(parts: ReadonlyArray<string>): boolean {
  const name = commandName(parts);
  if (name === undefined) return false;
  if (gitWrites(parts)) return true;
  if (name === "sed" && parts.some((part) => IN_PLACE.test(clean(part)))) return true;
  if (name === "find" && parts.some((part) => clean(part) === "-delete")) return true;
  return WRITE_COMMANDS.has(name);
}
function hasWriteCommand(parts: ReadonlyArray<string>): boolean {
  const name = commandName(parts);
  return (
    (name !== undefined && WRITE_COMMANDS.has(name)) ||
    (name === "sed" && parts.some((part) => IN_PLACE.test(clean(part)))) ||
    (name === "find" &&
      parts.some((part) => ["-delete", "-exec", "-execdir", "-ok", "-okdir"].includes(clean(part))))
  );
}
function unsafeRedirect(parts: ReadonlyArray<string>): boolean {
  for (let i = 0; i < parts.length - 1; i += 1) {
    const value = clean(parts[i]!);
    const target = clean(parts[i + 1]!);
    if (
      [">", ">>", ">|", "&>", ">&"].includes(value) &&
      !["/dev/null", "/dev/stderr", "/dev/stdout", "/dev/tty"].includes(target) &&
      !/^\d+$/u.test(target)
    )
      return true;
  }
  return false;
}
const ROOT = new Set(["/", "/*"]);
// Only the paths a command searches count, so `grep -rn "/" src` still runs.
function scansWholeDisk(parts: ReadonlyArray<string>): boolean {
  const i = commandIndex(parts);
  const name = commandName(parts);
  if (i === undefined || name === undefined) return false;
  const values = parts.slice(i + 1).map(clean);
  const positional = values.filter((value) => !value.startsWith("-"));
  if (name === "find") {
    const end = values.findIndex((value) => /^[(!]|^-(?![HLP]$)/u.test(value));
    return values.slice(0, end < 0 ? undefined : end).some((value) => ROOT.has(value));
  }
  if (name === "du" || name === "tree") return positional.some((value) => ROOT.has(value));
  if (name === "ls")
    return (
      values.some((value) => value === "--recursive" || /^-[^-]*R/u.test(value)) &&
      positional.some((value) => ROOT.has(value))
    );
  if (name !== "grep" && name !== "rg") return false;
  const recursive =
    name === "rg" || values.some((value) => value === "--recursive" || /^-[^-]*[rR]/u.test(value));
  // The first positional is the pattern unless -e or -f gives it.
  const paths = values.some((value) => /^-[^-]*[ef]$|^--(?:regexp|file)\b/u.test(value))
    ? positional
    : positional.slice(1);
  return recursive && paths.some((value) => ROOT.has(value));
}
function hasWholeDiskScan(command: string): boolean {
  if (nestedShellCommands(command).some(hasWholeDiskScan)) return true;
  const segments: string[][] = [[]];
  for (const part of shellTokens(command)) {
    if (SEPARATORS.has(part)) segments.push([]);
    else segments.at(-1)!.push(part);
  }
  return segments.some(
    (segment) =>
      scansWholeDisk(segment) ||
      segment.some((part, j) => {
        const word = clean(part);
        const next = segment[j + 1];
        const code =
          ["bash", "sh"].includes(word) && /^-.*c/u.test(clean(next ?? ""))
            ? segment[j + 2]
            : word === "eval"
              ? next
              : undefined;
        return code !== undefined && hasWholeDiskScan(clean(code));
      }),
  );
}
function bashAllowed(command: string): boolean {
  if (nestedShellCommands(command).some((nested) => !bashAllowed(nested))) return false;
  const parts = shellTokens(command);
  let segment: string[] = [];
  const finish = () => {
    if (segment.length === 0) return true;
    const i = commandIndex(segment);
    const name = commandName(segment);
    for (let j = 0; j < segment.length - 2; j += 1) {
      if (
        ["bash", "sh", "eval"].includes(clean(segment[j]!)) &&
        /^-.*c/u.test(clean(segment[j + 1] ?? ""))
      ) {
        const nested = clean(segment[j + 2]!);
        if (!bashAllowed(nested)) return false;
      }
    }
    for (let j = 0; j < segment.length - 1; j += 1) {
      if (clean(segment[j]!) === "eval" && segment[j + 1] !== undefined) {
        if (!bashAllowed(clean(segment[j + 1]!))) return false;
      }
    }
    if (name === "xargs") {
      if (i !== undefined && segment.length > i + 1 && hasWriteCommand(segment.slice(i + 1)))
        return false;
    }
    if (name === "find") {
      const marker = segment.findIndex((part) =>
        ["-exec", "-execdir", "-ok", "-okdir"].includes(clean(part)),
      );
      if (marker >= 0) {
        const startPaths = segment
          .slice(i === undefined ? 0 : i + 1, marker)
          .filter((part) => !clean(part).startsWith("-"));
        const starts = startPaths.length === 0 ? ["."] : startPaths;
        const nestedParts = segment
          .slice(marker + 1)
          .filter((part) => ![";", "+", "\\;"].includes(clean(part)))
          .map(clean);
        if (
          nestedParts.length > 0 &&
          starts.some((start) => {
            const nested = nestedParts.map((part) => (part === "{}" ? start : part)).join(" ");
            return !bashAllowed(nested);
          })
        )
          return false;
      }
    }
    return (
      !unsafeInlineCode(segment, command) &&
      !network(segment) &&
      !writesFiles(segment) &&
      !unsafeRedirect(segment)
    );
  };
  for (const part of [...parts, ";"]) {
    if (SEPARATORS.has(part)) {
      if (!finish()) return false;
      segment = [];
    } else segment.push(part);
  }
  return true;
}
export function lessonToolPolicy(input: LessonToolPolicyInput): LessonToolPolicyResult {
  if (["Read", "Grep", "Glob"].includes(input.toolName)) {
    const search = input.toolInput as {
      readonly path?: unknown;
      readonly pattern?: unknown;
    } | null;
    const rooted =
      input.toolName !== "Read" &&
      (search?.path === "/" ||
        (input.toolName === "Glob" && String(search?.pattern).startsWith("/**")));
    return rooted ? deny(LESSON_DISK_SCAN_DENIAL_REASON) : { allow: true };
  }
  // WebFetch connects from this machine; WebSearch runs on Anthropic's side (APP-138).
  if (input.toolName === "WebFetch") return deny(LESSON_WEB_FETCH_DENIAL_REASON);
  if (WRITE_TOOLS.has(input.toolName)) return deny();
  if (input.toolName === "Bash" || input.toolName === "Monitor") {
    const command =
      input.toolInput !== null &&
      typeof input.toolInput === "object" &&
      !Array.isArray(input.toolInput)
        ? (input.toolInput as { readonly command?: unknown }).command
        : undefined;
    if (typeof command !== "string") return deny();
    if (hasWholeDiskScan(command)) return deny(LESSON_DISK_SCAN_DENIAL_REASON);
    return bashAllowed(command) ? { allow: true } : deny();
  }
  return { allow: true };
}
