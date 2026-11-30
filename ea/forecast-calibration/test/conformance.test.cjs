"use strict";
// The JSON Schema and the scorer must give the same verdict on every record.
// fixtures/conformance-v0.1.json holds the shared cases. CI runs the scorer over them here,
// with no dependencies; the schema side was cross-checked against the same file locally
// with a JSON Schema 2020-12 validator (see README). The structural tests below keep the
// numbers that both sides hard-code in step.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { LIMITS, validateForecast, validateResolution } = require("../src/scorer.cjs");

const schema = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "schema", "forecast-record-v0.1.schema.json"), "utf8"));
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "conformance-v0.1.json"), "utf8"));
const validators = { forecast: validateForecast, resolution: validateResolution };

test("the conformance corpus is well formed", () => {
  assert.equal(fixture.schema, schema.$id);
  assert.ok(fixture.cases.length >= 70, `expected the full corpus, got ${fixture.cases.length} cases`);
  const names = new Set();
  for (const c of fixture.cases) {
    assert.ok(!names.has(c.name), `duplicate case name: ${c.name}`);
    names.add(c.name);
    assert.ok(Object.hasOwn(validators, c.kind), `${c.name}: unknown kind ${c.kind}`);
    assert.equal(c.record.kind, c.kind, `${c.name}: record.kind`);
    assert.equal(typeof c.valid, "boolean", `${c.name}: valid`);
    if (!c.valid) assert.match(c.code, /^[A-Z_]+$/, `${c.name}: an invalid case names the scorer's error code`);
  }
  assert.ok(fixture.cases.some((c) => c.valid) && fixture.cases.some((c) => !c.valid), "both verdicts are covered");
});

test("the scorer gives every corpus case its expected verdict", () => {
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

test("the schema's length limits are the scorer's LIMITS", () => {
  const f = schema.$defs.forecast.properties;
  const r = schema.$defs.resolution.properties;
  const fromSchema = {
    event: f.event.maxLength,
    resolutionRule: f.resolutionRule.maxLength,
    dependencyGroup: f.dependencyGroup.maxLength,
    "model.product": f.model.properties.product.maxLength,
    "model.promptVersion": f.model.properties.promptVersion.maxLength,
    resolver: r.resolver.maxLength,
  };
  assert.deepEqual(fromSchema, { ...LIMITS });
});

test("the schema bounds version to safe integers and ties supersedes to version", () => {
  const forecast = schema.$defs.forecast;
  assert.equal(forecast.properties.version.minimum, 1);
  assert.equal(forecast.properties.version.maximum, Number.MAX_SAFE_INTEGER);
  const rule = forecast.allOf.find((x) => x.if);
  assert.ok(rule, "an if/then/else rule exists");
  assert.deepEqual(rule.if, { properties: { version: { const: 1 } } });
  assert.deepEqual(rule.then, { properties: { supersedes: { type: "null" } } });
  assert.deepEqual(rule.else, { properties: { supersedes: { type: "string", pattern: "^0x[0-9a-f]{64}$" } } });
});
