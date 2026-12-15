"use strict";
// Golden vectors for the OctoPush ⇄ GFLO bridge boundary (docs/schemas/vectors/README.md).
//
//   node vectors/generate-octopush-vectors.cjs --check   (from tests-v02; exit 1 on any byte difference)
//   node vectors/generate-octopush-vectors.cjs --write   (only for a deliberate, reviewed change)
//
// Deterministic: ECDSA signatures follow RFC 6979 and Ed25519 signatures follow RFC 8032, and every
// key comes from a public label. TEST ONLY: anyone can derive these keys. Never fund, pin or trust
// them outside tests. A vector proves that two implementations encode and verify the same bytes; it
// does not prove that a review was honest, that anyone has authority, or that XP is due.
//
// The domain, types and field rules below are the v1 specification written down on their own; they
// are deliberately NOT imported from bridge/octopush-bridge.cjs, so that a change on either side makes
// test/GoldenVectors.octopush.cjs fail instead of silently regenerating the vector.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("ethers");

const VECTOR_DIR = path.join(__dirname, "..", "..", "docs", "schemas", "vectors");
const EVENT_FILE = "octopush-review-event-v1.json";
const ENVELOPE_FILE = "octopush-proof-envelope-v1.json";
const EDGES_FILE = "octopush-proof-envelope-v1-edges.json";
const SUMS_FILE = "SHA256SUMS";

const LABELS = {
  issuer: "gflo-pie golden vector v1: octopush review-event issuer (TEST ONLY)",
  other: "gflo-pie golden vector v1: unrelated signer (TEST ONLY)",
  author: "gflo-pie golden vector v1: review author wallet (TEST ONLY)",
  reviewer: "gflo-pie golden vector v1: reviewer wallet (TEST ONLY)",
  receipt: "gflo-pie golden vector v1: octopush proof-receipt secret (TEST ONLY)",
};
const ecdsaKey = (label) => new ethers.Wallet(ethers.keccak256(ethers.toUtf8Bytes(label)));

// One synthetic review, used by both vectors.
const REVIEW = {
  outboxId: "e5f6a7b8-c9d0-4e1f-a2b3-4c5d6e7f8a9b",
  reviewId: "6f0c1b52-3a7e-4d29-9b64-1c2d3e4f5a6b",
  roomId: "c1d2e3f4-a5b6-4c7d-9e8f-0a1b2c3d4e5f",
  roomMessageId: "a3b4c5d6-e7f8-4a1b-8c2d-3e4f5a6b7c8d",
  authorId: "b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e",
  reviewerId: "d4e5f6a7-b8c9-4d0e-8f1a-2b3c4d5e6f7a",
  leaseToken: "f6a7b8c9-d0e1-4f2a-b3c4-5d6e7f8a9b0c",
  // Non-ASCII and quotes on purpose: EIP-712 hashes the UTF-8 bytes of a string.
  version: "v1 · ősz \"golden\"",
  content: "GFLO golden vector v1: synthetic Room message content (TEST ONLY)",
  reviewedAt: "2026-12-15T09:00:00.000Z",
  issuedAt: "2026-12-15T09:00:05.000Z",
  leaseUntil: "2026-12-15T09:05:00.000Z",
  verifyAt: "2026-12-15T10:00:00.000Z",
};
const sha256Hex = (data) => crypto.createHash("sha256").update(data).digest("hex");
const epochSeconds = (iso) => Date.parse(iso) / 1000;

