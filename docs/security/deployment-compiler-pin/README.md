# The deployment compiler pin and the build archive (#24 plan item 5)

**Status: DECIDED** by the owner on 2026-12-06. The archive is built and checked on this branch, in review.

**Release decision:** Base Sepolia BLOCK; Production BLOCK / NO-GO. This is a prerequisite for any deployment, not one. Nothing here deploys, verifies on an explorer, or touches a chain.

## The decision

| Item | Pinned value |
|---|---|
| Compiler | **solc 0.8.34** (`0.8.34+commit.80d5c536`), the solc-js build locked by `tests-redteam5b/package-lock.json` (integrity `sha512-qf8HajA1…5bO7Dw==`). This adds no dependency. |
| Settings | optimizer enabled, `runs: 200`; `evmVersion: "cancun"`; no viaIR; default metadata (`bytecodeHash: ipfs`) |
| Deployment set | the pilot chain (DESIGN-005): `PIECoreIgnitionV01`, `PathRuleRegistryV01`, `XPAttestationResolverV02`, `TrustedXPSourceRegistryV02`, `EffectiveTierGateV01`, `TierProgressionV01`; and the agent layer (DESIGN-003): `AgentBindingRegistryV01`, `AgentXPResolverV01`, `AgentTierGateV01`, `GFLOReputationPublisherV01` |

The `tests-v02` default compiler stays 0.8.28. The full suite and all four mutation gates also run under 0.8.34 in the CI job `solc-0834`, see [toolchain-solc-0.8.34](../toolchain-solc-0.8.34/README.md).

### Why 0.8.34

The comparison uses the official Solidity known-bugs data, `docs/bugs_by_version.json` and `docs/bugs.json` in `ethereum/solidity`, read on 2026-12-06.

| | 0.8.28 (2024-10-09) | 0.8.34 (2026-02-18) |
|---|---|---|
| Known bugs listed | 10 | 9 |
| `TransientStorageClearingHelperCollision` (SOL-2026-1, **high**; conditions `viaIR: true`, `evmVersion >= cancun`) | affected | fixed |
| `LostStorageArrayWriteOnSlotOverflow` (SOL-2025-1, low) | affected | fixed (since 0.8.32) |
| `InheritanceOrderReversalOnStorageEndWarning` | n/a | listed; relates to custom storage layouts (`layout at`) |

**None of these applies to the deployment set:**
- no contract in it uses transient storage, viaIR or `layout at`;
- the only viaIR user in the tree is a vendored ERC-8004 test fixture, which is not deployed.

So 0.8.34 is preferred because it has fewer known bugs, not because 0.8.28 would miscompile these contracts.

**Evidence under 0.8.34:**
- the full `tests-v02` suite;
- the SEC-02 release gate;
- the SEC-01, SEC-02, SEC-03 and SEC-04 mutation gates, every case as expected;
- the RT5B signed-EVM suites, which always compile with 0.8.34.

**Known limitation:** Hardhat 2.29.2 fully supports its stack traces only up to 0.8.30, so it prints "Solidity 0.8.34 is not fully supported yet". The tests do not depend on stack traces, and the mutation gates accept an error's selector as well as its name. This is a developer convenience, not a correctness issue.

### What is not in the deployment set

| Contract | Why not |
|---|---|
| `XPPolicyV03` | DECISION-002 replaces it with the EAS resolvers for new deployments. SEC-01 and SEC-02 are fixed in it, but it is not in the pilot chain. |
| `XPAttestationResolverV01` | `V02` (Paths) supersedes it in the pilot chain |
| `GFLORegistryQuorumV02` / `V03` | not in DESIGN-005 or DESIGN-003. Their code differs between 0.8.28 and 0.8.34 (+12 bytes). If they are ever deployed, they need this archive's build, not a 0.8.28 one. |
| `GFLOIgnitionV01`, `GFLOFixedSupplyV01` | `TierProgressionV01` replaces burn-for-tier (DESIGN-004) |
| legacy, mock, test and experimental contracts | `PIECore`, `PIECoreV02`, `XPPolicyV02`, `Lock`, `MockGFLO`, `CanonicalXPAdapter*`, `contracts/test/**`, `contracts/experimental/**` |

Adding a contract to the set is an owner decision, followed by `node archive/build-archive.cjs`.

