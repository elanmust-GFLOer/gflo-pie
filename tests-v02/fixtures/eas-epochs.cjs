// SEC-04 test helper (not a test file): the attester epochs an EAS attestation must carry for a rule
// on XPAttestationResolverV01/V02 and AgentXPResolverV01. Written independently of the bridge's
// own implementation (bridge/octopush-bridge.cjs) so the tests check it rather than reuse it.
//   ruleEpoch  = attesterGeneration(ruleId, attester)
//   levelEpoch = attesterLevelGeneration(attester, level the rule needs: 2 if amount >= HIGH_TRUST_FROM, else 1)
async function attesterEpochs(resolver, ruleId, attester) {
  const who = typeof attester === "string" ? attester : attester.address;
  const amount = (await resolver.rules(ruleId)).amount;
  const required = BigInt(amount) >= BigInt(await resolver.HIGH_TRUST_FROM()) ? 2 : 1;
  return [await resolver.attesterGeneration(ruleId, who), await resolver.attesterLevelGeneration(who, required)];
}

module.exports = { attesterEpochs };