// ── octopush-review-event-v1 (EIP-712) ───────────────────────────
const DOMAIN = { name: "OctoPush GFLO Issuer", version: "1", chainId: 84532 };
const TYPES = {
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
const PRIMARY = "OctoPushReviewEvent";
const N = BigInt("0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141"); // secp256k1 order

// The wire shapes, field for field: gflo_unsigned_review_outbox (signing side, snake_case) and
// gflo_lease_outbox (bridge side, camelCase), octopush-huaios database/migrations/20261120090000.
function shapes(f) {
  const signingRow = {
    id: f.outboxId, review_id: f.reviewId, room_message_id: f.roomMessageId,
    content_fingerprint: f.contentFingerprint, version: f.version, reviewer_id: f.reviewerId,
    author_wallet: f.authorWallet, reviewer_wallet: f.reviewerWallet, reviewed_at: f.reviewedAtSeconds,
  };
  const leaseEvent = {
    id: f.outboxId, reviewId: f.reviewId, roomMessageId: f.roomMessageId,
    contentFingerprint: f.contentFingerprint, version: f.version, reviewerId: f.reviewerId,
    authorWallet: f.authorWallet, reviewerWallet: f.reviewerWallet, reviewedAt: f.reviewedAtSeconds,
    issuerSignature: f.signature, attempts: 1, leaseUntil: REVIEW.leaseUntil, leaseToken: REVIEW.leaseToken,
  };
  return { signingRow, leaseEvent };
}

// The v1 message rule: a UUID enters as keccak256 of its lowercase text, the fingerprint as 32 bytes.
function message(f) {
  return {
    reviewId: ethers.keccak256(ethers.toUtf8Bytes(f.reviewId)),
    roomMessageId: ethers.keccak256(ethers.toUtf8Bytes(f.roomMessageId)),
    contentFingerprint: "0x" + f.contentFingerprint,
    version: f.version,
    author: ethers.getAddress(f.authorWallet),
    reviewer: ethers.getAddress(f.reviewerWallet),
    reviewedAt: String(f.reviewedAtSeconds),
  };
}

const sign = (wallet, f) => wallet.signingKey.sign(ethers.TypedDataEncoder.hash(DOMAIN, TYPES, message(f))).serialized;

function highS(signature) {
  const s = ethers.Signature.from(signature);
  const flipped = ethers.toBeHex(N - BigInt(s.s), 32);
  return ethers.hexlify(ethers.concat([s.r, flipped, ethers.toBeHex(s.v === 27 ? 28 : 27, 1)]));
}

function reviewEventVector() {
  const issuer = ecdsaKey(LABELS.issuer), other = ecdsaKey(LABELS.other);
  const base = {
    outboxId: REVIEW.outboxId, reviewId: REVIEW.reviewId, roomMessageId: REVIEW.roomMessageId,
    contentFingerprint: sha256Hex(Buffer.from(REVIEW.content, "utf8")), version: REVIEW.version,
    reviewerId: REVIEW.reviewerId,
    authorWallet: ecdsaKey(LABELS.author).address.toLowerCase(),
    reviewerWallet: ecdsaKey(LABELS.reviewer).address.toLowerCase(),
    reviewedAtSeconds: epochSeconds(REVIEW.reviewedAt),
  };
  base.signature = sign(issuer, base);
  const msg = message(base);

  // A negative case changes exactly one thing. A data change keeps the issuer's signature over the
  // ORIGINAL data, so the signature no longer matches; a format change breaks a v1 input rule.
  const kase = (id, name, change, expected, note) => {
    const f = { ...base, ...(change.fields || {}) };
    if (change.signature) f.signature = change.signature;
    const { signingRow, leaseEvent } = shapes(f);
    const out = { id, name, expected, issuer: change.issuer || issuer.address, signingRow, leaseEvent };
    if (note) out.note = note;
    return out;
  };
  const flipLast = (hex) => hex.slice(0, -1) + (hex.endsWith("0") ? "1" : "0");
  const negative = [
    kase("N01", "verified against another issuer address", { issuer: other.address }, "reject_signature"),
    kase("N02", "signed by another key", { signature: sign(other, base) }, "reject_signature"),
    kase("N03", "version changed after signing", { fields: { version: base.version + " " } }, "reject_signature"),
    kase("N04", "reviewedAt changed after signing", { fields: { reviewedAtSeconds: base.reviewedAtSeconds + 1 } }, "reject_signature"),
    kase("N05", "contentFingerprint changed after signing", { fields: { contentFingerprint: flipLast(base.contentFingerprint) } }, "reject_signature"),
    kase("N06", "author and reviewer swapped after signing",
      { fields: { authorWallet: base.reviewerWallet, reviewerWallet: base.authorWallet } }, "reject_signature"),
    kase("N07", "roomMessageId changed after signing", { fields: { roomMessageId: flipLast(base.roomMessageId) } }, "reject_signature"),
    kase("N08", "malleated signature: s replaced by n - s, v flipped (EIP-2 high-s)", { signature: highS(base.signature) },
      "reject_signature", "The same signer and message recover from it. EIP-2: accept only low-s. ethers v6 rejects it; viem verifyTypedData accepts it unless the consumer checks s."),
    kase("N09", "contentFingerprint in uppercase hex", { fields: { contentFingerprint: base.contentFingerprint.toUpperCase() } },
      "reject_format", "v1 rule: lowercase hex, 64 characters (the outbox CHECK constraint)."),
    kase("N10", "reviewId in uppercase", { fields: { reviewId: base.reviewId.toUpperCase() } },
      "reject_format", "v1 rule: lowercase UUID text, so that every side hashes the same bytes."),
  ];

  const { signingRow, leaseEvent } = shapes(base);
  return {
    vector: "octopush-review-event-v1",
    status: "TEST ONLY. Synthetic keys and data. Proves encoding and signature compatibility only: not review truth, authority, eligibility or XP.",
    boundary: {
      producer: "octopush-huaios src/lib/gflo-issuer.ts (viem), signing gflo_unsigned_review_outbox rows",
      wire: "octopush-huaios gflo_lease_outbox jsonb, served by POST /api/public/gflo/outbox/lease",
      consumer: "gflo-pie bridge/octopush-bridge.cjs (ethers 6), reviewMessage and issuerSignatureValid",
    },
    expectedOutcomes: {
      accept: "the signature recovers exactly the expected issuer address",
      reject_signature: "the input is well-formed, but the signature does not verify for the expected issuer",
      reject_format: "the input breaks a v1 input rule and is refused before any signature check",
    },
    keys: {
      derivation: "secp256k1 private key = keccak256(UTF-8(label)); TEST ONLY",
      issuer: { label: LABELS.issuer, address: issuer.address },
      other: { label: LABELS.other, address: other.address },
    },
    domain: DOMAIN,
    primaryType: PRIMARY,
    types: TYPES,
    signingRow,
    leaseEvent,
    message: msg,
    hashes: {
      domainSeparator: ethers.TypedDataEncoder.hashDomain(DOMAIN),
      structHash: ethers.TypedDataEncoder.from(TYPES).hash(msg),
      digest: ethers.TypedDataEncoder.hash(DOMAIN, TYPES, msg),
    },
    signature: base.signature,
    expected: "accept",
    negative,
  };
}

// ── octopush-proof-envelope-v1 (Ed25519) ─────────────────────────
const PROOF_DOMAIN = "octopush:proof:v1";
const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const KEY_NOT_BEFORE = "2026-12-01T00:00:00.000Z";
const KEY_NOT_AFTER = "2028-12-31T23:59:59.000Z";

// RFC 8785 for a flat object of strings and safe integers (octopush-huaios src/lib/proof-envelope.ts).
function canonicalize(obj) {
  return "{" + Object.keys(obj).sort().map((k) => {
    const v = obj[k];
    if (typeof v === "string") return JSON.stringify(k) + ":" + JSON.stringify(v);
    if (typeof v === "number" && Number.isSafeInteger(v)) return JSON.stringify(k) + ":" + String(v);
    throw new Error("canon: unsupported value at " + k);
  }).join(",") + "}";
}
const preimage = (env, domain = PROOF_DOMAIN) => Buffer.from(domain + "\n" + canonicalize(env), "utf8");

// The derivation of octopush-huaios src/lib/proof-issuer.server.ts signerFromSecret.
function receiptKey(secret) {
  const seed = crypto.createHash("sha256").update(secret, "utf8").digest();
  const privateKey = crypto.createPrivateKey({ key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]), format: "der", type: "pkcs8" });
  const publicKeyB64url = crypto.createPublicKey(privateKey).export({ format: "jwk" }).x;
  const kid = "octopush:receipt:" + sha256Hex(Buffer.from(publicKeyB64url, "utf8")).slice(0, 16);
  return { privateKey, publicKeyB64url, kid };
}