## The archive: `deploy-archive/v1-solc-0.8.34/`

| File | Content |
|---|---|
| `standard-input.json` | the complete, self-contained solc standard-JSON input: every source used (23), inline, and the settings. This is what an explorer's "Standard JSON input" verification takes. |
| `contracts/<Name>.json` | the ABI, storage layout, creation bytecode, runtime bytecode, `immutableReferences`, method identifiers and metadata |
| `manifest.json` | the compiler (long version, npm version and integrity, lockfile); the settings; each source's sha256; per contract, the creation and runtime sha256, the runtime keccak256 before immutables, the runtime size and the immutable positions; the build tool's sha256 |
| `SHA256SUMS` | the sha256 of every file above |

**The archive holds no absolute path, timestamp or host detail.** Its provenance is the git commit that contains it.

### How it is built: `tests-v02/archive/build-archive.cjs`

It is a plain solc-js standard-JSON build, independent of Hardhat:
1. It compiles the 10 sources with an import callback; EAS 1.9.0 and OpenZeppelin 5.6.1 come from `tests-v02/node_modules`.
2. It writes the self-contained input and compiles it again without a callback. Every code-related output must be identical in both builds. AST ids, which depend on the set and order of input sources, are normalized out.
3. **Tie to the tested build:** every archived runtime code must equal the `tests-v02` Hardhat build under 0.8.34 (`.artifacts-0.8.34`) apart from the CBOR metadata. That is the build the security suites and the mutation gates ran against. The metadata differs only because Hardhat's source path is `.sources/contracts/…`.

**Commands,** run from `tests-v02`, after `npm ci` there and in `tests-redteam5b`, and after `GFLO_SOLC=0.8.34 npm run compile`:
- `node archive/build-archive.cjs` writes the archive;
- `node archive/build-archive.cjs --check` rebuilds in memory and compares byte for byte. It exits 1 on any difference. Two consecutive runs pass, so the build is deterministic.

**CI:** the `deploy-archive` job in `p0-security.yml` runs `--check` and the deployment test. It triggers on any of the 10 contracts or the archive. `security-release-gate` needs it, so **a change to a deployment contract without a regenerated archive turns the P0 gate red**. The archive is always what would be deployed.

## After a deployment: `tests-v02/archive/verify-runtime.cjs`

**Every contract in the set has immutables,** so the code on chain is the archived runtime code with the constructor-derived values written in. It is therefore **not** byte-identical to `deployedBytecode`, and its codehash is known only after deployment.

```
node archive/verify-runtime.cjs <ContractName> <0xRuntimeCode | @file>
```

**What it checks:**
- the length must match;
- every byte outside the immutable positions must be identical, including the metadata;
- each immutable must hold one value at all of its positions.

**What it reports:** each immutable value and the **keccak256 codehash**. That codehash is what `TrustedXPSourceRegistryV02.proposePolicy` pins, so a resolver's Registry approval uses the verified codehash of the deployed instance.

**`tests-v02/test/DeployArchive.cjs`** deploys all 10 contracts **from the archived bytecode** on the Hardhat network; EAS and ERC-8004 come from the agent-stack fixture. It checks:
- the archive is intact against `SHA256SUMS` and lists exactly the 10 contracts;
- each contract's code on chain verifies;
- the reported immutables are the constructor values: for `XPAttestationResolverV02`, the EAS, core and Path-registry addresses and the schema UID;
- tampered code is rejected: a changed byte outside the immutables, another contract's code, and an immutable with inconsistent values.

The test passes under 0.8.28 and under 0.8.34, because it deploys the archived bytecode, not the Hardhat build.

## Still open (#24 plan)

- **Item 6:** the migration map. **v0.2 is a dry run:** [migration-map-v0.2](../migration-map-v0.2/README.md), revised after the independent review [#63](https://github.com/elanmust-GFLOer/gflo-pie/issues/63), covers the deployment order, constructor arguments, Registry approval with the verified codehash, the schema registrations for the new SEC-04 schema UIDs, and the bridge's `GFLO_XP_RESOLVER_LEGACY`. It runs on the local EVM from this archive. Real addresses come only with an authorized deployment.
- **Item 8:** independent review, and separate authorization before any Base Sepolia or production action.

Pilot OFF · Base Sepolia BLOCK · Production NO-GO.
