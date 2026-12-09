const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { mkdirSync, mkdtempSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const test = require("node:test");

const script = join(process.cwd(), ".github/scripts/ominax-release-notes.sh");

test("What's new takes PR body lines and folds the rest into one plain line", () => {
  const root = mkdtempSync(join(tmpdir(), "ominax-notes-"));
  const repo = join(root, "repo");
  const bin = join(root, "bin");
  const bodies = join(root, "bodies");
  mkdirSync(bin);
  mkdirSync(bodies);
  writeFileSync(join(bin, "gh"), '#!/bin/sh\ncat "$BODIES/${2##*/}"\n', { mode: 0o755 });
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  mkdirSync(repo);
  git("init");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("commit", "--allow-empty", "-m", "initial");
  git("tag", "v0.1.0-learn.1");
  const notes = () =>
    execFileSync("bash", [script, "v0.1.0-learn.1", "HEAD"], {
      cwd: repo,
      encoding: "utf8",
      env: {
        ...process.env,
        BODIES: bodies,
        GITHUB_REPOSITORY: "o/r",
        PATH: `${bin}:${process.env.PATH}`,
      },
    }).split("<details>");
  const merge = (pr, title, body) => {
    writeFileSync(join(bodies, String(pr)), body);
    git("commit", "--allow-empty", "-m", `Merge pull request #${pr} from o/b${pr}`, "-m", title);
  };

  merge(1, "fix(release): notes move", "What's new: never shown");
  assert.equal(notes()[0], "### What's new\n\n- Maintenance and build fixes.\n\n");

  merge(
    2,
    "fix(lessons): walk r25 guards",
    "Problem.\r\nWhat's new: Lessons ask before skipping units\r\n",
  );
  merge(3, "fix(lessons): card guards from walk r24", "No line here");
  merge(4, "chore: sync with upstream t3code (2026-12-08)", "");
  merge(
    5,
    "fix(web): marks restyle",
    "  What's new: Scrolling long lessons is faster\nWhat's new: \n",
  );
  // No body file: the gh stub fails like an API error, and the release still gets its notes.
  git("commit", "--allow-empty", "-m", "Merge pull request #6 from o/b6", "-m", "fix: unreadable");
  const [whatsNew, details] = notes();
  assert.equal(
    whatsNew,
    "### What's new\n\n- Smaller fixes and improvements\n- Lessons ask before skipping units\n" +
      "- The latest changes from T3 Code\n- Scrolling long lessons is faster\n\n",
  );
  assert.match(
    details,
    /- fix\(release\): notes move \(#1\)\n[^]*- fix\(web\): marks restyle \(#5\)\n/,
  );
});
