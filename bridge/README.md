# GFLO ⇄ OctoPush bridge worker

Turns accepted OctoPush Rooms reviews into EAS attestations for the Reformer rule
(`docs/DESIGN-005-octopush-bridge.md` §6). Tested in `tests-v02/test/BridgeWorker.cjs` against the
real contracts and a mock of the OctoPush L3 API. The signed review event and the lease wire shape are
pinned by the golden vector `docs/schemas/vectors/octopush-review-event-v1.json`, tested against this
worker in `tests-v02/test/GoldenVectors.octopush.cjs`.

Per tick:
1. lease signed events from OctoPush;
2. verify the issuer signature;
3. check the author's PIE identity and the reviewer's effective tier (≥ 1);
4. simulate, then attest; resolver rule violations become named rejections;
5. report the result;
6. revoke attestations whose OctoPush source was deleted.

Transient errors are never reported: the lease expires and the event is retried. A lost report is
recovered by finding the bridge's own earlier attestation, so an event is never attested twice.

## Run (Railway worker, Phase C)

| Env | Meaning |
|---|---|
| `GFLO_RPC_URL` | Base Sepolia RPC |
| `BRIDGE_ATTESTER_KEY` | **new** testnet key; level-1 attester for the Reformer rule; holds a little test ETH |
| `GFLO_EAS`, `GFLO_XP_RESOLVER`, `GFLO_PIE_CORE`, `GFLO_EFFECTIVE_TIER_GATE` | deployed addresses (no defaults; retired v3 refused) |
| `GFLO_DEPLOY_BLOCK` | deployment block (full-history rescan for recovery) |
| `OCTOPUSH_BRIDGE_URL` | `https://<octopush-domain>/api/public/gflo` |
| `GFLO_BRIDGE_TOKEN` | same value as the OctoPush secret |
| `OCTOPUSH_ISSUER_ADDRESS` | `0x2A7B244810F64961301794C256D6aFD77A7bCfda` (pilot) |
| `BRIDGE_LIVE` | `1` to send transactions; anything else = dry run |
| `BRIDGE_INTERVAL_SECONDS`, `BRIDGE_ONCE` | loop interval (default 60), single tick |

```sh
cd bridge && npm install && npm start
```

### Single writer (owner decision, 2026-12-15)

Run **exactly one** live bridge worker.
- **Railway:** one replica, with no overlapping deploys.
- **`BRIDGE_ONCE`:** never run it, live, beside a running worker.

**Why.** Lease fencing (BRIDGE-001 P2) stops a superseded lease from settling a row. But with two writers, a superseded worker's attestation can still confirm after the current holder's rejection, and its UID is then left unrecorded and unrevocable. Reads cannot close that race; it needs durable reconciliation ([#69](https://github.com/elanmust-GFLOer/gflo-pie/issues/69)).

**When this rule may be lifted:** only after #69 is done.
