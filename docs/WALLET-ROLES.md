# Wallet roles (testnet)

Status: **PROPOSED, 2027-01-01.**
Pilot OFF · Base Sepolia BLOCK · Production NO-GO. This document authorizes no deployment.

Only public addresses belong in this file. Never add a recovery phrase, private key, API key or `.env` content.

## 1. Why this exists

A recovery phrase used by the legacy v3 deployer was exposed in public. Every account derived from it is
treated as compromised on every chain. Removing a file from a repository does not undo an exposure.

## 2. Roles

One key, one role. Pilot chain: Base Sepolia (84532).

| Role | Holds | Address | Where the key lives |
|---|---|---|---|
| **Owner / governance** | rules, attester rights, pause, revocation | `0x9a5732e4b91d17d0be9f7078552d6495c15b2e8d` (Phantom, `Acc.gflo-PIE`) | wallet app only |
| **Deployer** | pays gas and sends the deployment; gets no rights | TBD, new throwaway testnet key | local `.env` (`DEPLOYER_PRIVATE_KEY`), testnet only |
| **Bridge attester** | signs EAS attestations, level 1, Reformer rule only | TBD, new testnet key | bridge host secret (`BRIDGE_ATTESTER_KEY`) |
| **OctoPush issuer** | signs OctoPush events; cannot write XP | `0x2A7B244810F64961301794C256D6aFD77A7bCfda` (from DESIGN-005) | OctoPush server secret |

## 3. Rules

1. The owner's recovery phrase or private key never goes into `.env`, Termux, a repository, CI, a chat or a screenshot.
2. The owner address is passed as the constructor's owner / governance argument. It does not have to send the deployment.
3. The attester is never the recipient. `XPAttestationResolverV02` rejects self-attestation.
4. The issuer and the attester are different keys, held by different services (DESIGN-005).
5. Test keys are never reused on a mainnet.
6. If a key leaks: stop using it, replace it, record the public address in section 4.

Known limit: while one person controls every key, this is key separation, not independent verification.

## 4. Retired addresses

Not to be used as owner, deployer, attester, signer or Safe member.

| Address | Was | Status |
|---|---|---|
| `0xF80a456710B7aF746D88733dc456BC3190E6FA31` | legacy v3 deployer ("A1") | treated as compromised |
| `0xBF579B9DFe4E8f017eaFD67390f359B229380b80` | legacy token treasury ("ACC2") | same wallet app group, treated as compromised |
| `0x2d3351a0A11490C71F513A6f19a03Ea0Ba2C36A1` | "Account 3" | same wallet app group, treated as compromised |

Basis: reported by the owner and seen in the wallet's account list. The derivation from the leaked
phrase was not checked cryptographically; the cautious reading is used.

## 5. Before production

- Owner becomes a 2-of-3 Safe, with signers on separate devices.
- `XPAttestationResolverV02` and `AgentXPResolverV01` have no owner-transfer function, and
  `PathRuleRegistryV01.governance` and `PIECoreIgnitionV01.bindingAuthority` are immutable. Moving from the
  Phantom account to a Safe therefore needs a **fresh deployment** with the Safe as owner.

## 6. Open items

- [ ] Create the deployer and attester test keys (only when the pilot is approved)
