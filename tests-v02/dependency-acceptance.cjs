"use strict";
// PR14 dependency acceptance: passes only if every advisory npm audit reports is accepted, for the
// same package, by the owner-decided risk register, and the acceptance has not expired. The register
// is bound to the exact lockfile it measured: any lockfile change needs a new register version.
// Fails closed on anything missing, malformed or unexpected.
//
// node dependency-acceptance.cjs <npm-audit-raw.json> <exit-code file> <register.json> <package-lock.json> [--today YYYY-MM-DD]
// (--today exists for offline tests only; CI never passes it.)
const fs = require("node:fs");
const crypto = require("node:crypto");

function decide({ audit, exitCode, register, lockBytes, today }) {
  const out = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) return { ok: false, out: [`invalid date ${today}`] };
  if (exitCode === 0) return { ok: true, out: ["npm audit reported no vulnerabilities."] };
  if (!audit || typeof audit.vulnerabilities !== "object" || !audit.metadata || typeof audit.metadata.vulnerabilities?.total !== "number") {
    return { ok: false, out: ["the npm audit report is malformed"] };
  }
  if (!register || register.status !== "DECIDED" || !Array.isArray(register.acceptance?.entries)) {
    return { ok: false, out: ["the risk register has no decided acceptance list"] };
  }
  const lockSha = crypto.createHash("sha256").update(lockBytes).digest("hex");
  const measured = register.measurement?.sha256?.["tests-v02/package-lock.json"];
  if (lockSha !== measured) {
    return { ok: false, out: [`the lockfile (sha256 ${lockSha}) is not the one the register measured (${measured}); a lockfile change needs a new register version`] };
  }
  const live = new Map();
  for (const e of register.acceptance.entries) {
    if (!e || typeof e.package !== "string" || typeof e.advisory !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(e.expiresAt || "")) {
      return { ok: false, out: ["the acceptance list has a malformed entry"] };
    }
    if (e.expiresAt >= today) live.set(`${e.package} ${e.advisory}`, e.expiresAt);
  }
  const accepted = [];
  const open = [];
  for (const [name, v] of Object.entries(audit.vulnerabilities)) {
    if (!v || !Array.isArray(v.via)) { open.push(`${name} (malformed entry)`); continue; }
    for (const via of v.via) {
      if (typeof via !== "object" || via === null) continue; // propagated from another package listed here
      const id = String(via.url || "").split("/").pop();
      const key = `${name} ${id}`;
      if (id && live.has(key)) accepted.push(`${key} (until ${live.get(key)})`);
      else open.push(key || `${name} (no advisory id)`);
    }
  }
  if (accepted.length === 0 && open.length === 0) return { ok: false, out: ["npm audit exited non-zero but listed no advisory"] };
  out.push(`accepted (${accepted.length}): ${accepted.join(", ") || "none"}`);
  if (open.length) {
    out.push(`not accepted or expired (${open.length}): ${open.join(", ")}`);
    return { ok: false, out };
  }
  return { ok: true, out };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf("--today");
  const today = i >= 0 ? args.splice(i, 2)[1] : new Date().toISOString().slice(0, 10);
  const [auditPath, exitPath, registerPath, lockPath] = args;
  let result;
  try {
    result = decide({
      audit: JSON.parse(fs.readFileSync(auditPath, "utf8")),
      exitCode: Number(fs.readFileSync(exitPath, "utf8").trim()),
      register: JSON.parse(fs.readFileSync(registerPath, "utf8")),
      lockBytes: fs.readFileSync(lockPath),
      today,
    });
  } catch (error) {
    result = { ok: false, out: [`cannot read the inputs: ${error.message}`] };
  }
  for (const line of result.out) console.log(line);
  if (!result.ok) {
    console.log("::error::PR14 dependency acceptance is OPEN: fix or explicitly accept each remaining advisory in a new, owner-decided register version.");
    process.exit(1);
  }
  console.log("PR14 dependency acceptance: every reported advisory is accepted by the decided register and not expired.");
}

module.exports = { decide };
