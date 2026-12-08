// "Pull origin/main" from a space's hover card: merges the base branch into
// the branch checked out in `cwd`. Kept free of app imports so it can be
// tested outside Herdr against real repos (see pull.test.mjs).
//
// It never pushes and never discards work: it does not start on a folder with
// uncommitted changes, and a merge that stops is undone, so the branch ends
// either merged or exactly as it was.
//
// `exec`: herdr's exec(command, args, { cwd, on, timeout }).
// `base`: a remote-tracking name such as "origin/main".
// Resolves { state: "done" | "warn" | "error", text }.
const NETWORK_MS = 120000;

const lastLine = (r) => (r.stderr || r.stdout || "").trim().split("\n").pop() || `git exited with ${r.code}`;
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export async function pullBase(exec, { cwd, on = null, base }) {
  const git = (args, timeout) => exec("git", args, { cwd, on, ...(timeout ? { timeout } : {}) });
  const slash = base.indexOf("/");
  const remote = base.slice(0, slash), branch = base.slice(slash + 1);

  const dirty = await git(["status", "--porcelain", "--untracked-files=no"]);
  if (dirty.code !== 0) return { state: "error", text: `Could not read this folder: ${lastLine(dirty)}` };
  if (dirty.stdout.trim()) return { state: "warn", text: "This folder has changes that are not committed. Commit or stash them, then pull again." };

  const before = await git(["rev-parse", "HEAD"]);
  if (before.code !== 0) return { state: "error", text: `Could not read this branch: ${lastLine(before)}` };

  const fetched = await git(["fetch", remote, branch], NETWORK_MS);
  if (fetched.code !== 0) return { state: "error", text: `Could not fetch ${base}: ${lastLine(fetched)}` };

  const incoming = await git(["rev-list", "--count", `HEAD..${base}`]);
  if (incoming.code !== 0) return { state: "error", text: `Could not compare with ${base}: ${lastLine(incoming)}` };
  const commits = Number(incoming.stdout.trim());
  if (commits === 0) return { state: "done", text: `Already up to date with ${base}.` };

  const merged = await git(["merge", "--no-edit", base], NETWORK_MS);
  if (merged.code !== 0) {
    const unmerged = await git(["diff", "--name-only", "--diff-filter=U"]);
    const files = unmerged.code === 0 ? unmerged.stdout.split("\n").filter(Boolean).length : 0;
    // No merge is in progress when git refused before it started (an untracked
    // file in the way, a hook): the abort then fails and there is nothing to undo.
    await git(["merge", "--abort"]);
    const after = await git(["rev-parse", "HEAD"]);
    if (after.stdout.trim() !== before.stdout.trim()) {
      return { state: "error", text: "The merge stopped and the branch could not be put back. Look at this folder in a terminal." };
    }
    return files > 0
      ? { state: "error", text: `${count(files, "file has", "files have")} conflicts. The merge was undone, so the branch is as it was.` }
      : { state: "error", text: `The merge did not start: ${lastLine(merged)}. The branch is as it was.` };
  }

  const sides = await git(["rev-list", "--left-right", "--count", `HEAD...${base}`]);
  const [ahead, behind] = sides.code === 0 ? sides.stdout.trim().split(/\s+/).map(Number) : [null, null];
  const tail = ahead === null ? "" : ` ${ahead} ahead, ${behind} behind.`;
  return { state: "done", text: `Merged ${count(commits, "commit", "commits")}.${tail}` };
}
