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
    const environment = lessonShellEnvironment();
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
    try {
      assert.equal(run("cat notes.txt").stdout, "kept");
      for (const command of [
        "echo x > new.txt",
        "rm notes.txt",
        "chmod 600 notes.txt",
        "/usr/bin/python3 -I -c 'import socket; socket.socket()'",
        `kill ${neighbour.pid}`,
      ]) {
        assert.notEqual(run(command).status, 0, command);
      }
      const inside = run(
        'echo ok > "$TMPDIR/a" && echo x > /dev/null && cat "$TMPDIR/a" && { sleep 9 & kill $!; }',
      );
      assert.deepEqual([inside.status, inside.stdout], [0, "ok\n"]);
      assert.deepEqual(NodeFS.readdirSync(outside), ["notes.txt"]);
      assert.equal(NodeFS.statSync(notes).mode & 0o777, 0o644);
    } finally {
      neighbour.kill();
      NodeFS.rmSync(outside, { recursive: true, force: true });
    }
  });
});
