import fs from "fs";
import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";
import path from "path";

// Move timeout (seconds) after which a player who already committed can claim a forfeit win.
// Override with MOVE_TIMEOUT_SECONDS; defaults to 1 hour.
const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const timeout = BigInt(process.env.MOVE_TIMEOUT_SECONDS || "3600");
  const deployed = await hre.deployments.deploy("SealedTiles", {
    from: deployer,
    args: [timeout],
    log: true,
  });
  console.log(`SealedTiles deployed at ${deployed.address} on ${hre.network.name} (timeout ${timeout}s)`);

  // Export ABI + address for the frontend (frontend/src/contracts/SealedTiles.json), keyed by chain id.
  if (hre.network.name === "hardhat") return; // in-process network: nothing persistent to point at
  const chainId = (await hre.ethers.provider.getNetwork()).chainId.toString();
  const out = path.join(__dirname, "..", "frontend", "src", "contracts", "SealedTiles.json");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const current = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, "utf8")) : { addresses: {} };
  current.abi = deployed.abi;
  current.addresses = { ...current.addresses, [chainId]: deployed.address };
  fs.writeFileSync(out, JSON.stringify(current, null, 2) + "\n");
  console.log(`Wrote ${path.relative(process.cwd(), out)} (chain ${chainId})`);
};
export default func;
func.id = "deploy_sealed_tiles";
func.tags = ["SealedTiles"];
