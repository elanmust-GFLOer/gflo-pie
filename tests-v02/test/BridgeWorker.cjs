const { expect } = require("chai");
const { ethers, network } = require("hardhat");
const http = require("node:http");
const { randomUUID, randomBytes } = require("node:crypto");

// DESIGN-005 §6: the GFLO bridge worker against the real contracts (EAS, PIE core, Path registry,
// XPAttestationResolverV02, Registry, EffectiveTierGate, TierProgression) and a mock of the OctoPush
// L3 bridge API (Bearer token, lease, idempotent results, revocations), signed by a test issuer key.
const bridge = require("../../bridge/octopush-bridge.cjs");
const EAS_ART = require("@ethereum-attestation-service/eas-contracts/artifacts/contracts/EAS.sol/EAS.json");
const REG_ART = require("@ethereum-attestation-service/eas-contracts/artifacts/contracts/SchemaRegistry.sol/SchemaRegistry.json");
const { attesterEpochs } = require("../fixtures/eas-epochs.cjs");

const id = (s) => ethers.id(s);
const DAY = 86400;
const REF_RULE = id("reformer.octopush-room-review-accepted");
const SOV_RULE = id("sovereign.weekly-consistency");
const TOKEN = randomBytes(32).toString("hex");
const advance = async (s) => { await network.provider.send("evm_increaseTime", [s]); await network.provider.send("evm_mine"); };
const deploy = async (name, ...args) => { const c = await (await ethers.getContractFactory(name)).deploy(...args); await c.waitForDeployment(); return c; };
const addr = (c) => c.getAddress();

// ── Mock OctoPush bridge API ────────────────────────────────
function startOctoPush({ issuer }) {
  const rows = new Map();
  // onResult: a one-shot hook that runs when the next result arrives, to model what happened at
  // OctoPush while the bridge was attesting (another worker re-leased the row, the source was deleted).
  const state = { failNextResult: false, reports: [], reportTokens: [], leaseCalls: 0, omitLeaseToken: false, onResult: null };
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const send = (status, obj) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { error: "UNAUTHORIZED" });
    const json = body ? JSON.parse(body) : {};
    let m;
    if (req.url === "/outbox/lease") {
      state.leaseCalls++;
      const events = [];
      for (const r of rows.values()) {
        if (events.length >= json.limit) break;
        if (r.status === "ready" || (r.status === "leased" && r.leaseExpired)) {
          r.status = "leased"; r.leaseExpired = false; r.leaseToken = randomUUID(); // every lease gets a new token
          events.push({ id: r.id, reviewId: r.reviewId, roomMessageId: r.roomMessageId, contentFingerprint: r.contentFingerprint,
            version: r.version, authorWallet: r.authorWallet, reviewerWallet: r.reviewerWallet, reviewedAt: r.reviewedAt,
            issuerSignature: r.issuerSignature, ...(state.omitLeaseToken ? {} : { leaseToken: r.leaseToken }) });
        }
      }
      return send(200, { events });
    }
    if ((m = req.url.match(/^\/outbox\/([0-9a-f-]+)\/result$/))) {
      const r = rows.get(m[1]);
      if (!r) return send(404, { error: "NOT_FOUND" });
      if (state.failNextResult) { state.failNextResult = false; return send(503, { error: "BRIDGE_UNAVAILABLE" }); }
      if (state.onResult) { const hook = state.onResult; state.onResult = null; hook(r); }
      // gflo_report_outbox_result with lease-token fencing (BRIDGE-001 P2, octopush-huaios).
      const { leaseToken, ...result } = json;
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(leaseToken ?? "")) return send(400, { error: "INVALID_BODY" });
      state.reportTokens.push({ id: r.id, leaseToken });
      if (r.status === "leased") {
        if (leaseToken !== r.leaseToken) return send(409, { error: "CONFLICT" }); // a superseded lease
        r.status = result.status; r.result = result; state.reports.push({ id: r.id, ...result });
        return send(200, { result: "ok" });
      }
      if (r.status === "source_deleted" && !r.result && leaseToken === r.leaseToken) { // in flight at deletion
        if (result.status !== "attested") return send(200, { result: "noop" });
        r.status = "attested"; r.result = result; state.reports.push({ id: r.id, ...result });
        return send(200, { result: "ok" });
      }
      const same = r.result && JSON.stringify(r.result) === JSON.stringify(result);
      return same ? send(200, { result: "noop" }) : send(409, { error: "CONFLICT" });
    }
    if (req.url === "/outbox/revocations/lease") {
      state.leaseCalls++;
      const revocations = [...rows.values()].filter((r) => r.status === "attested" && r.sourceDeleted && !r.revocationTx)
        .slice(0, json.limit).map((r) => ({ id: r.id, attestationUid: r.result.attestationUid }));
      return send(200, { revocations });
    }
    if ((m = req.url.match(/^\/outbox\/([0-9a-f-]+)\/revocation-result$/))) {
      const r = rows.get(m[1]);
      if (!r) return send(404, { error: "NOT_FOUND" });
      if (r.revocationTx) return r.revocationTx === json.txHash ? send(200, { result: "noop" }) : send(409, { error: "CONFLICT" });
      r.revocationTx = json.txHash; return send(200, { result: "ok" });
    }
    return send(404, { error: "NOT_FOUND" });
  });
  const add = async ({ author, reviewer, signer = issuer, version = "agent-v1", contentFingerprint = randomBytes(32).toString("hex") }) => {
    const row = { id: randomUUID(), reviewId: randomUUID(), roomMessageId: randomUUID(),
      contentFingerprint, version, authorWallet: author.toLowerCase(),
      reviewerWallet: reviewer.toLowerCase(), reviewedAt: Math.floor(Date.now() / 1000), status: "ready" };
    row.issuerSignature = await signer.signTypedData(bridge.ISSUER_DOMAIN, bridge.REVIEW_EVENT_TYPES, bridge.reviewMessage(ethers, row));
    rows.set(row.id, row);
    return row;
  };
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () =>
    resolve({ url: `http://127.0.0.1:${server.address().port}`, rows, state, add, close: () => new Promise((r) => server.close(r)) })));
}

