"use strict";
// Deploys a contract from the deployment archive's bytecode (not from this Hardhat build).
// Shared by test/DeployArchive.cjs and migration/run-map.cjs.
const { loadArchived, ARCHIVE } = require("./verify-runtime.cjs");

async function deployArchived(ethers, name, signer, args = [], dir = ARCHIVE) {
  const a = loadArchived(name, dir);
  const c = await new ethers.ContractFactory(a.abi, a.bytecode, signer).deploy(...args);
  await c.waitForDeployment();
  return c;
}

module.exports = { deployArchived };
