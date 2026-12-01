"use strict";
// Schema v0.2 and scorer v0.2 must give the same verdict on every record.
// fixtures/conformance-v0.2.json holds the shared cases; CI runs the scorer over them, and
// the schema side was cross-checked locally with a JSON Schema 2020-12 validator (README).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const v2 = require("../src/scorer-v2.cjs");
const { UTC_PATTERN } = require("../src/scorer.cjs");

const schema = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "schema", "forecast-record-v0.2.schema.json"), "utf8"));
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "conformance-v0.2.json"), "utf8"));
const validators = { forecast: v2.validateForecastV2, witness: v2.validateWitness, resolution: v2.validateResolutionV2 };

test("the v0.2 corpus is well formed", () => {
  assert.equal(fixture.schema, schema.$id);
  assert.ok(fixture.cases.length >= 60, `expected the full corpus, got ${fixture.cases.length} cases`);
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

test("scorer v0.2 gives every corpus case its expected verdict", () => {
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

test("schema v0.2 and scorer v0.2 share fields, enums, limits and the time pattern", () => {
  const d = schema.$defs;
  assert.deepEqual([...d.forecast.required].sort(), [...v2.FORECAST_FIELDS_V2].sort());
  assert.deepEqual([...d.witness.required].sort(), [...v2.WITNESS_FIELDS].sort());
  assert.deepEqual([...d.resolution.required].sort(), [...v2.RESOLUTION_FIELDS_V2].sort());
  assert.deepEqual(d.actor.properties.type.enum, [...v2.ACTOR_TYPES]);
  assert.deepEqual(d.resolutionRule.properties.kind.enum, [...v2.RULE_KINDS]);
  assert.deepEqual(d.resolutionRule.properties.check.oneOf[0].properties.type.enum, [...v2.CHECK_TYPES]);
  assert.deepEqual(d.witness.properties.type.enum, [...v2.WITNESS_TYPES]);
  assert.equal(d.dateTime.pattern, UTC_PATTERN, "the same UTC rule as v0.1");
  const fromSchema = {
    event: d.forecast.properties.event.maxLength,
    dependencyGroup: d.forecast.properties.dependencyGroup.maxLength,
    "model.product": d.forecast.properties.model.properties.product.maxLength,
    "model.promptVersion": d.forecast.properties.model.properties.promptVersion.maxLength,
    "resolutionRule.text": d.resolutionRule.properties.text.maxLength,
    "actor.id": d.actor.properties.id.maxLength,
    "actor.operator": d.actor.properties.operator.oneOf[0].maxLength,
    "evidence.uri": d.resolution.properties.evidence.properties.uri.maxLength,
    "witness.ref": d.witness.properties.ref.maxLength,
  };
  assert.deepEqual(fromSchema, { ...v2.LIMITS_V2 });
  assert.equal(d.forecast.properties.version.maximum, Number.MAX_SAFE_INTEGER);
  assert.equal(d.resolutionRule.properties.check.oneOf[0].properties.expectedPass.maximum, Number.MAX_SAFE_INTEGER);
});

test("v0.1 files are unchanged by v0.2", () => {
  const v01 = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "schema", "forecast-record-v0.1.schema.json"), "utf8"));
  assert.equal(v01.$id, "urn:gflo:schema:ea-forecast-record:v0.1");
  assert.equal(typeof require("../src/scorer.cjs").score, "function", "the v0.1 scorer is still there");
});
