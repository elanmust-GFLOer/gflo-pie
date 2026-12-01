"use strict";
// Schema v0.3 and scorer v0.3 must give the same verdict on every record.
// fixtures/conformance-v0.3.json holds the shared cases; CI runs the scorer over them, and
// the schema side was cross-checked locally with a JSON Schema 2020-12 validator (README).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const v3 = require("../src/scorer-v3.cjs");
const v2 = require("../src/scorer-v2.cjs");
const { UTC_PATTERN } = require("../src/scorer.cjs");

const schema = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "schema", "forecast-record-v0.3.schema.json"), "utf8"));
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "conformance-v0.3.json"), "utf8"));
const validators = { forecast: v3.validateForecastV3, witness: v3.validateWitness, resolution: v3.validateResolutionV3, lesson: v3.validateLesson };

test("the v0.3 corpus is well formed", () => {
  assert.equal(fixture.schema, schema.$id);
  assert.ok(fixture.cases.length >= 70, `expected the full corpus, got ${fixture.cases.length} cases`);
  const names = new Set();
  for (const c of fixture.cases) {
    assert.ok(!names.has(c.name), `duplicate case name: ${c.name}`);
    names.add(c.name);
    assert.ok(Object.hasOwn(validators, c.kind), `${c.name}: unknown kind ${c.kind}`);
    assert.equal(c.record.kind, c.kind, `${c.name}: record.kind`);
    if (!c.valid) assert.match(c.code, /^[A-Z_]+$/, `${c.name}: an invalid case names the scorer's error code`);
  }
  for (const kind of Object.keys(validators)) {
    assert.ok(fixture.cases.some((c) => c.kind === kind && c.valid) && fixture.cases.some((c) => c.kind === kind && !c.valid), `${kind}: both verdicts`);
  }
});

test("scorer v0.3 gives every corpus case its expected verdict", () => {
  const wrong = [];
  for (const c of fixture.cases) {
    let code = null;
    try {
      validators[c.kind](c.record);
    } catch (error) {
      code = error.code;
    }
    if (c.valid ? code !== null : code !== c.code) wrong.push(`${c.name}: got ${code ?? "valid"}, expected ${c.valid ? "valid" : c.code}`);
  }
  assert.deepEqual(wrong, []);
});

test("schema v0.3 and scorer v0.3 share fields, enums, limits and patterns", () => {
  const d = schema.$defs;
  assert.deepEqual([...d.forecast.required].sort(), [...v3.FORECAST_FIELDS_V3].sort());
  assert.deepEqual([...d.resolution.required].sort(), [...v3.RESOLUTION_FIELDS_V3].sort());
  assert.deepEqual([...d.lesson.required].sort(), [...v3.LESSON_FIELDS].sort());
  assert.deepEqual([...d.witness.required].sort(), [...v2.WITNESS_FIELDS].sort());
  assert.deepEqual(d.resolutionRule.properties.check.oneOf[0].properties.onCrash.enum, [...v3.CRASH_RULES]);
  assert.deepEqual(d.resolution.properties.unresolvedReason.oneOf[0].enum, [...v3.UNRESOLVED_REASONS]);
  assert.deepEqual(d.lesson.properties.findings.items.properties.kind.enum, [...v3.FINDING_KINDS]);
  assert.deepEqual(d.lesson.properties.proposals.items.properties.kind.enum, [...v3.PROPOSAL_KINDS]);
  assert.equal(d.lesson.properties.findings.maxItems, v3.LIMITS_V3.findings);
  assert.equal(d.lesson.properties.proposals.maxItems, v3.LIMITS_V3.proposals);
  assert.equal(d.lesson.properties.findings.items.properties.text.maxLength, v3.LIMITS_V3["finding.text"]);
  assert.equal(d.lesson.properties.proposals.items.properties.text.maxLength, v3.LIMITS_V3["proposal.text"]);
  assert.equal(d.dateTime.pattern, UTC_PATTERN, "the same UTC rule as v0.1 and v0.2");
  for (const cls of v3.loadClasses().classes) assert.match(cls.id, new RegExp(d.referenceClass.pattern), `${cls.id} fits the schema pattern`);
});

test("v0.1 and v0.2 schemas are untouched by v0.3", () => {
  for (const [file, id] of [["forecast-record-v0.1.schema.json", "urn:gflo:schema:ea-forecast-record:v0.1"], ["forecast-record-v0.2.schema.json", "urn:gflo:schema:ea-forecast-record:v0.2"]]) {
    assert.equal(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "schema", file), "utf8")).$id, id);
  }
});