function proofEnvelopeVector() {
  const key = receiptKey(LABELS.receipt);
  const pinned = {
    kid: key.kid, keyVersion: 1, issuer: "octopush:review-issuer", alg: "Ed25519",
    publicKeyB64url: key.publicKeyB64url, notBefore: KEY_NOT_BEFORE, notAfter: KEY_NOT_AFTER,
  };
  const envelope = {
    v: 1, typ: "octopush.proof.envelope", domain: PROOF_DOMAIN, alg: "Ed25519", kid: key.kid, keyVersion: 1,
    issuer: "octopush:review-issuer", aud: "octopass", eventType: "room.review.accepted",
    reviewId: REVIEW.reviewId, roomId: REVIEW.roomId, roomMessageId: REVIEW.roomMessageId,
    authorId: REVIEW.authorId, reviewerId: REVIEW.reviewerId, version: REVIEW.version,
    contentSha256: sha256Hex(Buffer.from(REVIEW.content, "utf8")),
    reviewedAt: REVIEW.reviewedAt, issuedAt: REVIEW.issuedAt,
  };
  const signWith = (env, domain) => crypto.sign(null, preimage(env, domain), key.privateKey).toString("base64url");
  const signature = signWith(envelope);

  // Each case changes one thing; "re-signed" means the issuer signed the changed envelope, so only the
  // named rule can refuse it. Reasons are the codes of verifyEnvelope in proof-envelope.ts.
  const kase = (id, name, change, expectedReason) => {
    const env = change.envelope || envelope;
    const out = {
      id, name, expectedReason,
      envelope: env,
      signature: change.signature || (change.resign ? signWith(env) : signature),
      pinnedKeys: [pinned],
      revokedKids: change.revokedKids || [],
      verifyAt: change.verifyAt || REVIEW.verifyAt,
    };
    if (change.expectedAuthorId) out.expectedAuthorId = change.expectedAuthorId;
    return out;
  };
  const shortSig = Buffer.from(signature, "base64url").subarray(0, 63).toString("base64url");
  const negative = [
    kase("E01", "version changed after signing", { envelope: { ...envelope, version: envelope.version + " " } }, "bad_signature"),
    kase("E02", "signed under another domain prefix", { signature: signWith(envelope, "octopush:proof:v0") }, "bad_signature"),
    kase("E03", "extra field (re-signed)", { envelope: { ...envelope, xp: 25 }, resign: true }, "schema"),
    kase("E04", "audience is not octopass (re-signed)", { envelope: { ...envelope, aud: "pie" }, resign: true }, "schema"),
    kase("E05", "algorithm is not Ed25519", { envelope: { ...envelope, alg: "EdDSA" } }, "unknown_algorithm"),
    kase("E06", "caller expects another author", { expectedAuthorId: REVIEW.reviewerId }, "author_mismatch"),
    kase("E07", "key id on the revoked list", { revokedKids: [key.kid] }, "key_revoked"),
    kase("E08", "key id not pinned (re-signed)", { envelope: { ...envelope, kid: "octopush:receipt:0000000000000000" }, resign: true }, "unknown_key"),
    kase("E09", "issued before the key's notBefore (re-signed)",
      { envelope: { ...envelope, reviewedAt: "2026-11-30T23:00:00.000Z", issuedAt: "2026-11-30T23:00:05.000Z" }, resign: true },
      "key_not_valid_at_issue"),
    kase("E10", "issued more than 120 s after the verifier's clock", { verifyAt: "2026-12-15T08:00:00.000Z" }, "issued_in_future"),
    kase("E11", "reviewed more than 120 s after issue (re-signed)",
      { envelope: { ...envelope, reviewedAt: "2026-12-15T09:02:06.000Z" }, resign: true }, "reviewed_after_issue"),
    kase("E12", "signature truncated to 63 bytes", { signature: shortSig }, "bad_key_or_sig_length"),
  ];

  return {
    vector: "octopush-proof-envelope-v1",
    status: "TEST ONLY. Synthetic key and data. A valid signature proves only that the pinned key signed this record, not that the review was honest or that anyone earned XP.",
    boundary: {
      producer: "octopush-huaios src/lib/proof-issuer.server.ts (WebCrypto Ed25519)",
      consumers: "octopush-huaios src/lib/proof-envelope.ts verifyEnvelope; gflo-ea receipt reader (planned, read-only)",
    },
    rules: {
      canonicalization: "keys sorted; values only strings (JSON.stringify) and safe integers; no whitespace",
      preimage: "UTF-8(domain + \"\\n\" + canonical(envelope)), domain = \"octopush:proof:v1\"",
      signature: "Ed25519 detached, base64url without padding",
      clockSkewSeconds: 120,
      checkOrder: "unknown_algorithm, schema, author_mismatch, key_revoked, unknown_key, wrong_issuer, key_not_valid_at_issue, issued_in_future, reviewed_after_issue, bad_key_or_sig_length, bad_signature",
    },
    key: {
      derivation: "Ed25519 seed = SHA-256(UTF-8(secretLabel)); kid = \"octopush:receipt:\" + first 16 hex of SHA-256(UTF-8(publicKeyB64url)); TEST ONLY",
      secretLabel: LABELS.receipt,
      pinned,
    },
    verifyAt: REVIEW.verifyAt,
    envelope,
    canonical: canonicalize(envelope),
    envelopeSha256: sha256Hex(preimage(envelope)),
    signature,
    expected: "accept",
    negative,
  };
}

