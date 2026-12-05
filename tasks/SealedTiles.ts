import { FhevmType } from "@fhevm/hardhat-plugin";
import { task, types } from "hardhat/config";
import type { HardhatRuntimeEnvironment } from "hardhat/types";

/**
 * CLI helpers for SealedTiles. Work on `--network localhost` (after `npm run chain` + `npm run deploy:localhost`)
 * and `--network sepolia` (after `npm run deploy:sepolia`).
 *
 *   npx hardhat --network localhost task:address
 *   npx hardhat --network localhost task:create [--invite 0x...]
 *   npx hardhat --network localhost task:join --game 1 --signer 1
 *   npx hardhat --network localhost task:hand --game 1 [--signer 1]
 *   npx hardhat --network localhost task:play --game 1 --slot 3 [--signer 1]
 *   npx hardhat --network localhost task:settle --game 1
 *   npx hardhat --network localhost task:smoke          # plays a whole game with signers 0 and 1
 */

async function contract(hre: HardhatRuntimeEnvironment, address?: string) {
  await hre.fhevm.initializeCLIApi();
  const a = address ?? (await hre.deployments.get("SealedTiles")).address;
  return { address: a, c: await hre.ethers.getContractAt("SealedTiles", a) };
}

async function signer(hre: HardhatRuntimeEnvironment, index: number) {
  const signers = await hre.ethers.getSigners();
  if (!signers[index]) throw new Error(`No signer #${index} configured for ${hre.network.name}`);
  return signers[index];
}

async function readHand(hre: HardhatRuntimeEnvironment, address: string, gameId: bigint, index: number) {
  const { c } = await contract(hre, address);
  const s = await signer(hre, index);
  const handles = await c.getHand(gameId, s.address);
  const values: number[] = [];
  for (const h of handles) values.push(Number(await hre.fhevm.userDecryptEuint(FhevmType.euint8, h, address, s)));
  return values;
}

async function settleGame(hre: HardhatRuntimeEnvironment, address: string, gameId: bigint) {
  const { c } = await contract(hre, address);
  const handles = await c.revealHandles(gameId);
  const res = await hre.fhevm.publicDecrypt([...handles]);
  const tx = await c.settle(gameId, res.abiEncodedClearValues, res.decryptionProof);
  await tx.wait();
  const g = await c.getGame(gameId);
  console.log(`settled game ${gameId} (tx ${tx.hash})`);
  console.log(`  scores host/guest: ${g.clearScore[0]} / ${g.clearScore[1]}  winner: ${g.winner}`);
  console.log(`  host hand:  ${g.clearHand[0].join(", ")}`);
  console.log(`  guest hand: ${g.clearHand[1].join(", ")}`);
}

task("task:address", "Prints the SealedTiles address").setAction(async (_a, hre) => {
  console.log((await hre.deployments.get("SealedTiles")).address);
});

task("task:create", "Create a table")
  .addOptionalParam("invite", "Only this address may join", hre_zero())
  .addOptionalParam("signer", "Signer index", 0, types.int)
  .addOptionalParam("address", "SealedTiles address")
  .setAction(async (a, hre) => {
    const { c } = await contract(hre, a.address);
    await (await c.connect(await signer(hre, a.signer)).createGame(a.invite)).wait();
    console.log(`created game ${await c.gameCount()}`);
  });

task("task:join", "Join a table (deals both hands)")
  .addParam("game", "Game id", undefined, types.bigint)
  .addOptionalParam("signer", "Signer index", 1, types.int)
  .addOptionalParam("address", "SealedTiles address")
  .setAction(async (a, hre) => {
    const { c } = await contract(hre, a.address);
    await (await c.connect(await signer(hre, a.signer)).joinGame(a.game)).wait();
    console.log(`joined game ${a.game}`);
  });

task("task:hand", "Decrypt your own hand")
  .addParam("game", "Game id", undefined, types.bigint)
  .addOptionalParam("signer", "Signer index", 0, types.int)
  .addOptionalParam("address", "SealedTiles address")
  .setAction(async (a, hre) => {
    const { address } = await contract(hre, a.address);
    console.log(`hand: ${(await readHand(hre, address, a.game, a.signer)).join(", ")}`);
  });

task("task:play", "Commit the tile in a slot (0-4)")
  .addParam("game", "Game id", undefined, types.bigint)
  .addParam("slot", "Slot 0-4", undefined, types.int)
  .addOptionalParam("signer", "Signer index", 0, types.int)
  .addOptionalParam("address", "SealedTiles address")
  .setAction(async (a, hre) => {
    const { c } = await contract(hre, a.address);
    await (await c.connect(await signer(hre, a.signer)).playTile(a.game, a.slot)).wait();
    const g = await c.getGame(a.game);
    console.log(`played slot ${a.slot}; resolved rounds: ${g.round}, status: ${g.status}`);
  });

task("task:settle", "Public-decrypt the final scores + hands and settle onchain")
  .addParam("game", "Game id", undefined, types.bigint)
  .addOptionalParam("address", "SealedTiles address")
  .setAction(async (a, hre) => {
    const { address } = await contract(hre, a.address);
    await settleGame(hre, address, a.game);
  });

task("task:smoke", "Play a full game end to end with signers 0 (host) and 1 (guest)")
  .addOptionalParam("address", "SealedTiles address")
  .setAction(async (a, hre) => {
    const { c, address } = await contract(hre, a.address);
    const host = await signer(hre, 0);
    const guest = await signer(hre, 1);
    await (await c.connect(host).createGame(guest.address)).wait();
    const id = await c.gameCount();
    console.log(`game ${id}: host ${host.address}, guest ${guest.address}`);
    await (await c.connect(guest).joinGame(id)).wait();
    const h = await readHand(hre, address, id, 0);
    const g = await readHand(hre, address, id, 1);
    console.log(`host sees ${h.join(",")}  guest sees ${g.join(",")}`);
    // Simple strategy: each player plays tiles from lowest to highest, so the best tile lands on round 5.
    const order = (hand: number[]) =>
      hand
        .map((v, i) => [v, i])
        .sort((x, y) => x[0] - y[0])
        .map((x) => x[1]);
    const ho = order(h);
    const go = order(g);
    for (let r = 0; r < 5; r++) {
      await (await c.connect(host).playTile(id, ho[r])).wait();
      await (await c.connect(guest).playTile(id, go[r])).wait();
      console.log(`round ${r + 1}: host slot ${ho[r]} (${h[ho[r]]}) vs guest slot ${go[r]} (${g[go[r]]})`);
    }
    await settleGame(hre, address, id);
  });

function hre_zero() {
  return "0x0000000000000000000000000000000000000000";
}
