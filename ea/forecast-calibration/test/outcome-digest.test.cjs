"use strict";
// The outcome digest reads a test log for knowledge: failing cases, errors and exit codes.
const test = require("node:test");
const assert = require("node:assert/strict");
const dg = require("../src/outcome-digest.cjs");

test("mocha: the numbered blocks after the failing summary, with nested suite titles", () => {
  const log = [
    "  BridgeWorker",
    "    ✔ claims a task",
    "    1) reports results with the lease token",
    "",
    "  55 passing (3s)",
    "  2 failing",
    "",
    "  1) BridgeWorker",
    "       reports results with the lease token:",
    "     AssertionError: expected 409 to equal 200",
    "      at Context.<anonymous> (test/BridgeWorker.cjs:120:5)",
    "",
    "  2) Top-level dry run makes no fetch:",
    "     Error: fetch was called 1 time",
  ].join("\n");
  assert.deepEqual(dg.mochaFailures(log.split("\n")), [
    { title: "BridgeWorker › reports results with the lease token", firstErrorLine: "AssertionError: expected 409 to equal 200" },
    { title: "Top-level dry run makes no fetch", firstErrorLine: "Error: fetch was called 1 time" },
  ]);
  assert.deepEqual(dg.mochaFailures(["  56 passing (3s)"]), [], "no failing summary, no failures");
});

test("node:test: TAP 'not ok' lines and spec-reporter crosses, without duplicates", () => {
  const tap = [
    "not ok 3 - the scorer gives every corpus case its expected verdict",
    "  ---",
    "  duration_ms: 1.2",
    "  error: 'Expected values to be strictly deep-equal'",
    "  ...",
    "ok 4 - something else",
  ];
  assert.deepEqual(dg.tapFailures(tap), [{ title: "the scorer gives every corpus case its expected verdict", firstErrorLine: "Expected values to be strictly deep-equal" }]);
  const spec = ["✖ chain rules hold (2.1ms)", "  AssertionError [ERR_ASSERTION]: Expected 1 to be 2", "✖ chain rules hold (2.1ms)"];
  assert.deepEqual(dg.tapFailures(spec), [{ title: "chain rules hold", firstErrorLine: "AssertionError [ERR_ASSERTION]: Expected 1 to be 2" }]);
});

test("the exit-code line counts only once, also behind a CI timestamp", () => {
  assert.equal(dg.exitCode("x\nEA_RUN_EXIT_CODE=2\n"), 2);
  assert.equal(dg.exitCode("2026-12-01T09:15:00.1234567Z EA_RUN_EXIT_CODE=1"), 1);
  assert.equal(dg.exitCode("EA_RUN_EXIT_CODE=1\nEA_RUN_EXIT_CODE=0\n"), null, "two lines prove nothing");
  assert.equal(dg.exitCode("no code here"), null);
  assert.equal(dg.exitCode("EA_RUN_EXIT_CODE=1 # trailing text"), null, "only the exact line counts");
});

test("the first error line of a run that stopped early", () => {
  assert.equal(dg.firstErrorLine("Compiling 5 files\nError HH600: Compilation failed\nmore"), "Error HH600: Compilation failed");
  assert.equal(dg.firstErrorLine("Cannot find module './x'\nnpm ERR! code 1"), "npm ERR! code 1");
  assert.equal(dg.firstErrorLine("TypeError: x is not a function"), "TypeError: x is not a function");
  assert.equal(dg.firstErrorLine("all fine"), null);
  assert.equal(dg.firstErrorLine("Error: " + "x".repeat(400)).length, 300, "long lines are clipped");
});

test("a digest commitment changes with any fact", () => {
  const base = { digestVersion: dg.DIGEST_VERSION, forecastId: "d-1", category: "CONFIRMED", squaredError: 0.04 };
  assert.match(dg.digestCommitment(base), /^0x[0-9a-f]{64}$/);
  assert.equal(dg.digestCommitment(base), dg.digestCommitment({ ...base }));
  assert.notEqual(dg.digestCommitment(base), dg.digestCommitment({ ...base, category: "DEFECT_SIGNAL" }));
});