// ── octopush-proof-envelope-v1-edges (field rules at their boundaries) ──
// The v1 rules say "UUID" and "ISO timestamp" without fixing the edges, and a differential run found
// the two implementations disagreeing there (OctoPush accepted 2026-02-30 and UUID-like values that
// gflo-ea rejected, and the reverse). This file fixes the v1 field rules without changing the v1 wire
// format or the v1 file's bytes. Every case is re-signed by the vector key, so only the rule decides.
const UUID_RULE = "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$";
const TIME_RULE = "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{3})?Z$";

function proofEnvelopeEdgesVector() {
  const v1 = proofEnvelopeVector();
  const key = receiptKey(LABELS.receipt);
  const pinned = v1.key.pinned;
  const signWith = (env) => crypto.sign(null, preimage(env), key.privateKey).toString("base64url");
  const kase = (id, name, rule, patch, expectedReason, verifyAt = v1.verifyAt) => {
    const envelope = { ...v1.envelope, ...patch };
    return { id, name, rule, expectedReason, envelope, signature: signWith(envelope), pinnedKeys: [pinned], revokedKids: [], verifyAt };
  };
  const ROOM = v1.envelope.roomId; // c1d2e3f4-a5b6-4c7d-9e8f-0a1b2c3d4e5f
  const cases = [
    kase("X01", "UUID version nibble 0", "uuid", { roomId: ROOM.replace("-4c7d-", "-0c7d-") }, "schema"),
    kase("X02", "UUID variant nibble 0", "uuid", { roomId: ROOM.replace("-9e8f-", "-0e8f-") }, "schema"),
    kase("X03", "UUID version nibble 9", "uuid", { roomId: ROOM.replace("-4c7d-", "-9c7d-") }, "schema"),
    kase("X04", "nil UUID", "uuid", { roomId: "00000000-0000-0000-0000-000000000000" }, "accept"),
    kase("X05", "max UUID, lowercase", "uuid", { roomId: "ffffffff-ffff-ffff-ffff-ffffffffffff" }, "accept"),
    kase("X06", "max UUID, uppercase (not in the rule's literal)", "uuid", { roomId: "FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF" }, "schema"),
    kase("X07", "version-4 UUID in uppercase", "uuid", { reviewId: v1.envelope.reviewId.toUpperCase() }, "accept"),
    kase("X08", "reviewedAt on February 30", "timestamp", { reviewedAt: "2026-02-30T09:00:00.000Z" }, "schema"),
    kase("X09", "reviewedAt at 24:00", "timestamp", { reviewedAt: "2026-12-15T24:00:00.000Z" }, "schema"),
    kase("X10", "reviewedAt at a leap second 23:59:60", "timestamp", { reviewedAt: "2026-12-14T23:59:60.000Z" }, "schema"),
    kase("X11", "reviewedAt in month 13", "timestamp", { reviewedAt: "2026-13-01T00:00:00.000Z" }, "schema"),
    kase("X12", "reviewedAt on February 29 of a common year", "timestamp", { reviewedAt: "2027-02-29T00:00:00.000Z" }, "schema"),
    kase("X13", "issued on February 29 of a leap year", "timestamp",
      { reviewedAt: "2028-02-29T09:59:00.000Z", issuedAt: "2028-02-29T10:00:00.000Z" }, "accept", "2028-02-29T10:00:00.000Z"),
    kase("X14", "issuedAt without milliseconds", "timestamp", { issuedAt: "2026-12-15T09:00:05Z" }, "accept"),
    kase("X15", "issuedAt on February 30", "timestamp", { issuedAt: "2026-02-30T09:00:05.000Z" }, "schema"),
  ];
  return {
    vector: "octopush-proof-envelope-v1-edges",
    status: "TEST ONLY. Same synthetic key as octopush-proof-envelope-v1. Fixes the v1 field rules at their boundaries; the v1 wire format and the v1 file are unchanged.",
    rules: {
      uuid: UUID_RULE,
      uuidNote: "The UUID check of octopush-huaios (zod 4 string().uuid(), RFC 9562): version 1-8, variant 8/9/a/b, either letter case; plus the nil and max UUIDs, lowercase only (the regex literal). Applies to reviewId, roomId, roomMessageId, authorId and reviewerId.",
      timestamp: TIME_RULE,
      timestampNote: "Applies to reviewedAt and issuedAt. The value must also be a real UTC calendar time: new Date(Date.parse(s)).toISOString() equals s, with .000 inserted when s has no milliseconds. So no February 30, no 24:00, no leap second 23:59:60, no month 13; a February 29 only in a leap year.",
      outcome: "A value outside a rule is \"schema\", whatever the signature. \"accept\" cases must pass every v1 check.",
    },
    key: { derivation: v1.key.derivation, secretLabel: v1.key.secretLabel, pinned },
    cases,
  };
}

