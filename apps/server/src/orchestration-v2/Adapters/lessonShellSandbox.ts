// @effect-diagnostics nodeBuiltinImport:off -- claudeQueryEnvironment builds the query env synchronously.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

// Claude Code runs every Bash and Monitor command as `<CLAUDE_CODE_SHELL_PREFIX> '<command>'`.
const SANDBOX_SCRIPT = String.raw`#!/usr/bin/python3 -I
# Landlock lets the command write only in tmp/ beside this file and keeps its signals inside the
# sandbox; seccomp refuses new sockets (network, docker, systemctl), io_uring, chmod/chown and
# xattrs (ACLs). If any step fails, the command doesn't run.
import ctypes, os, platform, re, stat, struct, sys


def refuse(why):
    sys.stderr.write(
        f"Lesson commands run in a read-only sandbox, and it couldn't start: {why}. "
        "Read files with the Read, Grep and Glob tools instead.\n"
    )
    sys.exit(126)


if len(sys.argv) != 2:
    refuse("expected one command")
ARCHES = {
    # audit arch, fcntl, prlimit64, then the refused calls: socket, io_uring_setup, fchmod,
    # fchmodat, fchmodat2, fchown, fchownat, (x86_64 only: chmod, chown, lchown), (l, f)setxattr,
    # (l, f)removexattr, setxattrat, removexattrat, and the ones that slow or starve another
    # process: setpriority, sched_setparam, sched_setscheduler, sched_setaffinity, ioprio_set,
    # sched_setattr.
    "x86_64": (
        0xC000003E,
        72,
        302,
        [41, 425, 91, 268, 452, 93, 260, 90, 92, 94, 188, 189, 190, 197, 198, 199, 463, 466]
        + [141, 142, 144, 203, 251, 314],
    ),
    "aarch64": (
        0xC00000B7,
        25,
        261,
        [198, 425, 52, 53, 452, 55, 54, 5, 6, 7, 14, 15, 16, 463, 466]
        + [140, 118, 119, 122, 30, 274],
    ),
}
if platform.machine() not in ARCHES:
    refuse(f"{platform.machine()} isn't supported")
audit_arch, fcntl, prlimit, denied = ARCHES[platform.machine()]
here = os.path.dirname(os.path.abspath(__file__))
scratch, claude = os.path.join(here, "tmp"), os.path.join(here, "claude")
libc = ctypes.CDLL(None, use_errno=True)
libc.syscall.restype = ctypes.c_long
L = ctypes.c_long

if libc.syscall(L(444), None, L(0), L(1)) < 6:  # landlock_create_ruleset(VERSION)
    refuse("it needs Linux 6.12 or newer with Landlock on")
# WRITE_FILE, REMOVE_DIR through REFER, and TRUNCATE; reads and execution stay open everywhere.
WRITE, TRUNCATE = 1 << 1, 1 << 14
ALL_WRITES = WRITE | TRUNCATE | sum(1 << bit for bit in range(4, 14))
rules = [(scratch, ALL_WRITES), ("/dev/null", WRITE | TRUNCATE)]
# claude/ is Claude Code's own TMPDIR, out of the command's reach except for the one file Claude
# Code appends to every command: "... && pwd -P >| <claude>/claude-<hex>-cwd". The folder must be
# claude/ by exact path: nothing sandboxed can change anything in it, so no link can redirect it.
cwd_file = re.search(r" && pwd -P >\| (\S+)/(claude-[0-9a-f]+-cwd)$", sys.argv[1])
if cwd_file and cwd_file[1] == claude:
    cwd_path = os.path.join(claude, cwd_file[2])
    os.close(os.open(cwd_path, os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600))
    rules.append((cwd_path, WRITE | TRUNCATE))
# Output files the command already holds open stay reachable as /dev/stdout and /dev/stderr.
rules += [
    (f"/proc/self/fd/{n}", WRITE | TRUNCATE) for n in (1, 2) if stat.S_ISREG(os.fstat(n).st_mode)
]
SCOPE_SIGNAL = 1 << 1
ruleset = libc.syscall(
    L(444), ctypes.c_char_p(struct.pack("QQQ", ALL_WRITES, 0, SCOPE_SIGNAL)), L(24), L(0)
)
if ruleset < 0:
    refuse(f"Landlock refused the ruleset ({os.strerror(ctypes.get_errno())})")
for path, rights in rules:
    fd = os.open(path, os.O_PATH | os.O_CLOEXEC)
    rule = struct.pack("=Qi", rights, fd)  # landlock_path_beneath_attr is packed
    if libc.syscall(L(445), L(ruleset), L(1), ctypes.c_char_p(rule), L(0)) != 0:
        refuse(f"Landlock refused {path} ({os.strerror(ctypes.get_errno())})")
    os.close(fd)
if libc.prctl(38, L(1), L(0), L(0), L(0)) != 0:  # PR_SET_NO_NEW_PRIVS
    refuse("no_new_privs failed")
if libc.syscall(L(446), L(ruleset), L(0)) != 0:  # landlock_restrict_self
    refuse(f"Landlock didn't apply ({os.strerror(ctypes.get_errno())})")

LOAD, JEQ, JGE, RET = 0x20, 0x15, 0x35, 0x06
ALLOW, EPERM, KILL = 0x7FFF0000, 0x00050001, 0x80000000
n = len(denied)
# Jumps count instructions to skip. ALLOW sits at 12 + n, EPERM at 13 + n, KILL at 14 + n.
program = [(LOAD, 0, 0, 4), (JEQ, 0, n + 12, audit_arch), (LOAD, 0, 0, 0)]
program.append((JGE, n + 9, 0, 0x40000000))  # x32 syscalls on x86_64
program += [(JEQ, n + 8 - i, 0, nr) for i, nr in enumerate(denied)]
# fcntl F_SETLEASE (1024) would let a command stall other programs' writes to a file.
program += [(JEQ, 0, 2, fcntl), (LOAD, 0, 0, 24), (JEQ, 6, 5, 1024)]
# prlimit64 on pid 0 (this process: ulimit, Python's resource) passes; on any other pid, EPERM.
program += [(JEQ, 0, 4, prlimit), (LOAD, 0, 0, 16), (JEQ, 0, 3, 0), (LOAD, 0, 0, 20), (JEQ, 0, 1, 0)]
program += [(RET, 0, 0, ALLOW), (RET, 0, 0, EPERM), (RET, 0, 0, KILL)]
filters = ctypes.create_string_buffer(b"".join(struct.pack("HBBI", *op) for op in program))


class Program(ctypes.Structure):
    _fields_ = [("len", ctypes.c_ushort), ("filter", ctypes.c_void_p)]


fprog = Program(len(program), ctypes.addressof(filters))
if libc.prctl(22, L(2), ctypes.byref(fprog), L(0), L(0)) != 0:  # PR_SET_SECCOMP, FILTER
    refuse(f"seccomp failed ({os.strerror(ctypes.get_errno())})")
shell = os.environ.get("SHELL", "")
if not os.path.isabs(shell) or os.path.basename(shell) not in ("bash", "zsh"):
    shell = "/bin/bash"
os.environ["TMPDIR"] = scratch
# No inherited channel to Claude Code or beyond; its stdin is a socket.
os.dup2(os.open("/dev/null", os.O_RDONLY), 0)
os.closerange(3, os.sysconf("SC_OPEN_MAX"))
os.execv(shell, [shell, "-c", sys.argv[1]])
`;

