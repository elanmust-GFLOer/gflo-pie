const { expect } = require("chai");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("ethers");

// BRIDGE-001 P1: golden vectors at the OctoPush ⇄ GFLO bridge boundary (docs/schemas/vectors/README.md).
// The committed vectors must equal a fresh deterministic build, the bridge (the real consumer) must
// accept the positive review event and refuse every negative case for the stated reason, and a
// second, independent Ed25519 verifier written here must reach OctoPush's verdict on every envelope
// case. Offline and chain-free: no Hardhat network, RPC, key or secret is used.
const bridge = require("../../bridge/octopush-bridge.cjs");
const gen = require("../vectors/generate-octopush-vectors.cjs");

const read = (name) => fs.readFileSync(path.join(gen.VECTOR_DIR, name), "utf8");
const sha256Hex = (data) => crypto.createHash("sha256").update(data).digest("hex");
const EVENT = JSON.parse(read(gen.EVENT_FILE));
const ENVELOPE = JSON.parse(read(gen.ENVELOPE_FILE));
const EDGES = JSON.parse(read(gen.EDGES_FILE));

// The signing row and the lease event must describe the same review (snake_case vs camelCase wire).
const FIELD_MAP = {
  id: "id", review_id: "reviewId", room_message_id: "roomMessageId", content_fingerprint: "contentFingerprint",
  version: "version", reviewer_id: "reviewerId", author_wallet: "authorWallet", reviewer_wallet: "reviewerWallet",
  reviewed_at: "reviewedAt",
};

// What the bridge decides for one lease event, in the vector's vocabulary.
function bridgeOutcome(leaseEvent, issuer) {
  try {
    bridge.reviewMessage(ethers, leaseEvent);
  } catch (err) {
    return { outcome: "reject_format", error: err.message };
  }
  return { outcome: bridge.issuerSignatureValid(ethers, leaseEvent, issuer) ? "accept" : "reject_signature" };
}

// An independent reading of the octopush:proof:v1 rules (the vector's `rules`), in OctoPush's check
// order. It shares no code with OctoPush or with the generator: not its canonicalizer, not its keys.

// RFC 8785 for this flat profile, serialized independently of the generator's string builder: copy the
// values into a new object in UTF-16 code-unit key order and let JSON.stringify write it. Only strings
// and safe integers are allowed, and no envelope key is an array index, so insertion order is output order.
function independentCanonical(obj) {
  const sorted = {};
  for (const k of Object.keys(obj).sort()) {
    if (/^(0|[1-9]\d*)$/.test(k)) throw new Error("canon: index-like key " + k);
    const v = obj[k];
    if (!(typeof v === "string" || (typeof v === "number" && Number.isSafeInteger(v)))) throw new Error("canon: unsupported value at " + k);
    sorted[k] = v;
  }
  return JSON.stringify(sorted);
}

const ENVELOPE_KEYS = ["v", "typ", "domain", "alg", "kid", "keyVersion", "issuer", "aud", "eventType", "reviewId",
  "roomId", "roomMessageId", "authorId", "reviewerId", "version", "contentSha256", "reviewedAt", "issuedAt"];
// Field rules as fixed by octopush-proof-envelope-v1-edges: the UUID regex literal and a timestamp that
// is a real UTC calendar time (it round-trips through toISOString).
const UUID = new RegExp(EDGES.rules.uuid);
const ISO = new RegExp(EDGES.rules.timestamp);
const isTime = (s) => {
  if (typeof s !== "string" || !ISO.test(s)) return false;
  const ms = Date.parse(s);
  return Number.isFinite(ms) && new Date(ms).toISOString() === (s.length === 20 ? s.slice(0, 19) + ".000Z" : s);
};
const SKEW_MS = ENVELOPE.rules.clockSkewSeconds * 1000;
const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

function schemaOk(e) {
  if (!e || typeof e !== "object" || Array.isArray(e)) return false;
  const keys = Object.keys(e);
  if (keys.length !== ENVELOPE_KEYS.length || !ENVELOPE_KEYS.every((k) => keys.includes(k))) return false;
  return e.v === 1 && e.typ === "octopush.proof.envelope" && e.domain === "octopush:proof:v1" && e.alg === "Ed25519" &&
    typeof e.kid === "string" && /^[a-z0-9:_-]{3,100}$/.test(e.kid) &&
    Number.isInteger(e.keyVersion) && e.keyVersion >= 1 && e.keyVersion <= 1_000_000 &&
    e.issuer === "octopush:review-issuer" && e.aud === "octopass" && e.eventType === "room.review.accepted" &&
    ["reviewId", "roomId", "roomMessageId", "authorId", "reviewerId"].every((k) => typeof e[k] === "string" && UUID.test(e[k])) &&
    typeof e.version === "string" && e.version.length >= 1 && e.version.length <= 120 &&
    typeof e.contentSha256 === "string" && /^[0-9a-f]{64}$/.test(e.contentSha256) &&
    isTime(e.reviewedAt) && isTime(e.issuedAt);
}