function buildVectors() {
  const files = {
    [EVENT_FILE]: JSON.stringify(reviewEventVector(), null, 2) + "\n",
    [ENVELOPE_FILE]: JSON.stringify(proofEnvelopeVector(), null, 2) + "\n",
    [EDGES_FILE]: JSON.stringify(proofEnvelopeEdgesVector(), null, 2) + "\n",
  };
  files[SUMS_FILE] = [EVENT_FILE, ENVELOPE_FILE, EDGES_FILE].map((f) => `${sha256Hex(Buffer.from(files[f], "utf8"))}  ${f}\n`).join("");
  return files;
}

module.exports = { buildVectors, canonicalize, VECTOR_DIR, EVENT_FILE, ENVELOPE_FILE, EDGES_FILE, SUMS_FILE, UUID_RULE, TIME_RULE };

if (require.main === module) {
  const mode = process.argv[2];
  if (mode !== "--check" && mode !== "--write") {
    console.error("usage: node vectors/generate-octopush-vectors.cjs --check | --write");
    process.exit(2);
  }
  const files = buildVectors();
  let differ = 0;
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(VECTOR_DIR, name);
    if (mode === "--write") { fs.mkdirSync(VECTOR_DIR, { recursive: true }); fs.writeFileSync(file, text); console.log("wrote " + name); continue; }
    const same = fs.existsSync(file) && fs.readFileSync(file, "utf8") === text;
    console.log((same ? "same    " : "DIFFERS ") + name);
    if (!same) differ++;
  }
  if (differ) process.exit(1);
}
