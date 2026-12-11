// oxlint-disable effecttsgo/node-builtin-import -- the policy's real-git proof uses synchronous temp fixtures.
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { withLessonGitNetworkBlocked } from "./lessonGitEnvironment.ts";
import {
  LESSON_DISK_SCAN_DENIAL_REASON,
  LESSON_TOOL_DENIAL_REASON,
  lessonToolPolicy,
} from "./lessonToolPolicy.ts";

const projectRoot = "/home/quokka/cw2/cw2-clone";
const input = (toolName: string, toolInput: unknown) => lessonToolPolicy({ toolName, toolInput });

describe("lessonToolPolicy", () => {
  it("sets Git's protocol environment without touching inherited config entries", () => {
    const environment = withLessonGitNetworkBlocked({ GIT_CONFIG_KEY_0: "protocol.allow" });
    assert.equal(environment.GIT_ALLOW_PROTOCOL, "");
    assert.equal(environment.GIT_CONFIG_KEY_0, "protocol.allow");
    assert.isUndefined(environment.GIT_CONFIG_COUNT);
  });

  it.live("blocks a real Git fetch while preserving local Git operations", () =>
    Effect.sync(() => {
      const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-lesson-git-"));
      const source = NodePath.join(root, "source");
      const clone = NodePath.join(root, "clone");
      const run = (cwd: string, args: ReadonlyArray<string>, env = process.env) =>
        NodeChildProcess.execFileSync("git", args, { cwd, env, stdio: "pipe" });
      try {
        run(root, ["init", "source"]);
        run(source, ["config", "user.email", "lesson@example.test"]);
        run(source, ["config", "user.name", "Lesson"]);
        NodeFS.writeFileSync(NodePath.join(source, "README.md"), "lesson\n");
        run(source, ["add", "README.md"]);
        run(source, ["commit", "-m", "initial"]);
        run(root, ["clone", source, "clone"]);
        assert.isTrue(run(clone, ["log", "--oneline"]).toString().includes("initial"));
        assert.throws(
          () => run(clone, ["fetch"], withLessonGitNetworkBlocked(process.env)),
          /transport .* not allowed/i,
        );
        assert.throws(
          () =>
            run(
              clone,
              ["-c", "protocol.allow=always", "fetch"],
              withLessonGitNetworkBlocked(process.env),
            ),
          /transport .* not allowed/i,
        );
      } finally {
        NodeFS.rmSync(root, { recursive: true, force: true });
      }
    }),
  );

  it.each([
    "cd ~/cw/circuit-world 2>/dev/null && git log --oneline | head -3 && ls && sed -n 1,200p cw/verify/core.py",
    'cd ~/cw/circuit-world && find run-data ~/cw-data -name details.json -path "*verifier*" 2>/dev/null | head -5; grep -rl \'"scheme": "GRD-2"\' run-data ~/cw-data/v3',
    'cd ~/cw/circuit-world && sed -n 1,40p cw/families/v3_common.py; grep -n "V3E\\|V3R" -r cw/families/*.py | head -20',
    "python3 -c 'print(0.01+0.24*0.8)'",
    "cd ~/cw/circuit-world\ngit log --oneline -5",
    "cd ~/cw/circuit-world\nsed -n 1,200p cw/verify/core.py",
    "rg compose ~/cw/circuit-world",
    "gh --version",
    "cat ~/cw-data/v3/x/details.json",
    "du -sh ~/cw-data",
    "wc -l a.sh b.sh",
    "git -C ~/cw/circuit-world branch",
    "git -C ~/cw/circuit-world tag",
    "git -C ~/cw/circuit-world stash list",
    "git -C ~/cw/circuit-world clean -n",
    "git -C ~/cw/circuit-world config --get user.name",
    "git -C ~/cw/circuit-world config user.name",
    "git -C ~/cw/circuit-world worktree list",
    "find ~/cw/circuit-world -exec grep -n foo {} \\;",
    "grep -rn 'git fetch' docs",
    "echo x &>/dev/null",
    "echo x >&/dev/null",
    "echo x >|/dev/null",
    "cd ~/cw/circuit-world && git status && git show HEAD",
    "cd ~/cw/circuit-world && du -sh ~/cw-data",
    "python3 -m pip --version",
    "pip3.12 --version",
    "pipx --version",
    "conda --version",
    "gem --version",
    "bun --version",
    "yarn",
    "npm --version",
    "command -v curl",
    "curl --version",
    "wget --help",
    "echo x >/dev/null",
    "echo x >/dev/stderr",
    "echo x >&1",
    "cd ~/cw/circuit-world && timeout 5 git status",
    "cd ~/cw/circuit-world && nice -n 5 git status",
    "nohup git status",
    "time git status",
    "env LANG=C git status",
    "sudo git status",
    "bash -lc 'git status'",
    "sh -lc 'git status'",
    "awk '$3 > 100' data",
    "awk '{print $1}' f",
    "grep -n 'foo$' f",
    "rg '^\\s+$' f",
    "python3 -m json.tool package.json",
    "python3 --version",
    "python3 -c 'open(\"waveform.json\")'",
    "python3 -c 'import math; print(math.comb(8, 3))'",
    "python3 -c 'import sys; sys.stdout.write(str(2**10))'",
    "node -e 'console.log(0.01 + 0.24 * 0.8)'",
    "node -p '6 / 7'",
    "python3 -c 'xs = []; [xs.append(i * i) for i in range(5)]; xs.remove(4); print(xs)'",
    'python3 -c \'import re, copy; print(re.compile(r"\\d+").findall("a1b22"), copy.deepcopy([1]))\'',
    "python3 -c 'print(\"net force:\", 2 * 9.8)'",
    'python3 -c \'import pandas as pd; print(pd.DataFrame({"a": [1]}).rename(columns={"a": "b"}))\'',
    "python3 -c 'import sys; print(sys.executable)'",
    "perl -MList::Util=sum -le 'print sum(1..10)'",
    "uv run python -c 'print(2 ** 10)'",
    "echo 'cost: $5'",
    "ls ~/cw/circuit-world 2>&1 | head",
    "echo one \\\ntwo",
    "git -C ~/cw/circuit-world grep -n verify | ls-tree -r HEAD | remote -v | branch -a | tag -l | rev-list --count HEAD",
    "file ~/cw/circuit-world/README.md",
    "stat ~/cw/circuit-world/README.md",
    "tree ~/cw/circuit-world",
    "xxd ~/cw/circuit-world/README.md",
    "realpath ~/cw/circuit-world",
    "which python3",
    "date",
    "sqlite3 -readonly ~/cw-data/v3/x/details.db 'select 1'",
    "grep -rn 'git fetch' docs",
  ])("allows ordinary lesson command: %s", (command) => {
    assert.deepEqual(input("Bash", { command }), { allow: true });
  });

  it("refuses WebFetch and leaves WebSearch to the lesson's reference search", () => {
    assert.deepEqual(input("WebFetch", { url: "https://example.com", prompt: "x" }), {
      allow: false,
      reason:
        "WebFetch is off in lessons. Use WebSearch to find pages, and web_read to open a link the learner gave or WebSearch returned.",
    });
    assert.deepEqual(input("WebSearch", { query: "8.01 pset 1 solutions" }), { allow: true });
  });

  it("allows reads through file tools anywhere", () => {
    assert.deepEqual(input("Read", { file_path: "~/cw-data/v3/x/details.json" }), { allow: true });
    assert.deepEqual(input("Grep", { path: "~/cw/circuit-world" }), { allow: true });
    assert.deepEqual(input("Glob", { pattern: "~/cw/circuit-world/**/*.py" }), { allow: true });
  });

  it("denies whole-disk scans while allowing named folders", () => {
    for (const command of [
      "find / -path /proc -prune -o -name 'stats.json' -path '*eearena*' -print 2>/dev/null | head",
      "find / -maxdepth 5 -type d -name x",
      "grep -rn foo /",
      "rg foo /*",
      "bash -c 'find / -name x'",
      'eval "find / -name x"',
      "find -L / -name x",
      "ls -R /",
    ]) {
      assert.deepEqual(input("Bash", { command }), {
        allow: false,
        reason: LESSON_DISK_SCAN_DENIAL_REASON,
      });
    }
    assert.deepEqual(input("Grep", { pattern: "x", path: "/" }), {
      allow: false,
      reason: LESSON_DISK_SCAN_DENIAL_REASON,
    });
    assert.deepEqual(input("Glob", { pattern: "/**/*.json", path: "/tmp" }), {
      allow: false,
      reason: LESSON_DISK_SCAN_DENIAL_REASON,
    });
    for (const command of [
      "find /home/user/project -name x",
      "find . -name x",
      "grep -rn foo src",
      "ls /",
      "du -sh /tmp",
      'grep -rn "/" src',
      "rg / src",
      "find . -name '*' -newer /",
      "ls -la /",
    ]) {
      assert.deepEqual(input("Bash", { command }), { allow: true });
    }
  });

  it("denies direct file writes", () => {
    for (const toolInput of [
      { file_path: `${projectRoot}/x.py` },
      { file_path: "/tmp/x.html" },
      { notebook_path: `${projectRoot}/x.ipynb` },
    ]) {
      assert.deepEqual(
        input(toolInput.notebook_path === undefined ? "Write" : "NotebookEdit", toolInput),
        { allow: false, reason: LESSON_TOOL_DENIAL_REASON },
      );
    }
    assert.deepEqual(input("Edit", { file_path: `${projectRoot}/x.py` }), {
      allow: false,
      reason: LESSON_TOOL_DENIAL_REASON,
    });
  });

  it("denies a lesson writing and deleting a scratch file in its project", () => {
    assert.deepEqual(input("Write", { file_path: `${projectRoot}/scratch.html` }), {
      allow: false,
      reason: LESSON_TOOL_DENIAL_REASON,
    });
    assert.deepEqual(input("Bash", { command: `rm ${projectRoot}/scratch.html` }), {
      allow: false,
      reason: LESSON_TOOL_DENIAL_REASON,
    });
    for (const command of [
      `echo hi > ${projectRoot}/x`,
      `tar -czf ${projectRoot}/out.tgz ${projectRoot}/src`,
      `tar xf ${projectRoot}/in.tar`,
      `gzip ${projectRoot}/notes.txt`,
      `dd if=/dev/zero of=${projectRoot}/blob bs=1k count=1`,
      `unlink ${projectRoot}/scratch.html`,
      `sed -Ei 's/a/b/' ${projectRoot}/notes.md`,
      `git diff | patch -p1`,
      `cat ${projectRoot}/big.txt | split -l 10`,
    ]) {
      assert.deepEqual(input("Bash", { command }), {
        allow: false,
        reason: LESSON_TOOL_DENIAL_REASON,
      });
    }
  });

  it("still allows reads and maths in a lesson", () => {
    for (const command of [
      `cat ${projectRoot}/README.md`,
      `git -C ${projectRoot} log --oneline -5`,
      `python3 -c "print(2**0.5)"`,
    ]) {
      assert.deepEqual(input("Bash", { command }), { allow: true });
    }
  });

  it.each([
    "cd ~/cw/circuit-world\ngit checkout -- .",
    "ls\nrm -rf ~/cw-data/x",
    "rm -rf $HOME/cw-data/x",
    "(cd ~/cw/circuit-world && git checkout -- .)",
    "pushd ~/cw/circuit-world && git reset --hard",
    "mv ~/cw-data/run1.json ./",
    "sed --in-place s/a/b/ ~/cw/circuit-world/README.md",
    "find ~/cw/circuit-world -name '*.pyc' -delete",
    "tar -xzf x.tgz -C ~/cw/circuit-world",
    "curl -s https://example.com",
    "wget https://example.com/x",
    "ssh host command",
    "scp file host:/tmp/file",
    "sftp host",
    "nc host 80",
    "telnet host 23",
    "ftp host",
    "rsync ./x host:/tmp/x",
    "pip install package",
    "pip download package",
    "npm i lodash",
    "npm install lodash",
    "pnpm add lodash",
    "pnpm dlx tool",
    "yarn install lodash",
    "uv sync",
    "uv pip install package",
    "uvx tool",
    "cargo install package",
    "go get example.com/x",
    "go install example.com/x",
    "apt install package",
    "apt-get install package",
    "brew install package",
    "docker pull alpine",
    "npx tool",
    "gh repo clone foo/bar",
    "gh api repos/foo/bar",
    "gh pr merge 12",
    "gh pr create --fill",
    "gh issue comment 3 --body hi",
    "gh run rerun 99",
    "gh pr comment 12 --body --help",
    "gh pr merge 12 --subject --version",
    "curl https://example.com -h",
    "echo x > ~/cw/circuit-world/f",
    "rm -rf ~/cw-data/x",
    "find ~/cw/circuit-world -name '*.pyc' -delete",
    "find . -exec sh -c 'rm -rf ~/cw-data/x' \\;",
    "xargs rm -rf ~/cw-data/x",
    "rmdir ~/cw-data/x",
    "cp notes.md ~/cw-data/x",
    "cp -t ~/cw-data/x notes.md",
    "install notes.md ~/cw-data/x",
    "ln notes.md ~/cw-data/x",
    "touch ~/cw-data/x",
    "mkdir ~/cw-data/x",
    "chmod 600 ~/cw-data/x",
    "chown quokka ~/cw-data/x",
    "tee ~/cw-data/x",
    "echo x >> ~/cw-data/x",
    "unzip -d ~/cw-data/x archive.zip",
    "cd ~/cw/circuit-world && echo x > f",
    "git -C ~/cw/circuit-world branch -d old-topic",
    "git -C ~/cw/circuit-world tag -d old-tag",
    "git -C ~/cw/circuit-world stash push -m save",
    "git -C ~/cw/circuit-world remote add backup https://example.com/repo.git",
    "git -C ~/cw/circuit-world diff --output=/home/quokka/cw/circuit-world/out.txt",
    "sed --in-place s/a/b/ /home/quokka/cw/circuit-world/README.md",
    "git --git-dir=/home/quokka/cw/circuit-world/.git --work-tree=/home/quokka/cw/circuit-world reset --hard",
    "GIT_DIR=/home/quokka/cw/circuit-world/.git git reset --hard",
    "git -C ~/cw/circuit-world log --output=/tmp/log.txt",
    "git -C ~/cw/circuit-world branch new-topic",
    "git -C ~/cw/circuit-world tag release-1",
    "bash -c 'echo x > /home/quokka/cw/circuit-world/out.txt'",
    "eval 'rm -rf ~/cw-data/x'",
    "echo $(rm -rf ~/cw-data/x)",
    "echo `rm -rf ~/cw-data/x`",
    "bash -c 'git fetch origin'",
    "cd ~/cw/circuit-world\ngit fetch -q origin",
    "find ~/cw/circuit-world -exec rm {} +",
    "find ~/cw/circuit-world -exec rm -rf {} +",
    "find ~/cw/circuit-world | xargs rm",
    "find ~/cw/circuit-world | xargs rm -rf",
    "python3 -m pip install x",
    "python -m pip download x",
    "pip3.12 install x",
    "pipx install x",
    "uv tool install x",
    "uv run --with x script.py",
    "conda install x",
    "gem install x",
    "bun add x",
    "bun install x",
    "bunx x",
    "npm update",
    "git -C ~/cw/circuit-world config user.name value",
    "git -C ~/cw/circuit-world stash push",
    "git -C ~/cw/circuit-world worktree add ../other",
    "git -C ~/cw/circuit-world notes add HEAD",
    "git -C ~/cw/circuit-world init ../other",
    "git -C ~/cw/circuit-world submodule update",
    "git -C ~/cw/circuit-world clean -f",
    "cd ~/cw/circuit-world && rm -rf ../cw-data/x",
    "cd -\necho x > f",
    "cd\necho x > f",
    "cat <<EOF > /tmp/demo.txt\n$(rm -rf ~/cw-data/x)\nEOF",
    "python3 -c 'import urllib.request; urllib.request.urlopen(\"https://example.com\")'",
    "python3 -c 'import socket; socket.create_connection((\"example.com\", 80))'",
    'python3 -c \'open("/home/quokka/cw-data/x", "w").write("")\'',
    "python3 -c 'import os; os.remove(\"/home/quokka/cw-data/x\")'",
    'python3 -c \'import subprocess; subprocess.run(["curl", "x"])\'',
    "python3 -m http.server 8000",
    "python3 - <<'EOF'\nimport urllib.request\nEOF",
    "node -e 'fetch(\"https://example.com\")'",
    'node --eval \'require("fs").writeFileSync("/home/quokka/x", "")\'',
    'node -e \'require("child_process").execSync("curl x")\'',
    "perl -e 'open(F, \">/home/quokka/x\")'",
    "perl -pi -e 's/a/b/' ~/cw/circuit-world/README.md",
    'ruby -e \'require "net/http"; Net::HTTP.get(URI("https://example.com"))\'',
    "cd ~/cw/circuit-world && python3 -c 'import requests'",
    "uv run python -c 'import urllib.request'",
    'node -e \'require("net").connect(80, "example.com")\'',
    "cat <<'A' > /tmp/x\nhi\nA\npython3 - <<'B'\nimport socket\nB",
    "perl -e 's/a/b/' -i ~/cw/circuit-world/README.md",
    "python3 - <<'EOF'\nprint(1)\n  EOF\nimport socket\nEOF",
    "python3 - <<'EOF'\nprint(1)\n\tEOF\nimport socket\nEOF",
    "python3 - <<'E-1'\nimport socket\nE-1",
    "python3 - <<'EOF'x\nprint(1)\nEOF\nimport socket\nEOFx",
    "node --eval='fetch(\"https://example.com\")'",
    "python3 -Ic 'import socket'",
    "perl -le 'open(F, \">/home/quokka/x\")'",
    "python3 -c 'import nltk; nltk.download(\"punkt\")'",
    'python3 -c \'from pathlib import Path; Path("/home/quokka/x").write_text("")\'',
  ])("denies dangerous command: %s", (command) => {
    assert.deepEqual(input("Bash", { command }), {
      allow: false,
      reason: LESSON_TOOL_DENIAL_REASON,
    });
  });

  it("denies outside direct writes and Monitor writes", () => {
    for (const toolInput of [
      { file_path: "/home/quokka/cw/circuit-world/x.py" },
      { notebook_path: "/home/quokka/cw/circuit-world/x.ipynb" },
    ]) {
      assert.deepEqual(
        input(toolInput.notebook_path === undefined ? "Write" : "NotebookEdit", toolInput),
        {
          allow: false,
          reason: LESSON_TOOL_DENIAL_REASON,
        },
      );
    }
    assert.deepEqual(input("Monitor", { command: "rm -rf ~/cw-data/x" }), {
      allow: false,
      reason: LESSON_TOOL_DENIAL_REASON,
    });
  });
});
