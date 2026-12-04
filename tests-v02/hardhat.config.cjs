require("@nomicfoundation/hardhat-ethers");
require("@nomicfoundation/hardhat-chai-matchers");
const path = require("node:path");
const { subtask } = require("hardhat/config");
const { TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD } = require("hardhat/builtin-tasks/task-names");

// Use a lockfile-bound compiler. No remote compiler download or deployment config.
// GFLO_SOLC selects the toolchain (docs/security/toolchain-solc-0.8.34/README.md):
// - 0.8.28 (default): this package's own locked `solc`; artifacts in .artifacts, cache in .cache.
// - 0.8.34: the `solc` locked by ../tests-redteam5b (the RT5B suites' compiler), so no new
//   dependency; artifacts and cache in separate .artifacts-0.8.34 and .cache-0.8.34 directories.
const SOLC = process.env.GFLO_SOLC || "0.8.28";
const TOOLCHAINS = {
  "0.8.28": { from: __dirname, suffix: "" },
  "0.8.34": { from: path.join(__dirname, "../tests-redteam5b"), suffix: "-0.8.34" },
};
const toolchain = TOOLCHAINS[SOLC];
if (!toolchain) throw new Error("Unsupported GFLO_SOLC: " + SOLC + " (allowed: " + Object.keys(TOOLCHAINS).join(", ") + ")");

subtask(TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD).setAction(async ({ solcVersion }) => {
  const solc = require(require.resolve("solc", { paths: [toolchain.from] }));
  if (solcVersion !== SOLC || !solc.version().startsWith(SOLC + "+")) {
    throw new Error("Unexpected Solidity compiler: " + solcVersion + " / " + solc.version());
  }
  return { compilerPath: require.resolve("solc/soljson.js", { paths: [toolchain.from] }), isSolcJs: true,
    version: solcVersion, longVersion: solc.version() };
});

// Isolated testing: no deployment mnemonics, external RPC or Sepolia.
module.exports = {
  solidity: {
    compilers: [{ version: SOLC,
      settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun" } }],
    // Vendored ERC-8004 test fixture only: upstream builds it with viaIR (stack too deep
    // otherwise). Project contracts keep the default pipeline and bytecode.
    overrides: {
      ".sources/contracts/test/erc8004/ReputationRegistryUpgradeable.sol": { version: SOLC,
        settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun", viaIR: true } }
    } },
  networks: { hardhat: { chainId: 31337, hardfork: "cancun" } },
  paths: {
    root: __dirname,
    sources: path.join(__dirname, ".sources/contracts"),
    tests: path.join(__dirname, "test"),
    cache: path.join(__dirname, ".cache" + toolchain.suffix),
    artifacts: path.join(__dirname, ".artifacts" + toolchain.suffix)
  }
};
