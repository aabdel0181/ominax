// @effect-diagnostics nodeBuiltinImport:off -- runs the real sandbox against synchronous temp fixtures.
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { lessonShellEnvironment } from "./lessonShellSandbox.ts";

describe.skipIf(HostProcess.Platform.defaultValue() !== "linux")("lesson shell sandbox", () => {
  it("reads anywhere but writes, connects and signals only inside the sandbox", () => {
    const environment = lessonShellEnvironment("thread-sandbox-test");
    const outside = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-lesson-outside-"));
    const notes = NodePath.join(outside, "notes.txt");
    NodeFS.writeFileSync(notes, "kept", { mode: 0o644 });
    // Each refused command below succeeds without the sandbox.
    const neighbour = NodeChildProcess.spawn("sleep", ["1000"]);
    const run = (command: string) =>
      NodeChildProcess.spawnSync(environment.CLAUDE_CODE_SHELL_PREFIX!, [command], {
        cwd: outside,
        env: { ...process.env, ...environment },
        encoding: "utf8",
      });
    // Claude Code's own temp folder: commands write only the cwd file Claude Code appends.
    const claude = environment.TMPDIR!;
    const scratch = NodePath.join(NodePath.dirname(claude), "tmp");
    try {
      const first = run("cat notes.txt");
      // Before Linux 6.12 (Landlock ABI 6), as on CI's VMs, every command is refused instead.
      if (first.status === 126) {
        assert.include(first.stderr, "it needs Linux 6.12 or newer");
        return;
      }
      assert.equal(first.stdout, "kept", first.stderr);
      assert.equal(run(`ln -s ${claude} ${scratch}/c`).status, 0);
      for (const command of [
        "echo x > new.txt",
        "rm notes.txt",
        "chmod 600 notes.txt",
        '/usr/bin/python3 -I -c \'import os; os.setxattr("notes.txt", "user.t3", b"1")\'',
        "/usr/bin/python3 -I -c 'import socket; socket.socket()'",
        `kill ${neighbour.pid}`,
        `prlimit --pid ${neighbour.pid} --cpu=1:1`,
        `renice 19 -p ${neighbour.pid}`,
        // A lease stalls other programs' writes to the file.
        "/usr/bin/python3 -I -c 'import fcntl; fcntl.fcntl(open(\"notes.txt\"), fcntl.F_SETLEASE, fcntl.F_RDLCK)'",
        `ln -s ${outside} ${claude}/tasks`,
        `echo x > ${claude}/task.output`,
        // A cwd path through a link in tmp/ gets no rule.
        `echo x && pwd -P >| ${scratch}/c/claude-3c4d-cwd`,
      ]) {
        assert.notEqual(run(command).status, 0, command);
      }
      const inside = run(
        `echo ok > "$TMPDIR/a" && echo x > /dev/null && cat "$TMPDIR/a" && { sleep 9 & kill $!; } && ulimit -n 64 && pwd -P >| ${claude}/claude-1a2b-cwd`,
      );
      assert.deepEqual([inside.status, inside.stdout], [0, "ok\n"]);
      assert.equal(run("readlink /proc/$$/fd/0").stdout, "/dev/null\n");
      assert.equal(
        NodeFS.readFileSync(NodePath.join(claude, "claude-1a2b-cwd"), "utf8"),
        `${outside}\n`,
      );
      // Claude Code hands commands an output file; reopening it as /dev/stdout still works.
      const output = NodePath.join(environment.TMPDIR!, "..", "output.txt");
      const outputFd = NodeFS.openSync(output, "w");
      NodeChildProcess.spawnSync(
        environment.CLAUDE_CODE_SHELL_PREFIX!,
        ["echo one >> /dev/stdout; echo two >> /dev/stderr"],
        { env: { ...process.env, ...environment }, stdio: ["ignore", outputFd, outputFd] },
      );
      NodeFS.closeSync(outputFd);
      assert.equal(NodeFS.readFileSync(output, "utf8"), "one\ntwo\n");
      assert.deepEqual(NodeFS.readdirSync(outside), ["notes.txt"]);
      assert.equal(NodeFS.statSync(notes).mode & 0o777, 0o644);
    } finally {
      neighbour.kill();
      NodeFS.rmSync(outside, { recursive: true, force: true });
      const sandbox = NodePath.dirname(environment.CLAUDE_CODE_SHELL_PREFIX!);
      NodeFS.rmSync(sandbox, { recursive: true, force: true });
    }
  });
});