describe("DESIGN-005 — GFLO bridge worker (OctoPush review events → EAS)", function () {
  let api;
  afterEach(async () => { if (api) await api.close(); api = null; });

  async function setup() {
    const [gov, bridgeSigner, govAttester, author, reviewer, newbie] = await ethers.getSigners();
    const schemaRegistry = await (new ethers.ContractFactory(REG_ART.abi, REG_ART.bytecode, gov)).deploy();
    const eas = await (new ethers.ContractFactory(EAS_ART.abi, EAS_ART.bytecode, gov)).deploy(await addr(schemaRegistry));
    const core = await deploy("PIECoreIgnitionV01", gov.address);
    const paths = await deploy("PathRuleRegistryV01", gov.address);
    const resolver = await deploy("XPAttestationResolverV02", await addr(eas), await addr(core), await addr(paths), gov.address);
    await schemaRegistry.register(await resolver.SCHEMA(), await addr(resolver), true);
    const registry = await deploy("TrustedXPSourceRegistryV02", await addr(core), gov.address);
    await registry.proposePolicy(await addr(resolver), ethers.keccak256(await ethers.provider.getCode(await addr(resolver))), gov.address);
    await registry.activatePolicy(); await registry.setPaused(false);
    const gate = await deploy("EffectiveTierGateV01", await addr(core), await addr(registry));
    const progression = await deploy("TierProgressionV01", await addr(core), await addr(registry));
    await core.bindIgnition(await addr(progression));
    for (const [rule, path, attester] of [[REF_RULE, 2, bridgeSigner], [SOV_RULE, 1, govAttester]]) {
      await resolver.registerRule(rule, 350, 1000); await paths.assignRule(rule, path);
      await resolver.setAttesterLevel(attester.address, 1); await resolver.setRuleAttester(rule, attester.address, true);
    }
    await core.connect(author).createIdentity(2);
    await core.connect(reviewer).createIdentity(2);
    await core.connect(newbie).createIdentity(2);
    const schemaUID = await resolver.schemaUID();
    const deployBlock = (await ethers.provider.getBlockNumber()) - 30;

    // Reviewer earns Tier 1 the production way: verified XP, then 30 days of sustained growth.
    let n = 0;
    const govGrant = async (to) => {
      n++;
      const [ruleEpoch, levelEpoch] = await attesterEpochs(resolver, SOV_RULE, govAttester); // SEC-04
      const data = ethers.AbiCoder.defaultAbiCoder().encode(["bytes32", "bytes32", "bytes32", "uint256", "uint256"], [SOV_RULE, id("g" + n), id("gd" + n), ruleEpoch, levelEpoch]);
      const rc = await (await eas.connect(govAttester).attest({ schema: schemaUID, data: { recipient: to, expirationTime: 0, revocable: true, refUID: ethers.ZeroHash, data, value: 0 } })).wait();
      return rc.logs.map((l) => { try { return eas.interface.parseLog(l); } catch { return null; } }).find((l) => l && l.name === "Attested").args.uid;
    };
    const u = [await govGrant(reviewer.address), await govGrant(reviewer.address), await govGrant(reviewer.address)];
    await advance(3 * DAY); for (const x of u) await resolver.finalize(x);
    await progression.connect(reviewer).start();
    const g = await govGrant(reviewer.address); await advance(3 * DAY); await resolver.finalize(g);
    await advance(30 * DAY); await progression.connect(reviewer).complete();
    expect(await gate.effectiveTier(reviewer.address)).to.equal(1n);

    const issuer = ethers.Wallet.createRandom();
    api = await startOctoPush({ issuer });
    const ctx = { ethers, eas: eas.connect(bridgeSigner), resolver, core, tierGate: gate, schemaUID, ruleId: REF_RULE,
      issuerAddress: issuer.address, deployBlock, baseUrl: api.url, token: TOKEN };
    // SEC-04 migration tests: an earlier resolver deployment (the same code, deployed again: the
    // pre-SEC-04 code is no longer buildable from this tree) with the bridge as its attester.
    const deployLegacy = async () => {
      const legacyBlock = await ethers.provider.getBlockNumber();
      const legacy = await deploy("XPAttestationResolverV02", await addr(eas), await addr(core), await addr(paths), gov.address);
      await schemaRegistry.register(await legacy.SCHEMA(), await addr(legacy), true);
      await legacy.registerRule(REF_RULE, 350, 1000);
      await legacy.setAttesterLevel(bridgeSigner.address, 1); await legacy.setRuleAttester(REF_RULE, bridgeSigner.address, true);
      return { resolver: legacy, schemaUID: await legacy.schemaUID(), deployBlock: legacyBlock };
    };
    return { gov, bridgeSigner, author, reviewer, newbie, eas, resolver, core, gate, schemaUID, issuer, ctx, reviewerGrants: [...u, g], deployLegacy };
  }

  it("attests a valid review event for the author, with the Reformer Path bonus, and reports the UID", async function () {
    const { author, reviewer, resolver, ctx } = await setup();
    const row = await api.add({ author: author.address, reviewer: reviewer.address });
    const acts = await bridge.tick(ctx);
    expect(acts.map((a) => a.outcome)).to.deep.equal(["attested"]);
    const report = api.state.reports.find((r) => r.id === row.id);
    expect(report.status).to.equal("attested");
    const grant = await resolver.grants(report.attestationUid);
    expect(grant.recipient).to.equal(author.address);
    expect(grant.amount).to.equal(420n); // 350 + 20% on the author's selected Reformer Path
    expect(grant.status).to.equal(1n);   // PENDING: the 3-day challenge period still applies
    expect(await bridge.tick(ctx)).to.deep.equal([]); // nothing left to do
  });

  it("rejects a forged issuer signature without touching the chain", async function () {
    const { author, reviewer, resolver, ctx } = await setup();
    const forger = ethers.Wallet.createRandom();
    const row = await api.add({ author: author.address, reviewer: reviewer.address, signer: forger });
    await bridge.tick(ctx);
    expect(api.state.reports).to.deep.equal([{ id: row.id, status: "rejected", reason: "issuer_signature_invalid" }]);
    expect(await resolver.usedEvents(ethers.keccak256(ethers.toUtf8Bytes(row.reviewId)))).to.equal(false);
  });

  it("rejects a Tier 0 reviewer and an author without a PIE identity", async function () {
    const { author, reviewer, newbie, ctx } = await setup();
    const lowTier = await api.add({ author: author.address, reviewer: newbie.address });
    const noId = await api.add({ author: ethers.Wallet.createRandom().address, reviewer: reviewer.address });
    await bridge.tick(ctx);
    const byId = Object.fromEntries(api.state.reports.map((r) => [r.id, r.reason]));
    expect(byId[lowTier.id]).to.equal("reviewer_tier");
    expect(byId[noId.id]).to.equal("author_no_identity");
  });

  it("turns an on-chain rule violation into a named rejection (daily cap)", async function () {
    const { author, reviewer, ctx } = await setup();
    for (let i = 0; i < 4; i++) await api.add({ author: author.address, reviewer: reviewer.address }); // 4 x 420 > 1500
    await bridge.tick(ctx);
    expect(api.state.reports.map((r) => r.status === "attested" ? "attested" : r.reason))
      .to.deep.equal(["attested", "attested", "attested", "resolver:LimitReached"]);
  });

  it("recovers after a lost report: re-leased event is reported with the existing UID, never attested twice", async function () {
    const { author, reviewer, eas, ctx } = await setup();
    const row = await api.add({ author: author.address, reviewer: reviewer.address });
    api.state.failNextResult = true;                       // attest succeeds, the report is lost (503)
    expect((await bridge.tick(ctx)).map((a) => a.outcome)).to.deep.equal(["attested"]);
    expect(api.rows.get(row.id).status).to.equal("leased");
    api.rows.get(row.id).leaseExpired = true;              // lease expires, OctoPush hands it out again
    const before = (await eas.queryFilter(eas.filters.Attested())).length;
    const acts = await bridge.tick(ctx);
    expect(acts).to.have.length(1);
    expect(acts[0]).to.include({ outcome: "attested", recovered: true });
    expect((await eas.queryFilter(eas.filters.Attested())).length).to.equal(before);
    expect(api.rows.get(row.id).status).to.equal("attested");
  });

  it("revokes an attestation whose OctoPush source was deleted, once, and removes the XP", async function () {
    const { author, reviewer, resolver, ctx } = await setup();
    const row = await api.add({ author: author.address, reviewer: reviewer.address });
    await bridge.tick(ctx);
    const uid = api.state.reports[0].attestationUid;
    api.rows.get(row.id).sourceDeleted = true;              // author deleted the task in OctoPush
    const acts = await bridge.tick(ctx);
    expect(acts.map((a) => a.outcome)).to.deep.equal(["revoked"]);
    expect((await resolver.grants(uid)).status).to.equal(3n); // REVOKED
    expect(api.rows.get(row.id).revocationTx).to.match(/^0x[0-9a-f]{64}$/);
    expect(await bridge.tick(ctx)).to.deep.equal([]);
  });

  // ── BRIDGE-001 P2: lease-token fencing ─────────────────────
  // The expectations below were written before the bridge change; each case failed on the earlier bridge.
  it("P2-F1: every result report carries the token of the lease it settles", async function () {
    const { author, reviewer, ctx } = await setup();
    const ok = await api.add({ author: author.address, reviewer: reviewer.address });
    const forged = await api.add({ author: author.address, reviewer: reviewer.address, signer: ethers.Wallet.createRandom() });
    await bridge.tick(ctx);
    expect(api.state.reportTokens.map((t) => t.id).sort()).to.deep.equal([ok.id, forged.id].sort());
    for (const t of api.state.reportTokens) expect(t.leaseToken).to.equal(api.rows.get(t.id).leaseToken);
    expect(api.state.reports.map((r) => r.status).sort()).to.deep.equal(["attested", "rejected"]);
  });

  it("P2-F2: a report from a superseded lease is refused; the next holder's recovery settles the row with the one attestation", async function () {
    const { author, reviewer, ctx } = await setup();
    const row = await api.add({ author: author.address, reviewer: reviewer.address });
    api.state.onResult = (r) => { r.leaseToken = randomUUID(); }; // meanwhile the lease expired and another worker took it
    const [first] = await bridge.tick(ctx);
    expect(first).to.include({ outcome: "attested", reported: false });
    expect(api.state.reports).to.deep.equal([]);                  // the stale lease settled nothing
    expect(api.rows.get(row.id).status).to.equal("leased");
    api.rows.get(row.id).leaseExpired = true;                     // that lease expires too; the row is handed out again
    const [second] = await bridge.tick(ctx);
    expect(second).to.include({ outcome: "attested", recovered: true, uid: first.uid, reported: true });
    expect(api.state.reports.map((r) => [r.status, r.attestationUid])).to.deep.equal([["attested", first.uid]]);
    expect((await ctx.eas.queryFilter(ctx.eas.filters.Attested(author.address))).length).to.equal(1); // never attested twice
  });

  it("P2-F3: if the source is deleted while the event is in flight, the attestation is recorded and revoked in the same tick", async function () {
    const { author, reviewer, resolver, ctx } = await setup();
    const row = await api.add({ author: author.address, reviewer: reviewer.address });
    api.state.onResult = (r) => { r.status = "source_deleted"; r.sourceDeleted = true; }; // the author deleted the task meanwhile
    const acts = await bridge.tick(ctx);
    const att = acts.find((a) => a.type === "event");
    expect(att).to.include({ outcome: "attested", reported: true });
    expect(acts.find((a) => a.type === "revocation")).to.include({ outcome: "revoked", uid: att.uid, reported: true });
    expect((await resolver.grants(att.uid)).status).to.equal(3n); // REVOKED
    expect(api.rows.get(row.id).revocationTx).to.match(/^0x[0-9a-f]{64}$/);
  });

  it("P2-F4: an event without a lease token is never attested and never reported", async function () {
    const { author, reviewer, resolver, ctx } = await setup();
    api.state.omitLeaseToken = true;
    const row = await api.add({ author: author.address, reviewer: reviewer.address });
    expect(await bridge.tick(ctx)).to.deep.equal([{ type: "event", id: row.id, outcome: "retry_later", reason: "lease_token_missing" }]);
    expect(await resolver.usedEvents(ethers.keccak256(ethers.toUtf8Bytes(row.reviewId)))).to.equal(false);
    expect(api.state.reportTokens).to.deep.equal([]);
  });

  // Copilot review on #68: a superseded worker's attestation that lands after this worker's usedEvents
  // check makes the simulation revert with Replay. Written before the fix; failed on the earlier bridge.
  it("P2-F5: another worker's attestation landing between the usedEvents check and the simulation is settled as recovery", async function () {
    const { author, reviewer, resolver, ctx } = await setup();
    const row = await api.add({ author: author.address, reviewer: reviewer.address });
    const eventId = ethers.keccak256(ethers.toUtf8Bytes(row.reviewId));
    let landed = false;
    const racingResolver = new Proxy(resolver, { get: (target, prop) => prop !== "usedEvents" ? target[prop] : async (id) => {
      const used = await target.usedEvents(id);
      if (!landed) {                                              // the superseded worker's tx confirms right after this read
        landed = true;
        const [ruleEpoch, levelEpoch] = await attesterEpochs(resolver, REF_RULE, await ctx.eas.runner.getAddress());
        const data = ethers.AbiCoder.defaultAbiCoder().encode(["bytes32", "bytes32", "bytes32", "uint256", "uint256"],
          [REF_RULE, eventId, "0x" + row.contentFingerprint, ruleEpoch, levelEpoch]);
        await (await ctx.eas.attest({ schema: ctx.schemaUID, data: { recipient: author.address, expirationTime: 0, revocable: true, refUID: ethers.ZeroHash, data, value: 0 } })).wait();
      }
      return used;
    } });
    const [act] = await bridge.tick({ ...ctx, resolver: racingResolver });
    expect(act).to.include({ outcome: "attested", recovered: true, reported: true });
    expect(api.state.reports.map((r) => [r.status, r.attestationUid])).to.deep.equal([["attested", act.uid]]);
    expect((await ctx.eas.queryFilter(ctx.eas.filters.Attested(author.address))).length).to.equal(1);
  });

  // Copilot review on #68 (second pass): the same race, but the rejection comes from the bridge's own
  // policy (reviewer tier) before any simulation. Written before the fix; failed on the earlier bridge.
  it("P2-F7: another worker's attestation landing before a tier rejection is settled as recovery, not rejected", async function () {
    const { author, newbie, resolver, ctx } = await setup();      // newbie: effective tier 0, below minReviewerTier
    const row = await api.add({ author: author.address, reviewer: newbie.address });
    const eventId = ethers.keccak256(ethers.toUtf8Bytes(row.reviewId));
    let landed = false;
    const racingResolver = new Proxy(resolver, { get: (target, prop) => prop !== "usedEvents" ? target[prop] : async (id) => {
      const used = await target.usedEvents(id);
      if (!landed) {                                              // the superseded worker's tx confirms right after this read
        landed = true;
        const [ruleEpoch, levelEpoch] = await attesterEpochs(resolver, REF_RULE, await ctx.eas.runner.getAddress());
        const data = ethers.AbiCoder.defaultAbiCoder().encode(["bytes32", "bytes32", "bytes32", "uint256", "uint256"],
          [REF_RULE, eventId, "0x" + row.contentFingerprint, ruleEpoch, levelEpoch]);
        await (await ctx.eas.attest({ schema: ctx.schemaUID, data: { recipient: author.address, expirationTime: 0, revocable: true, refUID: ethers.ZeroHash, data, value: 0 } })).wait();
      }
      return used;
    } });
    const [act] = await bridge.tick({ ...ctx, resolver: racingResolver });
    expect(act).to.include({ outcome: "attested", recovered: true, reported: true });
    expect(api.state.reports.map((r) => [r.status, r.attestationUid])).to.deep.equal([["attested", act.uid]]);
  });

  it("P2-F6: a Replay that is not this event (reused evidence) is still rejected, never retried forever", async function () {
    const { author, reviewer, ctx } = await setup();
    const first = await api.add({ author: author.address, reviewer: reviewer.address });
    await bridge.tick(ctx);
    const copy = await api.add({ author: author.address, reviewer: reviewer.address, contentFingerprint: first.contentFingerprint });
    expect(await bridge.tick(ctx)).to.deep.equal([{ type: "event", id: copy.id, outcome: "rejected", reason: "resolver:Replay", reported: true }]);
  });

  it("review fix: finalizes its own grants after the challenge period, so XP actually lands", async function () {
    const { author, reviewer, resolver, ctx } = await setup();
    await api.add({ author: author.address, reviewer: reviewer.address });
    await bridge.tick(ctx);
    const uid = api.state.reports[0].attestationUid;
    expect(await bridge.tick(ctx)).to.deep.equal([]);           // still inside the challenge period
    expect((await resolver.grants(uid)).status).to.equal(1n);
    await advance(3 * DAY);
    const acts = await bridge.tick(ctx);
    expect(acts.map((a) => [a.type, a.outcome])).to.deep.equal([["finalize", "finalized"]]);
    expect((await resolver.grants(uid)).status).to.equal(2n);   // VALID
    expect(await resolver.totalXP(author.address)).to.equal(25n + 420n);
    expect(await bridge.tick(ctx)).to.deep.equal([]);           // idempotent
  });

  it("review fix: a lost report is recovered even if the reviewer's tier dropped meanwhile", async function () {
    const { gov, author, reviewer, resolver, gate, ctx, reviewerGrants } = await setup();
    const row = await api.add({ author: author.address, reviewer: reviewer.address });
    api.state.failNextResult = true;
    await bridge.tick(ctx);                                       // attested, report lost
    await resolver.connect(gov).governanceRevoke(reviewerGrants[0], id("FRAUD"));
    await resolver.connect(gov).governanceRevoke(reviewerGrants[1], id("FRAUD"));
    expect(await gate.effectiveTier(reviewer.address)).to.equal(0n);
    api.rows.get(row.id).leaseExpired = true;
    const acts = await bridge.tick(ctx);
    expect(acts[0]).to.include({ outcome: "attested", recovered: true });
    expect(api.rows.get(row.id).status).to.equal("attested");
  });

  it("dry run with leasing (dryRunLease) previews the event, changes nothing on chain and reports nothing", async function () {
    const { author, reviewer, resolver, ctx } = await setup();
    const row = await api.add({ author: author.address, reviewer: reviewer.address });
    // IR-05: a plain dry run no longer leases; this preview asks for it explicitly.
    const acts = await bridge.tick({ ...ctx, dryRun: true, dryRunLease: true });
    expect(acts.map((a) => a.outcome)).to.deep.equal(["would_attest"]);
    expect(api.state.reports).to.deep.equal([]);
    expect(await resolver.usedEvents(ethers.keccak256(ethers.toUtf8Bytes(row.reviewId)))).to.equal(false);
  });

  // INDEP-REVIEW-01 IR-05 (#63). Expectations written before the first run; each failed on the
  // earlier bridge: a dry run leased (2 lease calls), a lost report was marked reported, and a grant
  // pending on a legacy resolver was never finalized.
  it("IR-05: a dry run never leases (no event or revocation lease) and reports nothing", async function () {
    const { author, reviewer, ctx } = await setup();
    const row = await api.add({ author: author.address, reviewer: reviewer.address });
    const acts = await bridge.tick({ ...ctx, dryRun: true });
    expect(api.state.leaseCalls).to.equal(0);
    expect(acts.filter((a) => a.type !== "finalize")).to.deep.equal([]);
    expect(api.state.reports).to.deep.equal([]);
    expect(api.rows.get(row.id).status).to.equal("ready");   // still available to the live bridge
  });

  it("IR-05: an action is marked reported only when OctoPush accepted the report", async function () {
    const { author, reviewer, ctx } = await setup();
    const row = await api.add({ author: author.address, reviewer: reviewer.address });
    api.state.failNextResult = true;                          // attest succeeds, the report gets 503
    const lost = await bridge.tick(ctx);
    expect(lost[0]).to.include({ outcome: "attested", reported: false });
    api.rows.get(row.id).leaseExpired = true;
    const recovered = await bridge.tick(ctx);
    expect(recovered[0]).to.include({ outcome: "attested", recovered: true, reported: true });
  });

  it("IR-05: grants this bridge left pending on a legacy resolver are finalized too", async function () {
    const { author, reviewer, ctx, deployLegacy } = await setup();
    const legacy = await deployLegacy();
    await api.add({ author: author.address, reviewer: reviewer.address });
    await bridge.tick({ ...ctx, ...legacy });                // attested on the earlier resolver
    const uid = api.state.reports[0].attestationUid;
    expect((await legacy.resolver.grants(uid)).status).to.equal(1n); // PENDING
    await advance(3 * DAY);
    const acts = await bridge.tick({ ...ctx, legacy: [legacy] }); // the new resolver is now the main one
    expect(acts.filter((a) => a.type === "finalize").map((a) => [a.uid, a.outcome])).to.deep.equal([[uid, "finalized"]]);
    expect((await legacy.resolver.grants(uid)).status).to.equal(2n); // VALID
  });

  it("SEC-04: the attestation carries the bridge's current epochs; after a remove and re-add it attests under epoch 1", async function () {
    const { gov, bridgeSigner, author, reviewer, eas, resolver, ctx } = await setup();
    await api.add({ author: author.address, reviewer: reviewer.address });
    await bridge.tick(ctx);
    const words = async (uid) => ethers.AbiCoder.defaultAbiCoder().decode(["bytes32", "bytes32", "bytes32", "uint256", "uint256"], (await eas.getAttestation(uid)).data);
    expect((await words(api.state.reports[0].attestationUid)).slice(3)).to.deep.equal([0n, 0n]);
    await resolver.connect(gov).setRuleAttester(REF_RULE, bridgeSigner.address, false);
    await resolver.connect(gov).setRuleAttester(REF_RULE, bridgeSigner.address, true);
    await api.add({ author: author.address, reviewer: reviewer.address });
    const acts = await bridge.tick(ctx);
    expect(acts.map((a) => a.outcome)).to.deep.equal(["attested"]);
    expect((await words(api.state.reports[1].attestationUid)).slice(3)).to.deep.equal([1n, 0n]);
  });

  it("SEC-04: an epoch that changes between the read and the send is retried, never reported as rejected", async function () {
    const { gov, bridgeSigner, author, reviewer, resolver, ctx } = await setup();
    const row = await api.add({ author: author.address, reviewer: reviewer.address });
    await resolver.connect(gov).setRuleAttester(REF_RULE, bridgeSigner.address, false);
    await resolver.connect(gov).setRuleAttester(REF_RULE, bridgeSigner.address, true);
    // A resolver view that still returns the epoch from before the change (the race).
    const stale = new Proxy(resolver, { get: (t, p) => (p === "attesterGeneration" ? async () => 0n : Reflect.get(t, p)) });
    const acts = await bridge.tick({ ...ctx, resolver: stale });
    expect(acts.map((a) => a.outcome)).to.deep.equal(["retry_later"]);
    expect(api.state.reports).to.deep.equal([]);
    api.rows.get(row.id).leaseExpired = true;
    expect((await bridge.tick(ctx)).map((a) => a.outcome)).to.deep.equal(["attested"]);
  });

  it("SEC-04 migration (D1): a review credited on an earlier resolver is never credited again on the new one", async function () {
    const { author, reviewer, eas, resolver, ctx, deployLegacy } = await setup();
    const legacy = await deployLegacy();
    const row = await api.add({ author: author.address, reviewer: reviewer.address });
    api.state.failNextResult = true;                        // attested on the earlier resolver, report lost
    expect((await bridge.tick({ ...ctx, ...legacy })).map((a) => a.outcome)).to.deep.equal(["attested"]);
    const eventId = ethers.keccak256(ethers.toUtf8Bytes(row.reviewId));
    expect(await legacy.resolver.usedEvents(eventId)).to.equal(true);
    // Without the earlier deployment configured, the new resolver would credit the same review again:
    api.rows.get(row.id).leaseExpired = true;
    expect((await bridge.tick({ ...ctx, dryRun: true, dryRunLease: true })).map((a) => a.outcome)).to.deep.equal(["would_attest"]);
    // With it configured, the bridge reports the existing attestation and attests nothing new.
    api.rows.get(row.id).leaseExpired = true;
    const before = (await eas.queryFilter(eas.filters.Attested())).length;
    const acts = await bridge.tick({ ...ctx, legacy: [legacy] });
    expect(acts[0]).to.include({ outcome: "attested", recovered: true });
    expect((await eas.queryFilter(eas.filters.Attested())).length).to.equal(before);
    expect(await resolver.usedEvents(eventId)).to.equal(false);
    expect(api.rows.get(row.id).result.attestationUid).to.equal(acts[0].uid);
    expect((await eas.getAttestation(acts[0].uid)).schema).to.equal(legacy.schemaUID);
  });

  it("SEC-04 migration (D1): an earlier resolver's attestation stays revocable with its own schema; an unknown schema is never revoked", async function () {
    const { author, reviewer, ctx, deployLegacy } = await setup();
    const legacy = await deployLegacy();
    const row = await api.add({ author: author.address, reviewer: reviewer.address });
    await bridge.tick({ ...ctx, ...legacy });              // attested and reported under the earlier schema
    const uid = api.state.reports[0].attestationUid;
    api.rows.get(row.id).sourceDeleted = true;
    const skipped = await bridge.tick(ctx);                 // the earlier deployment is not configured
    expect(skipped.map((a) => [a.outcome, a.reason])).to.deep.equal([["skipped", "unknown_schema"]]);
    expect((await legacy.resolver.grants(uid)).status).to.equal(1n);
    const acts = await bridge.tick({ ...ctx, legacy: [legacy] });
    expect(acts.map((a) => a.outcome)).to.deep.equal(["revoked"]);
    expect((await legacy.resolver.grants(uid)).status).to.equal(3n); // REVOKED on the earlier resolver
    expect(await bridge.tick({ ...ctx, legacy: [legacy] })).to.deep.equal([]);
  });

  it("SEC-04 migration (Codex review): recovery searches an earlier deployment's history when deployBlock is the new resolver's", async function () {
    const { author, reviewer, eas, ctx, deployLegacy } = await setup();
    const legacy = await deployLegacy();
    const row = await api.add({ author: author.address, reviewer: reviewer.address });
    api.state.failNextResult = true;                        // attested on the earlier resolver, report lost
    await bridge.tick({ ...ctx, ...legacy });
    const legacyUid = (await eas.queryFilter(eas.filters.Attested(author.address))).at(-1).args.uid;
    await network.provider.send("evm_mine");
    const newDeployBlock = await ethers.provider.getBlockNumber(); // the new resolver's block: after the attestation
    api.rows.get(row.id).leaseExpired = true;
    const acts = await bridge.tick({ ...ctx, deployBlock: newDeployBlock, legacy: [legacy] });
    expect(acts[0]).to.include({ outcome: "attested", recovered: true, uid: legacyUid });
    expect(api.rows.get(row.id).result.attestationUid).to.equal(legacyUid);
    // A legacy entry without its deployBlock is refused, rather than silently searching too little history.
    let err;
    try { await bridge.tick({ ...ctx, legacy: [{ resolver: legacy.resolver, schemaUID: legacy.schemaUID }] }); } catch (e) { err = e; }
    expect(err && err.message).to.equal("legacy deployBlock is required");
  });

  it("the production runner's human-readable ABIs match the compiled contracts", async function () {
    const { ABI } = require("../../bridge/abi.cjs");
    const real = {
      eas: new ethers.Interface(EAS_ART.abi),
      resolver: (await ethers.getContractFactory("XPAttestationResolverV02")).interface,
      core: (await ethers.getContractFactory("PIECoreIgnitionV01")).interface,
      gate: (await ethers.getContractFactory("EffectiveTierGateV01")).interface,
    };
    for (const [k, frags] of Object.entries(ABI)) {
      for (const f of new ethers.Interface(frags).fragments) {
        const key = (x) => (x.type === "event" ? x.topicHash : x.selector);
        const match = real[k].fragments.find((r) => r.type === f.type && key(r) === key(f));
        expect(match, `${k}: ${f.format()}`).to.not.equal(undefined);
        if (f.type === "function") expect(match.outputs.map((o) => o.format())).to.deep.equal(f.outputs.map((o) => o.format()));
      }
    }
  });

  it("refuses to run with a wrong token, without an issuer address, or without deployBlock", async function () {
    const { ctx } = await setup();
    let err;
    try { await bridge.tick({ ...ctx, token: "wrong" }); } catch (e) { err = e; }
    expect(err && err.message).to.match(/lease failed: HTTP 401/);
    for (const bad of [{ issuerAddress: undefined }, { deployBlock: undefined }]) {
      err = null;
      try { await bridge.tick({ ...ctx, ...bad }); } catch (e) { err = e; }
      expect(err, JSON.stringify(Object.keys(bad))).to.be.an("error");
    }
  });
});
