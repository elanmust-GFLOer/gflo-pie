"use strict";
// GFLO ⇄ OctoPush bridge worker (DESIGN-005 §6). Dependency-free: callers inject ethers v6 and
// connected Contract objects. One `tick` leases signed review events from the OctoPush bridge API,
// re-checks them, attests them on EAS for the Reformer rule, and reports the outcome. It also
// revokes attestations whose OctoPush source was deleted.
//
// Safety rules:
//   - The issuer signature must recover OCTOPUSH_ISSUER_ADDRESS; otherwise the event is rejected.
//   - The author must have a PIE identity; the reviewer's effective tier must be >= minReviewerTier.
//   - Every chain write is simulated with staticCall first; a resolver revert becomes a rejection
//     with the decoded error name. Transient failures (RPC, HTTP) are NOT reported: the lease
//     expires and the event is retried, never marked "failed" by accident.
//   - Crash recovery: if an event's eventId is already used on chain, the bridge looks up its own
//     earlier attestation and reports that UID instead of attesting twice.
//   - Grants this bridge attested are finalized once their challenge period is over, on the current
//     resolver and on every legacy one (INDEP-REVIEW-01 IR-05).
//   - dryRun never sends a transaction, never reports and, by default, never leases: a lease hides the
//     events from the live bridge until it expires. Only `dryRunLease: true` (BRIDGE_DRY_RUN_LEASE=1)
//     previews leased events, with a warning (IR-05).
//   - An action is `reported: true` only when OctoPush accepted the report (HTTP < 400); a lost report
//     is `reported: false`, and the lease expiry plus recovery re-report it (IR-05).
//   - Lease fencing (BRIDGE-001 P2): every result carries the token of the lease it settles, and an
//     event leased without a valid token is not processed at all. OctoPush refuses a report from a
//     superseded lease (409), so two workers never overwrite each other; the row's current holder
//     settles it, through the recovery path if the other worker already attested.
//   - SEC-04: every attestation carries the bridge's current attester epochs for the rule (the
//     resolver rejects any other with StaleAttesterEpoch). An epoch that changes between the read
//     and the send is transient: the event is retried, never rejected for it.
//   - SEC-04 migration (Notion PIE-SEC04-D1): `legacy` lists earlier resolver deployments
//     ([{ resolver, schemaUID, deployBlock }], deployBlock required). A review already used on any
//     of them is never attested again (no second credit), and an attestation under any known schema
//     stays revocable with its own schema. An attestation under an unknown schema is never revoked by
//     this bridge. History lookups (recovery, earlier revocations) start at the earliest deployBlock
//     of the current and the legacy deployments, so an earlier deployment's attestations are found
//     even when `deployBlock` is the new resolver's.
//   - Boundary: legacy handling holds only under the same EAS instance and the same bridge attester
//     address. An earlier resolver on another EAS, or attested by another address, needs its own
//     cutover plan; this bridge neither sees nor finalizes it.

