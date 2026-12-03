"use strict";
// Offline self-test of the PR14 acceptance rule (dependency-acceptance.cjs), run by the workflow
// before the rule itself. node --test dependency-acceptance.test.cjs
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { decide } = require("./dependency-acceptance.cjs");

const REG_DIR = path.join(__dirname, "..", "docs", "security", "dependency-risk-register-v0.2");
const register = JSON.parse(fs.readFileSync(path.join(REG_DIR, "register.json"), "utf8"));
const audit = JSON.parse(fs.readFileSync(path.join(REG_DIR, "npm-audit-raw.json"), "utf8"));
const lockBytes = fs.readFileSync(path.join(__dirname, "package-lock.json"));
const base = { audit, exitCode: 1, register, lockBytes, today: "2026-12-03" };
const clone = (x) => JSON.parse(JSON.stringify(x));

test("the decided register accepts exactly the measured advisories, before expiry", () => {
  const r = decide(base);
  assert.equal(r.ok, true, r.out.join("\n"));
  assert.match(r.out[0], /^accepted \(9\):/);
  assert.equal(decide({ ...base, today: "2027-03-31" }).ok, true, "the expiry day itself is still accepted");
});

test("a clean audit passes without the register", () => {
  assert.equal(decide({ ...base, exitCode: 0, register: null }).ok, true);
});

test("anything new, moved, expired or different keeps the check red", () => {
  const extra = clone(audit);
  extra.vulnerabilities["left-pad"] = { name: "left-pad", via: [{ url: "https://github.com/advisories/GHSA-xxxx-xxxx-xxxx", title: "t" }] };
  assert.equal(decide({ ...base, audit: extra }).ok, false, "a new advisory");
  const moved = clone(audit);
  moved.vulnerabilities.other = { ...moved.vulnerabilities.diff, name: "other" };
  delete moved.vulnerabilities.diff;
  assert.equal(decide({ ...base, audit: moved }).ok, false, "an accepted advisory under another package");
  assert.equal(decide({ ...base, today: "2027-04-01" }).ok, false, "after expiry");
  assert.equal(decide({ ...base, lockBytes: Buffer.concat([lockBytes, Buffer.from(" ")]) }).ok, false, "another lockfile");
  assert.equal(decide({ ...base, register: { ...register, status: "PROPOSED" } }).ok, false, "an undecided register");
});

test("malformed or empty input fails closed", () => {
  assert.equal(decide({ ...base, audit: {} }).ok, false, "malformed audit");
  assert.equal(decide({ ...base, audit: { ...audit, vulnerabilities: {} } }).ok, false, "non-zero exit with no advisory");
  const noId = clone(audit);
  noId.vulnerabilities.diff.via = [{ title: "no url" }];
  assert.equal(decide({ ...base, audit: noId }).ok, false, "an advisory without an id");
  const badEntry = clone(register);
  badEntry.acceptance.entries.push({ package: "x" });
  assert.equal(decide({ ...base, register: badEntry }).ok, false, "a malformed acceptance entry");
  assert.equal(decide({ ...base, today: "soon" }).ok, false, "an invalid date");
  assert.equal(decide({ ...base, register: null }).ok, false, "no register");
});
