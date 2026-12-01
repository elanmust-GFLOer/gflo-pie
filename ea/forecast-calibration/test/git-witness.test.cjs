"use strict";
// GIT_MERGE witness (EA-FL-001-B, limitation A), tested on a temporary local repository.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { gitMergeWitness } = require("../src/git-witness.cjs");
const v2 = require("../src/scorer-v2.cjs");
const v3 = require("../src/scorer-v3.cjs");

const IDENTITY = ["-c", "user.name=synthetic", "-c", "user.email=synthetic@example.invalid", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main"];
function git(cwd, args, date) {
  const env = { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  return execFileSync("git", [...IDENTITY, ...args], { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function forecast(p) {
  return {
    kind: "forecast", forecastId: "git-1", version: 1, supersedes: null,
    event: "synthetic", scope: { repository: "elanmust-GFLOer/gflo-pie", commit: "8d2a9cb68789ecbae2dbed78668d204869ff97e5" },
    deadlineUtc: "2027-06-30T12:00:00Z", p, baselineP: 0.5, sources: [], model: { product: "synthetic", promptVersion: "t" },
    counterArguments: [], resolutionRule: { kind: "MECHANICAL", text: "56/56", check: { type: "TAP_SUMMARY", expectedPass: 56, onCrash: "FAIL" } },
    dependencyGroup: "g", forecaster: { type: "ENGINEERING_AGENT", id: "gflo-ea", operator: "github:owner" },
    referenceClass: "first-run/never-executed/regression-suite",
  };
}

test("the witness is the first-parent merge that added the file, with its committer time in UTC", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ea-witness-"));
  try {
    git(dir, ["init", "-q"], "2027-05-01T00:00:00Z");
    fs.writeFileSync(path.join(dir, "README.md"), "synthetic\n");
    git(dir, ["add", "README.md"], "2027-05-01T00:00:00Z");
    git(dir, ["commit", "-q", "-m", "init"], "2027-05-01T00:00:00Z");
    git(dir, ["checkout", "-q", "-b", "feature"], "2027-05-01T00:00:00Z");
    const original = forecast(0.8);
    fs.mkdirSync(path.join(dir, "ledger"));
    fs.writeFileSync(path.join(dir, "ledger", "git-1.json"), JSON.stringify(original));
    git(dir, ["add", "ledger/git-1.json"], "2027-05-30T10:00:00Z");
    git(dir, ["commit", "-q", "-m", "forecast"], "2027-05-30T10:00:00Z");
    git(dir, ["checkout", "-q", "main"], "2027-05-30T10:00:00Z");
    // The merge into main is the witness, not the earlier branch commit (its date is the author's to set).
    git(dir, ["merge", "-q", "--no-ff", "-m", "merge forecast", "feature"], "2027-06-02T08:30:00+02:00");
    const mergeSha = git(dir, ["rev-parse", "HEAD"], "2027-06-02T08:30:00+02:00").trim();
    // A later edit on main does not change what was witnessed.
    fs.writeFileSync(path.join(dir, "ledger", "git-1.json"), JSON.stringify(forecast(0.99)));
    git(dir, ["commit", "-q", "-am", "edit"], "2027-06-20T00:00:00Z");

    const w = gitMergeWitness({ repoDir: dir, file: "ledger/git-1.json", ref: "main" });
    assert.deepEqual(w, {
      kind: "witness",
      commitment: v3.commitmentHashV3(original),
      type: "GIT_MERGE",
      ref: mergeSha,
      witnessedAt: "2027-06-02T06:30:00Z",
    });
    assert.equal(v2.validateWitness(w), w);

    assert.throws(() => gitMergeWitness({ repoDir: dir, file: "ledger/none.json", ref: "main" }), (e) => e.code === "NOT_IN_HISTORY");
    assert.throws(() => gitMergeWitness({ repoDir: dir, file: "../outside.json" }), (e) => e.code === "INVALID_PATH");
    assert.throws(() => gitMergeWitness({ repoDir: dir, file: "/etc/passwd" }), (e) => e.code === "INVALID_PATH");
    assert.throws(() => gitMergeWitness({ repoDir: dir, file: "ledger/git-1.json", ref: "--all" }), (e) => e.code === "INVALID_REF");

    // Main only: from a feature checkout the default is still main, and other refs are rejected.
    git(dir, ["checkout", "-q", "feature"], "2027-06-20T00:00:00Z");
    assert.deepEqual(gitMergeWitness({ repoDir: dir, file: "ledger/git-1.json" }), w, "the default ref is main, not the checkout's HEAD");
    for (const ref of ["HEAD", "feature", "refs/heads/feature"]) {
      assert.throws(() => gitMergeWitness({ repoDir: dir, file: "ledger/git-1.json", ref }), (e) => e.code === "INVALID_REF", ref);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a record committed straight to main, not merged, is not a witness", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ea-witness-"));
  try {
    git(dir, ["init", "-q"], "2027-05-01T00:00:00Z");
    fs.mkdirSync(path.join(dir, "ledger"));
    fs.writeFileSync(path.join(dir, "ledger", "git-2.json"), JSON.stringify(forecast(0.6)));
    git(dir, ["add", "ledger/git-2.json"], "2027-01-01T00:00:00Z");
    // A pusher can set any committer date on a direct commit, for example one before the outcome.
    git(dir, ["commit", "-q", "-m", "backdated"], "2027-01-01T00:00:00Z");
    assert.throws(() => gitMergeWitness({ repoDir: dir, file: "ledger/git-2.json" }), (e) => e.code === "NOT_A_MERGE");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
