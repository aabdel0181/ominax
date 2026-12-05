const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  chmodSync,
  existsSync,
} = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const test = require("node:test");

const script = join(process.cwd(), ".github/scripts/ominax-publish-release.sh");
// A fake gh: the release state lives in $STATE (missing, true or false) so a create can change it.
const stub = `#!/bin/bash
echo "$*" >> "$LOG"
take() { local n; n=$(cat "$1"); [ "$n" -gt 0 ] && echo $((n - 1)) > "$1"; }
case "$1 $2" in
  "release view")
    if take "$VIEW_FAILS"; then echo "error connecting to api.github.com" >&2; exit 1; fi
    [ "$(cat "$STATE")" != missing ] || { echo "release not found" >&2; exit 1; }
    cat "$STATE" ;;
  "release create")
    echo true > "$STATE"
    [ "$CREATE_LOST" != 1 ] || { echo "HTTP 422: Validation Failed (already_exists)" >&2; exit 1; } ;;
  "release upload")
    if take "$FAILS"; then exit 1; fi ;;
  "api repos/"*)
    printf '%s' "$STUB_ASSETS" ;;
esac
`;
const files = {
  "OminaX-1.0-x86_64.AppImage": "appimage",
  "OminaX-1.0-x64.exe": "exe",
  "t3-1.0-linux-x64.tar.gz": "cli",
  "OminaX-1.0-x64.exe.blockmap": "map",
  "install.sh": "sh",
  "latest.yml": "feed",
  SHA256SUMS: "sums",
};
const digest = (content) => `sha256:${createHash("sha256").update(content).digest("hex")}`;

// Runs the script in a fresh job directory holding `files` as release-assets/.
const publish = ({ state, assets = "", fails = 0, viewFails = 0, createLost = false }) => {
  const dir = mkdtempSync(join(tmpdir(), "ominax-publish-"));
  mkdirSync(join(dir, "bin"));
  mkdirSync(join(dir, "release-assets"));
  writeFileSync(join(dir, "bin", "gh"), stub);
  chmodSync(join(dir, "bin", "gh"), 0o755);
  writeFileSync(join(dir, "release-notes.md"), "notes\n");
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, "release-assets", name), content);
  }
  writeFileSync(join(dir, "state"), state);
  writeFileSync(join(dir, "fails"), String(fails));
  writeFileSync(join(dir, "view-fails"), String(viewFails));
  const result = spawnSync("bash", [script], {
    cwd: dir,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${join(dir, "bin")}:${process.env.PATH}`,
      LOG: join(dir, "log"),
      STATE: join(dir, "state"),
      FAILS: join(dir, "fails"),
      VIEW_FAILS: join(dir, "view-fails"),
      CREATE_LOST: createLost ? "1" : "0",
      STUB_ASSETS: assets,
      RETRY_WAITS: "0 0",
      GH_REPO: "owner/repo",
      TAG: "v1.0-learn.1",
      COMMIT: "abc123",
      VERSION: "1.0-learn.1",
    },
  });
  const log = existsSync(join(dir, "log")) ? readFileSync(join(dir, "log"), "utf8") : "";
  const uploads = log
    .split("\n")
    .filter((line) => line.startsWith("release upload"))
    .map((line) => line.split(" ")[3].replace("release-assets/", ""));
  return { status: result.status, stderr: result.stderr, log, uploads };
};

test("creates a missing pre-release and uploads installers before feeds and checksums", () => {
  const { status, log, uploads } = publish({ state: "missing" });
  assert.equal(status, 0);
  assert.match(
    log,
    /^release create v1\.0-learn\.1 --target abc123 --title OminaX 1\.0-learn\.1 --notes-file release-notes\.md --prerelease --latest=false$/m,
  );
  assert.deepEqual(uploads, Object.keys(files));
});

test("a rerun refreshes the notes and uploads only assets missing or different on the release", () => {
  const assets = [
    `OminaX-1.0-x86_64.AppImage ${digest("appimage")}`,
    `OminaX-1.0-x64.exe ${digest("exe")}`,
    `latest.yml ${digest("feed")}`,
    `SHA256SUMS ${digest("other sums")}`,
  ].join("\n");
  const { status, log, uploads } = publish({ state: "true", assets });
  assert.equal(status, 0);
  assert.doesNotMatch(log, /release create/);
  assert.match(log, /^release edit v1\.0-learn\.1 --notes-file release-notes\.md$/m);
  assert.deepEqual(uploads, [
    "t3-1.0-linux-x64.tar.gz",
    "OminaX-1.0-x64.exe.blockmap",
    "install.sh",
    "SHA256SUMS",
  ]);
});

test("never changes a published release", () => {
  const { status, log, uploads } = publish({ state: "false" });
  assert.notEqual(status, 0);
  assert.doesNotMatch(log, /release (create|edit)/);
  assert.deepEqual(uploads, []);
});

test("retries a failed lookup, and treats a create whose reply was lost as done", () => {
  const blip = publish({ state: "missing", viewFails: 1 });
  assert.equal(blip.status, 0, blip.stderr);
  assert.match(blip.log, /release create/);
  const lost = publish({ state: "missing", createLost: true });
  assert.equal(lost.status, 0, lost.stderr);
  assert.equal(lost.log.match(/release create/g).length, 1);
  assert.deepEqual(lost.uploads, Object.keys(files));
});

test("retries a failed upload, and fails once the retries run out", () => {
  const twice = publish({ state: "true", fails: 2 });
  assert.equal(twice.status, 0);
  assert.equal(twice.uploads.filter((name) => name === "OminaX-1.0-x86_64.AppImage").length, 3);
  const thrice = publish({ state: "true", fails: 3 });
  assert.notEqual(thrice.status, 0);
  assert.deepEqual(thrice.uploads, Array(3).fill("OminaX-1.0-x86_64.AppImage"));
});