function referenceVerify({ envelope, signature, pinnedKeys, revokedKids, expectedAuthorId, verifyAt }) {
  if (envelope && typeof envelope === "object" && Object.hasOwn(envelope, "alg") && envelope.alg !== "Ed25519") return "unknown_algorithm";
  if (!schemaOk(envelope)) return "schema";
  if (expectedAuthorId !== undefined && envelope.authorId !== expectedAuthorId) return "author_mismatch";
  if (revokedKids.includes(envelope.kid)) return "key_revoked";
  const key = pinnedKeys.find((k) => k.kid === envelope.kid && k.keyVersion === envelope.keyVersion);
  if (!key) return "unknown_key";
  if (key.issuer !== envelope.issuer || key.alg !== "Ed25519") return "wrong_issuer";
  const iat = Date.parse(envelope.issuedAt);
  if (!(iat >= Date.parse(key.notBefore) && iat <= Date.parse(key.notAfter))) return "key_not_valid_at_issue";
  if (iat > Date.parse(verifyAt) + SKEW_MS) return "issued_in_future";
  if (Date.parse(envelope.reviewedAt) > iat + SKEW_MS) return "reviewed_after_issue";
  const sig = Buffer.from(signature, "base64url"), pub = Buffer.from(key.publicKeyB64url, "base64url");
  if (sig.length !== 64 || pub.length !== 32) return "bad_key_or_sig_length";
  const publicKey = crypto.createPublicKey({ key: Buffer.concat([SPKI_ED25519_PREFIX, pub]), format: "der", type: "spki" });
  const pre = Buffer.from(envelope.domain + "\n" + independentCanonical(envelope), "utf8");
  return crypto.verify(null, pre, publicKey, sig) ? "accept" : "bad_signature";
}

