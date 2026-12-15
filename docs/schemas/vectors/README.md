# Golden vectors — OctoPush ⇄ GFLO bridge boundary (BRIDGE-001 P1)

Status: **TEST ONLY**. Synthetic keys and data, nothing deployed, no authority.

These vectors pin the bytes that cross the boundary between OctoPush (octopush-huaios) and GFLO
(this repository, the canonical source since DECISION-002). Each implementation proves that it encodes
and verifies the same bytes, without a shared runtime, database or release.

| File | Boundary | Producer | Consumers |
|---|---|---|---|
| `octopush-review-event-v1.json` | EIP-712 `OctoPushReviewEvent`: outbox signing row → lease event → bridge | octopush-huaios `src/lib/gflo-issuer.ts` (viem) | `bridge/octopush-bridge.cjs` (ethers 6) |
| `octopush-proof-envelope-v1.json` | Ed25519 receipt `octopush:proof:v1` | octopush-huaios `src/lib/proof-issuer.server.ts` | octopush-huaios `src/lib/proof-envelope.ts` `verifyEnvelope`; gflo-ea `src/evidence/octopush-receipt.cjs` `verifyReceipt` |
| `octopush-proof-envelope-v1-edges.json` | the v1 receipt's UUID and timestamp rules at their boundaries | same | same |
| `SHA256SUMS` | digests of the vectors | | every consumer that copies a vector |

## What a vector proves, and what it does not

A vector proves that two implementations of the same rules agree on:

- encoding: EIP-712 domain separator, struct hash and digest, or canonical JSON and its preimage;
- signatures: ECDSA per RFC 6979 and Ed25519 per RFC 8032, both deterministic, so a producer can check
  that it signs byte-identically;
- the verdict on every negative case.

It does **not** prove:

- that a review was honest;
- that a reviewer was independent;
- that anyone has authority;
- that XP is due;
- anything about a deployed system.

A signature is not truth.

## Keys

Every key is derived from a public label stated in the vector. They are TEST ONLY: anyone can derive
them. Never fund, pin or trust them outside tests.

| Vector | Key | Derivation |
|---|---|---|
| review event | secp256k1 | `keccak256(UTF-8(label))` |
| proof envelope | Ed25519 seed | `SHA-256(UTF-8(secretLabel))`, as `signerFromSecret` derives it |

## Rules

1. **Never edit a vector by hand.**
   - The generator `tests-v02/vectors/generate-octopush-vectors.cjs` is the only writer.
   - `tests-v02/test/GoldenVectors.octopush.cjs` (V00) fails if the committed bytes differ from a
     fresh build.
2. **A change of the wire format is a new version.**
   - Add `*-v2.json`, and keep v1 while any consumer still reads it.
   - The bridge's domain and types are compared with the vector (V01), so a drift on either side
     fails CI instead of regenerating the vector silently.
3. **Consumers copy, never fetch.**
   - Copy the file byte for byte from a gflo-pie `main` commit, record that commit and the sha256
     from `SHA256SUMS`, and check the digest in the consumer's own test.
   - This is the pattern of gflo-ea `vendor/` (I11): one-way, gflo-pie never depends on a consumer.
4. **Expected outcomes are written before consumers run them.**
   - If a consumer disagrees, report the divergence. Never adjust the vector to fit.

## Outcome vocabulary

**Review event:**

| Outcome | Meaning |
|---|---|
| `accept` | the signature recovers exactly the expected issuer address |
| `reject_signature` | the input is well-formed, but the signature does not verify for the expected issuer |
| `reject_format` | the input breaks a v1 input rule (lowercase UUID text, lowercase 64-hex fingerprint) and is refused before any signature check |

N08 is an EIP-2 high-s signature. The same signer and message recover from it, so a consumer must
check low-s explicitly when its library does not:

- ethers v6 refuses it;
- viem `verifyTypedData` accepts it.

**Proof envelope:** the reason codes of `verifyEnvelope`, in its check order:

1. `unknown_algorithm`
2. `schema`
3. `author_mismatch`
4. `key_revoked`
5. `unknown_key`
6. `wrong_issuer`
7. `key_not_valid_at_issue`
8. `issued_in_future`
9. `reviewed_after_issue`
10. `bad_key_or_sig_length`
11. `bad_signature`

## Field rules at their boundaries (`octopush-proof-envelope-v1-edges.json`)

The v1 receipt says "UUID" and "ISO timestamp" without fixing the edges. A differential run of the two verifiers on re-signed receipts (2026-12-15) found them disagreeing there:

| Implementation | Behaviour before this file |
|---|---|
| OctoPush `verifyEnvelope` | accepted `2026-02-30`, `23:59:60` and month `13`; saw `24:00` as the next day |
| gflo-ea `verifyReceipt` | accepted UUIDs with version 0 or 9, or variant 0 |

The edges file fixes the rules **without changing the v1 wire format or the v1 file's bytes.**

| Field | Rule | Edge decisions |
|---|---|---|
| UUID fields | the octopush-huaios regex literal, `rules.uuid` (zod 4 `string().uuid()`, RFC 9562): version 1–8, variant 8/9/a/b, either letter case | nil and max UUIDs are accepted in lowercase only |
| `reviewedAt`, `issuedAt` | the v1 pattern, and a real UTC calendar time: the value round-trips through `toISOString()`, with `.000` added when milliseconds are absent | no February 30, no `24:00`, no leap second, no month 13; February 29 only in a leap year |

A value outside a rule is `schema`, whatever the signature. Cases X01–X15 are each re-signed by the vector key, so only the rule decides.

## Reproduce

From `tests-v02/`, after `npm ci --ignore-scripts --no-audit --no-fund`:

```sh
node vectors/generate-octopush-vectors.cjs --check
npx hardhat test --no-compile test/GoldenVectors.octopush.cjs
```

CI runs the test in `.github/workflows/p0-security.yml`:

- in job `sec04-delegation`, next to the bridge suite;
- in the full suite of `solc-0834` and `pie-v02-tests`.

Pilot OFF · Base Sepolia BLOCK · Production NO-GO. These vectors change none of these.