const ISSUER_DOMAIN = { name: "OctoPush GFLO Issuer", version: "1", chainId: 84532 };
const REVIEW_EVENT_TYPES = {
  OctoPushReviewEvent: [
    { name: "reviewId", type: "bytes32" },
    { name: "roomMessageId", type: "bytes32" },
    { name: "contentFingerprint", type: "bytes32" },
    { name: "version", type: "string" },
    { name: "author", type: "address" },
    { name: "reviewer", type: "address" },
    { name: "reviewedAt", type: "uint64" },
  ],
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

class TransientError extends Error {}

function bridgeApi({ baseUrl, token, fetchImpl = globalThis.fetch }) {
  if (!baseUrl || !token) throw new Error("baseUrl and token are required");
  return async (path, body) => {
    let res;
    try {
      res = await fetchImpl(baseUrl.replace(/\/$/, "") + path, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch (err) {
      throw new TransientError(`HTTP ${path}: ${err.message}`);
    }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (res.status >= 500 || res.status === 429) throw new TransientError(`HTTP ${path}: ${res.status}`);
    return { status: res.status, json };
  };
}

function reviewMessage(ethers, ev) {
  if (!UUID.test(ev.reviewId) || !UUID.test(ev.roomMessageId)) throw new Error("INVALID_UUID");
  if (!/^[0-9a-f]{64}$/.test(ev.contentFingerprint)) throw new Error("INVALID_FINGERPRINT");
  return {
    reviewId: ethers.keccak256(ethers.toUtf8Bytes(ev.reviewId)),
    roomMessageId: ethers.keccak256(ethers.toUtf8Bytes(ev.roomMessageId)),
    contentFingerprint: "0x" + ev.contentFingerprint,
    version: ev.version,
    author: ethers.getAddress(ev.authorWallet),
    reviewer: ethers.getAddress(ev.reviewerWallet),
    reviewedAt: BigInt(ev.reviewedAt),
  };
}

function issuerSignatureValid(ethers, ev, issuerAddress) {
  try {
    const recovered = ethers.verifyTypedData(ISSUER_DOMAIN, REVIEW_EVENT_TYPES, reviewMessage(ethers, ev), ev.issuerSignature);
    return recovered.toLowerCase() === issuerAddress.toLowerCase();
  } catch {
    return false;
  }
}

// SEC-04: the attester epochs a new attestation must carry for `ruleId`: the rule-attester
// generation, and the level generation at the level the rule needs (amount >= HIGH_TRUST_FROM: 2).
async function attesterEpochs(resolver, ruleId, attester) {
  const rule = await resolver.rules(ruleId);
  const required = BigInt(rule.amount) >= BigInt(await resolver.HIGH_TRUST_FROM()) ? 2 : 1;
  return [await resolver.attesterGeneration(ruleId, attester), await resolver.attesterLevelGeneration(attester, required)];
}

function revertName(err, interfaces) {
  const data = err?.data ?? err?.info?.error?.data ?? err?.error?.data;
  if (typeof data === "string" && data.length >= 10) {
    for (const iface of interfaces) {
      try { const parsed = iface.parseError(data); if (parsed) return parsed.name; } catch { /* next */ }
    }
  }
  return err?.revert?.name ?? err?.reason ?? null;
}

async function tick(ctx) {
  const {
    ethers, eas, resolver, core, tierGate, schemaUID, ruleId, issuerAddress,
    deployBlock, limit = 10, minReviewerTier = 1n, dryRun = false, dryRunLease = false, log = () => {}, legacy = [],
  } = ctx;
  if (deployBlock === undefined || deployBlock === null) throw new Error("deployBlock is required");
  if (!issuerAddress || !ethers.isAddress(issuerAddress)) throw new Error("issuerAddress is required");
  for (const d of legacy) {
    if (d.deployBlock === undefined || d.deployBlock === null) throw new Error("legacy deployBlock is required");
  }
  // History starts at the earliest deployment this bridge must know about (SEC-04 migration).
  const historyFrom = Math.min(Number(deployBlock), ...legacy.map((d) => Number(d.deployBlock)));
  const call = bridgeApi(ctx);
  const bridgeAddress = await eas.runner.getAddress();
  const coder = ethers.AbiCoder.defaultAbiCoder();
  const actions = [];
  // The current deployment first, then earlier ones (SEC-04 migration).
  const deployments = [{ resolver, schemaUID }, ...legacy];
  const knownSchemas = new Set(deployments.map((d) => d.schemaUID));

  // BRIDGE-001 P2: every result carries the token of the lease it settles. OctoPush refuses a
  // superseded lease's report (409); the row's current holder settles it, by recovery if needed.
  const report = async (ev, body, record) => {
    let reported = false;
    if (!dryRun) {
      try {
        const r = await call(`/outbox/${ev.id}/result`, { ...body, leaseToken: ev.leaseToken });
        if (r.status === 409) log(`result ${ev.id} -> HTTP 409 (lease superseded or a different result recorded); not reported`);
        else if (r.status >= 400) log(`result ${ev.id} -> HTTP ${r.status}; not reported`);
        else reported = true;
      } catch (err) {
        log(`result ${ev.id} not reported (${err.message}); the lease will expire and recovery will re-report`);
      }
    }
    actions.push({ ...record, reported });
  };
  // A dry run leases only when asked to: a lease hides the events from the live bridge until it expires.
  const mayLease = !dryRun || dryRunLease;
  if (dryRun && dryRunLease) log("dry run with leasing: the previewed events stay hidden from the live bridge until their lease expires");
  if (!mayLease) log("dry run: not leasing events or revocations; only the finalize step is simulated");

  // Finds this bridge's earlier attestation for an eventId under any known schema (crash recovery,
  // and SEC-04 migration). The eventId is the second word in every schema version.
  const findOwnAttestation = async (recipient, eventId) => {
    const logs = await eas.queryFilter(eas.filters.Attested(recipient, bridgeAddress), historyFrom, "latest");
    for (const ev of logs) {
      if (!knownSchemas.has(ev.args.schemaUID)) continue;
      const att = await eas.getAttestation(ev.args.uid);
      if (ethers.dataSlice(att.data, 32, 64) === eventId) return { uid: ev.args.uid, txHash: ev.transactionHash };
    }
    return null;
  };

  // ── 1. Attest leased review events ──────────────────────────
  const leased = mayLease ? await call("/outbox/lease", { limit }) : { status: 200, json: { events: [] } };
  if (leased.status !== 200) throw new Error(`lease failed: HTTP ${leased.status}`);
  for (const ev of leased.json?.events ?? []) {
    const base = { type: "event", id: ev.id };
    // BRIDGE-001 P2: without this lease's token nothing done now could be reported, so nothing is done:
    // no chain write and no report; the lease expires and OctoPush hands the event out again.
    if (typeof ev.leaseToken !== "string" || !UUID.test(ev.leaseToken)) {
      log(`event ${ev.id}: no valid lease token; not processed`);
      actions.push({ ...base, outcome: "retry_later", reason: "lease_token_missing" });
      continue;
    }
    try {
      if (!issuerSignatureValid(ethers, ev, issuerAddress)) {
        await report(ev, { status: "rejected", reason: "issuer_signature_invalid" }, { ...base, outcome: "rejected", reason: "issuer_signature_invalid" });
        continue;
      }
      const msg = reviewMessage(ethers, ev);
      const author = msg.author;
      // Recovery first: an attestation that already exists must be reported, whatever the
      // eligibility of a NEW attestation would be now (e.g. the reviewer's tier dropped since).
      const eventId = msg.reviewId;
      // Settles an event that is already used on chain: reports this bridge's attestation (recovery),
      // or rejects it as used elsewhere. Returns false while the event is unused. `racing`: the event
      // became used after it was checked (another worker); if this bridge's attestation is not
      // visible yet, leave the event to the next tick's recovery instead of rejecting it.
      const settleIfUsed = async (racing = false) => {
        let used = false;
        for (const d of deployments) if (await d.resolver.usedEvents(eventId)) { used = true; break; }
        if (!used) return false;
        const existing = await findOwnAttestation(author, eventId);
        if (existing) {
          await report(ev, { status: "attested", attestationUid: existing.uid, txHash: existing.txHash },
            { ...base, outcome: "attested", uid: existing.uid, recovered: true });
        } else if (racing) {
          throw new TransientError("event used meanwhile, attestation not visible yet; recovery will settle it");
        } else {
          await report(ev, { status: "rejected", reason: "event_already_used" }, { ...base, outcome: "rejected", reason: "event_already_used" });
        }
        return true;
      };
      if (await settleIfUsed()) continue;
      // A rejection is final. With two workers, another worker's attestation of this event may land
      // after the check above (BRIDGE-001 P2, review on #68), so every rejection decided from here on
      // first re-checks the event and settles it as recovery, with this lease's token, if it is used.
      // A rejection for anything else (e.g. reused evidence) stays a rejection, never retried forever.
      const reject = async (reason) => {
        if (await settleIfUsed(true)) return;
        await report(ev, { status: "rejected", reason }, { ...base, outcome: "rejected", reason });
      };
      const identity = await core.getIdentity(author);
      if (!identity.exists) {
        await reject("author_no_identity");
        continue;
      }
      let reviewerTier;
      try {
        reviewerTier = await tierGate.effectiveTier(msg.reviewer);
      } catch (err) {
        if (revertName(err, [tierGate.interface]) === "NoIdentity") reviewerTier = 0n;
        else throw new TransientError(`tier read: ${err.message}`);
      }
      if (BigInt(reviewerTier) < BigInt(minReviewerTier)) {
        await reject("reviewer_tier");
        continue;
      }

      const [ruleEpoch, levelEpoch] = await attesterEpochs(resolver, ruleId, bridgeAddress);
      const request = { schema: schemaUID, data: {
        recipient: author, expirationTime: 0, revocable: true, refUID: ethers.ZeroHash,
        data: coder.encode(["bytes32", "bytes32", "bytes32", "uint256", "uint256"],
          [ruleId, eventId, msg.contentFingerprint, ruleEpoch, levelEpoch]), value: 0 } };
      try {
        await eas.attest.staticCall(request);
      } catch (err) {
        const name = revertName(err, [resolver.interface, eas.interface]);
        if (!name) throw new TransientError(`attest simulation: ${err.message}`);
        if (name === "StaleAttesterEpoch") throw new TransientError("attester epoch changed since it was read");
        await reject(`resolver:${name}`); // a Replay from another worker's attestation is settled here
        continue;
      }
      if (dryRun) { actions.push({ ...base, outcome: "would_attest", reported: false }); continue; }
      const tx = await eas.attest(request);
      const rc = await tx.wait();
      const attested = rc.logs.map((l) => { try { return eas.interface.parseLog(l); } catch { return null; } })
        .find((l) => l && l.name === "Attested");
      await report(ev, { status: "attested", attestationUid: attested.args.uid, txHash: tx.hash },
        { ...base, outcome: "attested", uid: attested.args.uid });
      log(`attested ${ev.id} -> ${attested.args.uid}`);
    } catch (err) {
      if (err instanceof TransientError) { log(`transient on ${ev.id}: ${err.message}`); actions.push({ ...base, outcome: "retry_later" }); continue; }
      log(`unexpected on ${ev.id}: ${err.message}`);
      actions.push({ ...base, outcome: "retry_later" });
    }
  }

  // ── 2. Revoke attestations whose source was deleted ─────────
  const revs = mayLease ? await call("/outbox/revocations/lease", { limit }) : { status: 200, json: { revocations: [] } };
  if (revs.status !== 200) throw new Error(`revocations lease failed: HTTP ${revs.status}`);
  for (const r of revs.json?.revocations ?? []) {
    const base = { type: "revocation", id: r.id, uid: r.attestationUid };
    try {
      const att = await eas.getAttestation(r.attestationUid);
      if (!knownSchemas.has(att.schema)) {
        log(`revocation ${r.id}: attestation schema ${att.schema} is not a known GFLO schema; not revoked`);
        actions.push({ ...base, outcome: "skipped", reason: "unknown_schema" });
        continue;
      }
      let txHash;
      if (att.revocationTime === 0n) {
        // SEC-04 migration: revoke with the attestation's own schema (EAS requires the match).
        const req = { schema: att.schema, data: { uid: r.attestationUid, value: 0 } };
        await eas.revoke.staticCall(req);
        if (dryRun) { actions.push({ ...base, outcome: "would_revoke", reported: false }); continue; }
        const tx = await eas.revoke(req);
        await tx.wait();
        txHash = tx.hash;
      } else {
        const logs = await eas.queryFilter(eas.filters.Revoked(att.recipient, bridgeAddress), historyFrom, "latest");
        const found = logs.find((l) => l.args.uid === r.attestationUid);
        if (!found) { actions.push({ ...base, outcome: "retry_later", reason: "revoked_elsewhere" }); continue; }
        txHash = found.transactionHash;
      }
      let reported = false;
      if (!dryRun) {
        try {
          const res = await call(`/outbox/${r.id}/revocation-result`, { revoked: true, txHash });
          if (res.status >= 400) log(`revocation ${r.id} -> HTTP ${res.status}; not reported`);
          else reported = true;
        } catch (err) { log(`revocation ${r.id} not reported (${err.message})`); }
      }
      actions.push({ ...base, outcome: "revoked", reported });
    } catch (err) {
      log(`revocation ${r.id}: ${err.message}`);
      actions.push({ ...base, outcome: "retry_later" });
    }
  }
  // ── 3. Finalize this bridge's grants after the challenge period ──
  // finalize() is permissionless; without it, attested XP would stay PENDING forever. The current
  // resolver first, then every legacy one, each from its own deployBlock (INDEP-REVIEW-01 IR-05).
  const provider = eas.runner.provider ?? eas.runner;
  const now = BigInt((await provider.getBlock("latest")).timestamp);
  const seen = new Set();
  for (const d of [{ resolver, deployBlock }, ...legacy]) {
    const at = (await d.resolver.getAddress()).toLowerCase();
    if (seen.has(at)) continue;
    seen.add(at);
    const pending = await d.resolver.queryFilter(d.resolver.filters.GrantPending(null, null, bridgeAddress), Number(d.deployBlock), "latest");
    for (const ev of pending) {
      const uid = ev.args.uid;
      const base = { type: "finalize", uid };
      try {
        const g = await d.resolver.grants(uid);
        if (BigInt(g.status) !== 1n || now < BigInt(g.finalizesAt)) continue; // not PENDING, or too early
        await d.resolver.finalize.staticCall(uid);
        if (dryRun) { actions.push({ ...base, outcome: "would_finalize" }); continue; }
        const tx = await d.resolver.connect(eas.runner).finalize(uid);
        await tx.wait();
        actions.push({ ...base, outcome: "finalized", tx: tx.hash });
        log(`finalized ${uid}`);
      } catch (err) {
        log(`finalize ${uid}: ${err.message}`);
        actions.push({ ...base, outcome: "retry_later" });
      }
    }
  }
  return actions;
}

module.exports = { tick, attesterEpochs, ISSUER_DOMAIN, REVIEW_EVENT_TYPES, reviewMessage, issuerSignatureValid };