export const LESSON_SHELL_UNAVAILABLE_REASON =
  "Lesson commands run only in Linux's read-only sandbox, which this computer doesn't have. Read files with the Read, Grep and Glob tools instead; the learner can run commands in their own terminal.";

// One folder per thread, so a lesson can't touch another lesson's scratch files.
const sandboxDirs = new Map<string, string>();

const sandboxReady = (dir: string) =>
  ["sandbox.py", "tmp", "claude"].every((name) => NodeFS.existsSync(NodePath.join(dir, name)));

/** Env for a Linux lesson's Claude Code; recreated if the OS cleans the temp folder. */
export function lessonShellEnvironment(threadId: string): Record<string, string> {
  let dir = sandboxDirs.get(threadId);
  if (dir === undefined || !sandboxReady(dir)) {
    dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-lesson-shell-"));
    NodeFS.writeFileSync(NodePath.join(dir, "sandbox.py"), SANDBOX_SCRIPT, { mode: 0o500 });
    NodeFS.mkdirSync(NodePath.join(dir, "tmp"));
    NodeFS.mkdirSync(NodePath.join(dir, "claude"));
    sandboxDirs.set(threadId, dir);
  }
  return {
    CLAUDE_CODE_SHELL_PREFIX: NodePath.join(dir, "sandbox.py"),
    // Claude Code's own temp folder; sandbox.py gives commands tmp/ instead.
    TMPDIR: NodePath.join(dir, "claude"),
  };
}
