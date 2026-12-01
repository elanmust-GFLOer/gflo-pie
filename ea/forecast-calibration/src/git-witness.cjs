"use strict";
// GIT_MERGE witness for scorer v0.2 (EA-FL-001-B, limitation A).
//
// A forecast file merged into main is witnessed by the first-parent commit that added it.
// For a pull request merged on GitHub that commit is created by GitHub, which sets its
// committer date. The record is read from that commit, not from the working tree, so a
// later edit of the file cannot change what was witnessed.
//
// Two rules keep the witness honest:
// - main only. A feature branch's commits carry dates their author sets, so any other ref,
//   including the default HEAD of a feature checkout, is rejected.
// - a merge commit only. A commit pushed straight to main also carries a date its pusher
//   sets, so the commit that added the record must have at least two parents.
//
// Local and offline: it runs the git binary on a local clone (no network, no credentials).
// The witness is only as strong as main's history: a merge commit can still be crafted
// locally and pushed while main accepts direct pushes or force-pushes. So the scorer grades
// it REPORTED_ONLY unless the pinned policy says main was protected when it was made:
// policy v0.1 by one switch (mainProtected), policy v0.2 by main's head when the protection
// took effect (protectedBaseCommit; see protectedMerges below).
const { execFileSync } = require("node:child_process");
// The ledger holds v0.3 records (src/scorer-v3.cjs); a caller can pass another commitment function.
const { commitmentHashV3 } = require("./scorer-v3.cjs");

const MAIN_REFS = Object.freeze(["main", "origin/main", "refs/heads/main", "refs/remotes/origin/main"]);

function fail(code, detail) {
  const error = new Error(`${code}: ${detail}`);
  error.code = code;
  throw error;
}

const git = (repoDir, args) => execFileSync("git", args, { cwd: repoDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function gitMergeWitness({ repoDir, file, ref = "main", commitmentHash = commitmentHashV3 }) {
  if (typeof file !== "string" || file.length === 0 || file.startsWith("/") || file.split("/").includes("..")) {
    fail("INVALID_PATH", "file must be a relative path inside the repository");
  }
  if (!MAIN_REFS.includes(ref)) fail("INVALID_REF", `a GIT_MERGE witness comes from main only (${MAIN_REFS.join(", ")}), not ${String(ref)}`);
  // Oldest last: the first-parent commit on main that added the file.
  const log = git(repoDir, ["log", "--first-parent", "--diff-filter=A", "--format=%H %cI", ref, "--", file]).trim();
  if (!log) fail("NOT_IN_HISTORY", `${file} was never added on the first-parent history of ${ref}`);
  const [sha, committedAt] = log.split("\n").pop().split(" ");
  const parents = git(repoDir, ["rev-list", "--parents", "-n", "1", sha]).trim().split(" ").length - 1;
  if (parents < 2) fail("NOT_A_MERGE", `${sha} added ${file} directly on ${ref}; its committer date is the pusher's to set`);
  const record = JSON.parse(git(repoDir, ["show", `${sha}:${file}`]));
  return {
    kind: "witness",
    commitment: commitmentHash(record),
    type: "GIT_MERGE",
    ref: sha,
    witnessedAt: new Date(committedAt).toISOString().replace(".000Z", "Z"),
  };
}

// Policy v0.2: the commits on main's first-parent line strictly after baseCommit. While main
// is protected (no direct push, no force-push, pull requests only), each of them is a merge
// that GitHub created, with a committer date GitHub set. baseCommit must itself be on that
// line; otherwise the policy does not describe this history and nothing is returned as safe.
function protectedMerges({ repoDir, ref = "main", baseCommit }) {
  if (!MAIN_REFS.includes(ref)) fail("INVALID_REF", `protected merges are read from main only (${MAIN_REFS.join(", ")}), not ${String(ref)}`);
  if (typeof baseCommit !== "string" || !/^[0-9a-f]{40}$/.test(baseCommit)) fail("INVALID_BASE", "baseCommit must be 40 lower-case hex");
  const line = git(repoDir, ["rev-list", "--first-parent", ref]).split("\n").filter(Boolean); // newest first
  const at = line.indexOf(baseCommit);
  if (at < 0) fail("BASE_NOT_ON_MAIN", `${baseCommit} is not on the first-parent history of ${ref}`);
  return new Set(line.slice(0, at));
}

module.exports = { MAIN_REFS, gitMergeWitness, protectedMerges };
