// Run: node ~/.config/herdr-app/mods/spaces-id/pull.test.mjs
// Runs pullBase against real git repos in a temporary folder: a bare "origin"
// and a clone on a feature branch. No network, and no repo of yours is touched.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pullBase } from "./pull.js";

// The same shape as herdr's exec: resolves { code, stdout, stderr }.
const exec = (command, args, { cwd } = {}) => new Promise((resolve) => {
  execFile(command, args, { cwd, encoding: "utf8" }, (error, stdout, stderr) => resolve({ code: error ? (error.code ?? 1) : 0, stdout, stderr }));
});
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const commit = (cwd, file, text, message) => { writeFileSync(join(cwd, file), text); git(cwd, "add", file); git(cwd, "commit", "-m", message); };
const quiet = (cwd) => { git(cwd, "config", "user.email", "test@example.invalid"); git(cwd, "config", "user.name", "Test"); git(cwd, "config", "commit.gpgsign", "false"); };

const root = mkdtempSync(join(tmpdir(), "spaces-id-pull-"));
let n = 0;
// origin (bare, branch main) <- upstream (pushes to main) ; work (clone, on branch feature)
function scene() {
  const dir = join(root, String(++n));
  const origin = join(dir, "origin.git"), upstream = join(dir, "upstream"), work = join(dir, "work");
  execFileSync("git", ["init", "--bare", "-b", "main", origin]);
  execFileSync("git", ["clone", "-q", origin, upstream], { stdio: "ignore" });
  quiet(upstream);
  git(upstream, "checkout", "-q", "-b", "main");
  commit(upstream, "a.txt", "one\n", "first");
  git(upstream, "push", "-q", "origin", "main");
  execFileSync("git", ["clone", "-q", origin, work], { stdio: "ignore" });
  quiet(work);
  git(work, "checkout", "-q", "-b", "feature");
  return { origin, upstream, work };
}
const push = (s, file, text, message) => { commit(s.upstream, file, text, message); git(s.upstream, "push", "-q", "origin", "main"); };
const untouched = (s, head) => {
  assert.equal(git(s.work, "rev-parse", "HEAD"), head, "the branch is as it was");
  assert.equal(existsSync(join(s.work, ".git", "MERGE_HEAD")), false, "no merge is left in progress");
};

try {
  { // A branch with its own commit, behind by two: a merge commit.
    const s = scene();
    commit(s.work, "mine.txt", "mine\n", "my work");
    push(s, "b.txt", "b\n", "second");
    push(s, "c.txt", "c\n", "third");
    const out = await pullBase(exec, { cwd: s.work, base: "origin/main" });
    assert.deepEqual(out, { state: "done", text: "Merged 2 commits. 2 ahead, 0 behind." });
    assert.equal(git(s.work, "rev-list", "--count", "HEAD..origin/main"), "0");
    assert.equal(existsSync(join(s.work, "mine.txt")) && existsSync(join(s.work, "c.txt")), true, "both sides are there");
    assert.equal(git(s.work, "status", "--porcelain"), "", "the folder is clean");
    assert.equal(git(s.work, "rev-parse", "--abbrev-ref", "HEAD"), "feature", "still on its branch");
    console.log("ok  merge: own work kept, 2 commits merged");
  }
  { // No own commits: a fast-forward.
    const s = scene();
    push(s, "b.txt", "b\n", "second");
    const out = await pullBase(exec, { cwd: s.work, base: "origin/main" });
    assert.deepEqual(out, { state: "done", text: "Merged 1 commit. 0 ahead, 0 behind." });
    console.log("ok  fast-forward");
  }
  { // Nothing new on the remote.
    const s = scene();
    const head = git(s.work, "rev-parse", "HEAD");
    const out = await pullBase(exec, { cwd: s.work, base: "origin/main" });
    assert.deepEqual(out, { state: "done", text: "Already up to date with origin/main." });
    untouched(s, head);
    console.log("ok  already up to date");
  }
  { // Uncommitted changes: it does not start, and the edit is kept.
    const s = scene();
    push(s, "b.txt", "b\n", "second");
    writeFileSync(join(s.work, "a.txt"), "edited, not committed\n");
    const head = git(s.work, "rev-parse", "HEAD");
    const out = await pullBase(exec, { cwd: s.work, base: "origin/main" });
    assert.equal(out.state, "warn");
    assert.match(out.text, /not committed/);
    untouched(s, head);
    assert.equal(git(s.work, "diff", "--name-only"), "a.txt", "the edit is still there");
    assert.equal(git(s.work, "rev-list", "--count", "HEAD..origin/main"), "0", "it did not even fetch");
    console.log("ok  uncommitted changes: not started, edit kept");
  }
  { // The same lines changed on both sides: undone.
    const s = scene();
    commit(s.work, "a.txt", "mine\n", "my change");
    commit(s.work, "d.txt", "mine\n", "my file");
    push(s, "a.txt", "theirs\n", "their change");
    push(s, "d.txt", "theirs\n", "their file");
    const head = git(s.work, "rev-parse", "HEAD");
    const out = await pullBase(exec, { cwd: s.work, base: "origin/main" });
    assert.deepEqual(out, { state: "error", text: "2 files have conflicts. The merge was undone, so the branch is as it was." });
    untouched(s, head);
    assert.equal(git(s.work, "status", "--porcelain"), "", "the folder is clean");
    console.log("ok  conflict: merge undone, branch as it was");
  }
  { // An untracked file in the way: git refuses before the merge starts.
    const s = scene();
    push(s, "b.txt", "theirs\n", "second");
    writeFileSync(join(s.work, "b.txt"), "mine, untracked\n");
    const head = git(s.work, "rev-parse", "HEAD");
    const out = await pullBase(exec, { cwd: s.work, base: "origin/main" });
    assert.equal(out.state, "error");
    assert.match(out.text, /^The merge did not start: .*The branch is as it was\.$/s);
    untouched(s, head);
    assert.equal(execFileSync("cat", [join(s.work, "b.txt")], { encoding: "utf8" }), "mine, untracked\n", "the untracked file is kept");
    console.log("ok  untracked file in the way: not started, file kept");
  }
  { // The remote cannot be reached.
    const s = scene();
    git(s.work, "remote", "set-url", "origin", join(root, "nowhere.git"));
    const head = git(s.work, "rev-parse", "HEAD");
    const out = await pullBase(exec, { cwd: s.work, base: "origin/main" });
    assert.equal(out.state, "error");
    assert.match(out.text, /^Could not fetch origin\/main: /);
    untouched(s, head);
    console.log("ok  fetch failure");
  }
  { // Not a repo.
    const out = await pullBase(exec, { cwd: root, base: "origin/main" });
    assert.equal(out.state, "error");
    console.log("ok  not a repo");
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