describe("BRIDGE-001 P1 — golden vectors at the OctoPush ⇄ GFLO bridge boundary", function () {
  it("V00 the committed vectors equal a fresh deterministic build, and SHA256SUMS lists their digests", function () {
    const fresh = gen.buildVectors();
    for (const [name, text] of Object.entries(fresh)) expect(read(name), name).to.equal(text);
    const sums = read(gen.SUMS_FILE).trim().split("\n").map((l) => l.split("  "));
    expect(sums.map(([, f]) => f)).to.deep.equal([gen.EVENT_FILE, gen.ENVELOPE_FILE, gen.EDGES_FILE]);
    for (const [digest, file] of sums) expect(sha256Hex(Buffer.from(read(file), "utf8")), file).to.equal(digest);
  });

  describe("octopush-review-event-v1 (EIP-712; consumer: bridge/octopush-bridge.cjs)", function () {
    it("V01 the bridge's issuer domain and review-event types equal the vector's", function () {
      expect(bridge.ISSUER_DOMAIN).to.deep.equal(EVENT.domain);
      expect(bridge.REVIEW_EVENT_TYPES).to.deep.equal(EVENT.types);
      expect(Object.keys(EVENT.types)).to.deep.equal([EVENT.primaryType]);
    });

    it("V02 the domain separator, struct hash and digest match an independent ethers encoding", function () {
      expect(ethers.TypedDataEncoder.hashDomain(EVENT.domain)).to.equal(EVENT.hashes.domainSeparator);
      expect(ethers.TypedDataEncoder.from(EVENT.types).hash(EVENT.message)).to.equal(EVENT.hashes.structHash);
      expect(ethers.TypedDataEncoder.hash(EVENT.domain, EVENT.types, EVENT.message)).to.equal(EVENT.hashes.digest);
    });

    it("V03 the signing row and the lease event carry the same review, and the bridge rebuilds the message", function () {
      for (const [snake, camel] of Object.entries(FIELD_MAP)) {
        expect(EVENT.leaseEvent[camel], snake).to.equal(EVENT.signingRow[snake]);
      }
      expect(EVENT.leaseEvent.issuerSignature).to.equal(EVENT.signature);
      const m = bridge.reviewMessage(ethers, EVENT.leaseEvent);
      expect({ ...m, reviewedAt: m.reviewedAt.toString() }).to.deep.equal(EVENT.message);
    });

    it("V04 the bridge accepts the positive vector, and the signature is canonical (65 bytes, low-s)", function () {
      expect(bridgeOutcome(EVENT.leaseEvent, EVENT.keys.issuer.address)).to.deep.equal({ outcome: EVENT.expected });
      const sig = ethers.Signature.from(EVENT.signature);
      expect(ethers.dataLength(EVENT.signature)).to.equal(65);
      expect(ethers.recoverAddress(EVENT.hashes.digest, sig)).to.equal(EVENT.keys.issuer.address);
      expect(BigInt(sig.s) <= ethers.N / 2n).to.equal(true);
    });

    it("V05 every negative case changes exactly the fields or keys its name says, and nothing else", function () {
      const differs = (a, b) => Object.keys(a).filter((k) => a[k] !== b[k]);
      const expected = {
        N01: [], N02: ["issuerSignature"], N03: ["version"], N04: ["reviewedAt"], N05: ["contentFingerprint"],
        N06: ["authorWallet", "reviewerWallet"], N07: ["roomMessageId"], N08: ["issuerSignature"],
        N09: ["contentFingerprint"], N10: ["reviewId"],
      };
      expect(EVENT.negative.map((n) => n.id)).to.deep.equal(Object.keys(expected));
      for (const n of EVENT.negative) {
        expect(differs(n.leaseEvent, EVENT.leaseEvent), n.id).to.deep.equal(expected[n.id]);
        expect(n.issuer !== EVENT.keys.issuer.address, n.id + " issuer").to.equal(n.id === "N01");
        for (const [snake, camel] of Object.entries(FIELD_MAP)) expect(n.leaseEvent[camel], `${n.id} ${snake}`).to.equal(n.signingRow[snake]);
      }
    });

    for (const n of EVENT.negative) {
      it(`${n.id} ${n.name} → ${n.expected}`, function () {
        const got = bridgeOutcome(n.leaseEvent, n.issuer);
        expect(got.outcome).to.equal(n.expected);
        if (n.expected === "reject_format") expect(got.error).to.match(/^INVALID_/);
      });
    }
  });

  describe("octopush-proof-envelope-v1 (Ed25519; consumers: OctoPush verifyEnvelope, gflo-ea)", function () {
    it("E00 canonical bytes and envelopeSha256 follow the stated rules, by two independent serializers", function () {
      expect(independentCanonical(ENVELOPE.envelope)).to.equal(ENVELOPE.canonical);
      expect(gen.canonicalize(ENVELOPE.envelope)).to.equal(ENVELOPE.canonical);
      const keys = Object.keys(JSON.parse(ENVELOPE.canonical));
      expect(keys).to.deep.equal([...keys].sort());
      expect(sha256Hex(Buffer.from("octopush:proof:v1\n" + ENVELOPE.canonical, "utf8"))).to.equal(ENVELOPE.envelopeSha256);
      const kid = "octopush:receipt:" + sha256Hex(Buffer.from(ENVELOPE.key.pinned.publicKeyB64url, "utf8")).slice(0, 16);
      expect(ENVELOPE.key.pinned.kid).to.equal(kid);
    });

    it("E00b an independent verifier accepts the positive envelope", function () {
      const verdict = referenceVerify({ envelope: ENVELOPE.envelope, signature: ENVELOPE.signature,
        pinnedKeys: [ENVELOPE.key.pinned], revokedKids: [], verifyAt: ENVELOPE.verifyAt });
      expect(verdict).to.equal(ENVELOPE.expected);
    });

    it("E00c the envelope and the review event describe the same review", function () {
      const e = ENVELOPE.envelope, r = EVENT.signingRow;
      expect([e.reviewId, e.roomMessageId, e.reviewerId, e.version, e.contentSha256])
        .to.deep.equal([r.review_id, r.room_message_id, r.reviewer_id, r.version, r.content_fingerprint]);
      expect(Date.parse(e.reviewedAt) / 1000).to.equal(r.reviewed_at);
    });

    it("E00d the edges file pins the same key and its rules as literals", function () {
      expect(EDGES.key.pinned).to.deep.equal(ENVELOPE.key.pinned);
      expect([EDGES.rules.uuid, EDGES.rules.timestamp]).to.deep.equal([gen.UUID_RULE, gen.TIME_RULE]);
      expect(EDGES.cases.map((c) => c.rule).sort()).to.include.members(["uuid", "timestamp"]);
    });

    for (const c of EDGES.cases) {
      it(`${c.id} ${c.name} -> ${c.expectedReason} (edges)`, function () {
        expect(referenceVerify(c)).to.equal(c.expectedReason);
      });
    }

    for (const n of ENVELOPE.negative) {
      it(`${n.id} ${n.name} → ${n.expectedReason}`, function () {
        expect(referenceVerify(n)).to.equal(n.expectedReason);
      });
    }
  });
});
