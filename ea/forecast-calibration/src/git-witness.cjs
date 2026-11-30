"use strict";
// GIT_MERGE witness for scorer v0.2 (EA-FL-001-B, limitation A).
//
// A forecast file merged into main is witnessed by the first-parent commit that added it.
// For a pull request merged on GitHub that commit is created by GitHub, which sets its
// committer date. The record is read from that commit, not from the working tree, so a
// later edit of the file cannot change what was witnessed.
//
// Local and offline: it runs the git binary on a local clone (no network, no credentials).
// The witness is only as strong as main's history: while main can be force-pushed, the
// scorer grades it REPORTED_ONLY (policy/forecast-policy-v0.1.json, mainProtected).
const { execFileSync } = require("node:child_process");
const { commitmentHashV2 } = require("./scorer-v2.cjs");

function fail(code, detail) {
  const error = new Error(`${code}: ${detail}`);
  error.code = code;
  throw error;
}

const git = (repoDir, args) => execFileSync("git", args, { cwd: repoDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function gitMergeWitness({ repoDir, file, ref = "HEAD" }) {
  if (typeof file !== "string" || file.length === 0 || file.startsWith("/") || file.split("/").includes("..")) {
    fail("INVALID_PATH", "file must be a relative path inside the repository");
  }
  if (typeof ref !== "string" || !/^[A-Za-z0-9._\/-]+$/.test(ref) || ref.startsWith("-")) fail("INVALID_REF", String(ref));
  // Oldest last: the first-parent commit on ref that added the file.
  const log = git(repoDir, ["log", "--first-parent", "--diff-filter=A", "--format=%H %cI", ref, "--", file]).trim();
  if (!log) fail("NOT_IN_HISTORY", `${file} was never added on the first-parent history of ${ref}`);
  const [sha, committedAt] = log.split("\n").pop().split(" ");
  const record = JSON.parse(git(repoDir, ["show", `${sha}:${file}`]));
  return {
    kind: "witness",
    commitment: commitmentHashV2(record),
    type: "GIT_MERGE",
    ref: sha,
    witnessedAt: new Date(committedAt).toISOString().replace(".000Z", "Z"),
  };
}

module.exports = { gitMergeWitness };
