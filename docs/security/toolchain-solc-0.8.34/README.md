# The second toolchain: the security regression under solc 0.8.34

**Status:** done on this branch, in review. This closes item 4 of the PR #24 plan: the full regression and the mutation gates run under **both** toolchains.

Release decision: Base Sepolia BLOCK; Production BLOCK / NO-GO. Nothing here deploys, signs or touches a chain.

## The method

`tests-v02/hardhat.config.cjs` selects the compiler with `GFLO_SOLC`. Any other value fails at load time ("Unsupported GFLO_SOLC").

| `GFLO_SOLC` | Compiler | Output |
|---|---|---|
| `0.8.28` (default) | `tests-v02`'s own locked `solc` | `.artifacts`, `.cache`: unchanged, byte-identical to `main` `36f780f` |
| `0.8.34` | the `solc` locked by `tests-redteam5b` (the RT5B suites' compiler): version 0.8.34, integrity `sha512-qf8HajA1…5bO7Dw==` | `.artifacts-0.8.34`, `.cache-0.8.34` |

**No new dependency** and no lockfile change. The 0.8.34 job installs `tests-redteam5b` with `npm ci` and checks that its lockfile is unchanged. The config checks that the loaded compiler's `version()` starts with `0.8.34+`.

The optimizer, `evmVersion` and the vendored ERC-8004 viaIR override are the same for both toolchains.

**CI:** the `solc-0834` job in `.github/workflows/p0-security.yml` runs under `GFLO_SOLC=0.8.34`:
- the **full** `tests-v02` suite;
- the SEC-02 release gate;
- the SEC-01, SEC-02 and SEC-03 mutation gates.

`security-release-gate` needs this job. The second toolchain is therefore part of the gflo-ea readiness gate `gate-p0-security-release`.

## A Hardhat limitation, handled before the first 0.8.34 run

Hardhat 2.29.2 supports its stack-trace engine up to solc 0.8.30 (`SUPPORTED_SOLIDITY_VERSION_RANGE = "<=0.8.30"`). Under 0.8.34 it prints "Solidity 0.8.34 is not fully supported yet", and an uncaught revert's message might show a custom error's 4-byte selector instead of its name.

**Before the first 0.8.34 run,** three patterns in the mutation scripts were changed to accept the name **or** the selector. They mean the same error.

| Error | Selector |
|---|---|
| `AttestorAuthorizationInvalidated` (SEC-01) | `0x8767a778` |
| `StaleAttestorEpoch` (SEC-02) | `0x2406fe61` |
| `AttesterAuthorizationInvalidated` (SEC-03) | `0xa07c0f4a` |

Under 0.8.28 the name still matches. No other expectation changed.

**Observed:** no 0.8.34 log contains "unrecognized custom error". The fallback was declared but did not decide any result.

## Expectations (written before the 0.8.34 run) and results

The expectation was the same result as under 0.8.28, case by case.

| Check | solc 0.8.28 | solc 0.8.34 |
|---|---|---|
| full `tests-v02` suite | 136 passing, 0 failing | **136 passing, 0 failing** |
| SEC-02 release gate | 1 passing | **1 passing** |
| SEC-01 mutation gates: BASELINE, M1, M2 killed; M3 equivalent | every case as expected | **every case as expected** |
| SEC-02 mutation gates: BASELINE, M1–M3 killed | every case as expected | **every case as expected** |
| SEC-03 mutation gates: three baselines, M1–M3 and M5–M6 killed; M4 equivalent | every case as expected | **every case as expected** |

**Compiler warnings:**
- 0.8.34 adds one warning, in the Hardhat sample `Lock.sol`: `transfer` is deprecated.
- The other warning (a `view` candidate in the experimental `XPPolicyV04`) appears under both compilers.

## Bytecode: 0.8.28 against 0.8.34

The comparison covers deployed bytecode, with and without the CBOR metadata, which embeds the compiler version.

| Group | Artifacts |
|---|---|
| byte-identical (including the empty bytecode of interfaces) | 69 |
| identical code, different metadata only | 52 |
| different code | 4: `GFLORegistryQuorumV02` (2,950 → 2,962 bytes), `GFLORegistryQuorumV03` (4,176 → 4,188), and the vendored ERC-8004 test fixtures `IdentityRegistryUpgradeable` (14,314 → 14,324) and `ReputationRegistryUpgradeable` (10,689 → 10,710) |
| **total** | **125** |

**The four security contracts compile to the same code under both compilers. Only the metadata differs.**

| Contract | Deployed size (both compilers) |
|---|---|
| `XPPolicyV03` | 9,122 bytes |
| `XPAttestationResolverV01` | 9,776 bytes |
| `XPAttestationResolverV02` | 10,147 bytes |
| `AgentXPResolverV01` | 11,635 bytes |

The two `GFLORegistryQuorum` differences are code generation, not behaviour: the full suite passes under both compilers. They matter for #24 item 5, the choice of **one** authoritative deployment compiler.

## Still open

- **#24 item 5:** pin one authoritative deployment compiler configuration, then archive the standard JSON, ABI, storage layout, runtime bytecode and build provenance. This work shows the security contracts do not depend on that choice, apart from the metadata.
- **#24 item 6:** the migration map.
- **#24 item 8:** independent review, and separate authorization before any Base Sepolia or production action.

Pilot OFF · Base Sepolia BLOCK · Production NO-GO.
