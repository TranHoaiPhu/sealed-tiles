import { FhevmType } from "@fhevm/hardhat-plugin";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";

import { SealedTiles, SealedTiles__factory } from "../types";

const TIMEOUT = 600n;
const Status = { None: 0n, Open: 1n, Active: 2n, Revealing: 3n, Finished: 4n, Cancelled: 5n };

describe("SealedTiles", function () {
  let host: HardhatEthersSigner;
  let guest: HardhatEthersSigner;
  let eve: HardhatEthersSigner;
  let game: SealedTiles;
  let addr: string;

  before(async function () {
    [, host, guest, eve] = await ethers.getSigners();
  });

  beforeEach(async function () {
    if (!fhevm.isMock) {
      console.warn("SealedTiles unit tests only run on the FHEVM mock");
      this.skip();
    }
    const factory = (await ethers.getContractFactory("SealedTiles")) as SealedTiles__factory;
    game = await factory.deploy(TIMEOUT);
    addr = await game.getAddress();
  });

  async function newActiveGame(): Promise<bigint> {
    await (await game.connect(host).createGame(ethers.ZeroAddress)).wait();
    const id = await game.gameCount();
    await (await game.connect(guest).joinGame(id)).wait();
    return id;
  }

  async function decryptHand(id: bigint, who: HardhatEthersSigner): Promise<number[]> {
    const handles = await game.getHand(id, who.address);
    const out: number[] = [];
    for (const h of handles) out.push(Number(await fhevm.userDecryptEuint(FhevmType.euint8, h, addr, who)));
    return out;
  }

  async function decryptScore(id: bigint, who: HardhatEthersSigner): Promise<number> {
    return Number(await fhevm.userDecryptEuint(FhevmType.euint8, await game.getScore(id, who.address), addr, who));
  }

  async function outcome(id: bigint, r: number, who: HardhatEthersSigner): Promise<number> {
    return Number(await fhevm.userDecryptEuint(FhevmType.euint8, await game.getRoundOutcome(id, r), addr, who));
  }

  /** Plays slots in order 0..4 for both players and returns the expected scores. */
  async function playOut(id: bigint, hostOrder = [0, 1, 2, 3, 4], guestOrder = [4, 3, 2, 1, 0]) {
    const h = await decryptHand(id, host);
    const g = await decryptHand(id, guest);
    let hs = 0;
    let gs = 0;
    for (let r = 0; r < 5; r++) {
      // Alternate who commits first: order must not matter.
      if (r % 2 === 0) {
        await (await game.connect(host).playTile(id, hostOrder[r])).wait();
        await (await game.connect(guest).playTile(id, guestOrder[r])).wait();
      } else {
        await (await game.connect(guest).playTile(id, guestOrder[r])).wait();
        await (await game.connect(host).playTile(id, hostOrder[r])).wait();
      }
      const a = h[hostOrder[r]];
      const b = g[guestOrder[r]];
      if (a > b) hs += r + 1;
      if (b > a) gs += r + 1;
      const expected = a > b ? 1 : b > a ? 2 : 0;
      expect(await outcome(id, r, host)).to.eq(expected);
      expect(await outcome(id, r, guest)).to.eq(expected);
      expect(await decryptScore(id, host)).to.eq(hs);
      expect(await decryptScore(id, guest)).to.eq(gs);
    }
    return { h, g, hs, gs };
  }

  async function settle(id: bigint) {
    const handles = await game.revealHandles(id);
    const res = await fhevm.publicDecrypt([...handles]);
    return game.settle(id, res.abiEncodedClearValues, res.decryptionProof);
  }

  describe("lobby", function () {
    it("creates an open table and lets anyone join", async function () {
      await expect(game.connect(host).createGame(ethers.ZeroAddress))
        .to.emit(game, "GameCreated")
        .withArgs(1n, host.address, ethers.ZeroAddress);
      let g = await game.getGame(1);
      expect(g.status).to.eq(Status.Open);
      await expect(game.connect(guest).joinGame(1)).to.emit(game, "GameJoined").withArgs(1n, guest.address);
      g = await game.getGame(1);
      expect(g.status).to.eq(Status.Active);
      expect(g.guest).to.eq(guest.address);
    });

    it("restricts invite-only tables to the invited address", async function () {
      await (await game.connect(host).createGame(guest.address)).wait();
      await expect(game.connect(eve).joinGame(1)).to.be.revertedWithCustomError(game, "NotInvited");
      await expect(game.connect(guest).joinGame(1)).to.emit(game, "GameJoined");
    });

    it("rejects self-play", async function () {
      await expect(game.connect(host).createGame(host.address)).to.be.revertedWithCustomError(game, "CannotPlaySelf");
      await (await game.connect(host).createGame(ethers.ZeroAddress)).wait();
      await expect(game.connect(host).joinGame(1)).to.be.revertedWithCustomError(game, "CannotPlaySelf");
    });

    it("lets only the host cancel an open table", async function () {
      await (await game.connect(host).createGame(ethers.ZeroAddress)).wait();
      await expect(game.connect(guest).cancelGame(1)).to.be.revertedWithCustomError(game, "OnlyHost");
      await expect(game.connect(host).cancelGame(1)).to.emit(game, "GameCancelled");
      expect((await game.getGame(1)).status).to.eq(Status.Cancelled);
      await expect(game.connect(guest).joinGame(1)).to.be.revertedWithCustomError(game, "BadStatus");
    });

    it("does not seat an invited address until it actually joins", async function () {
      await (await game.connect(host).createGame(guest.address)).wait();
      await expect(game.getHand(1, guest.address)).to.be.revertedWithCustomError(game, "NotAPlayer");
      await expect(game.connect(guest).playTile(1, 0)).to.be.revertedWithCustomError(game, "BadStatus");
      await (await game.connect(guest).joinGame(1)).wait();
      await expect(game.getHand(1, eve.address)).to.be.revertedWithCustomError(game, "NotAPlayer");
      expect((await game.getHand(1, guest.address)).length).to.eq(5);
    });

    it("reverts on unknown games", async function () {
      await expect(game.getGame(42)).to.be.revertedWithCustomError(game, "UnknownGame");
      await expect(game.connect(guest).joinGame(42)).to.be.revertedWithCustomError(game, "UnknownGame");
    });
  });

  describe("confidential deal", function () {
    it("deals five tiles in [1,16] that only their owner can decrypt", async function () {
      const id = await newActiveGame();
      const h = await decryptHand(id, host);
      const g = await decryptHand(id, guest);
      for (const v of [...h, ...g]) {
        expect(v).to.be.gte(1);
        expect(v).to.be.lte(16);
      }
      const guestHandle = (await game.getHand(id, guest.address))[0];
      // The host (and anyone else) has no ACL permission on the guest's tiles.
      await expect(fhevm.userDecryptEuint(FhevmType.euint8, guestHandle, addr, host)).to.be.rejected;
      await expect(fhevm.userDecryptEuint(FhevmType.euint8, guestHandle, addr, eve)).to.be.rejected;
      // Not publicly decryptable before the game ends either.
      await expect(fhevm.publicDecrypt([guestHandle])).to.be.rejected;
    });

    it("produces varied tiles across many deals (sanity check on randomness)", async function () {
      const seen = new Set<number>();
      for (let i = 0; i < 4; i++) {
        const id = await newActiveGame();
        (await decryptHand(id, host)).forEach((v) => seen.add(v));
      }
      expect(seen.size).to.be.gte(5);
    });

    it("keeps running scores private to each player", async function () {
      const id = await newActiveGame();
      await (await game.connect(host).playTile(id, 0)).wait();
      await (await game.connect(guest).playTile(id, 0)).wait();
      const guestScore = await game.getScore(id, guest.address);
      await expect(fhevm.userDecryptEuint(FhevmType.euint8, guestScore, addr, host)).to.be.rejected;
      await expect(fhevm.userDecryptEuint(FhevmType.euint8, await game.getRoundOutcome(id, 0), addr, eve)).to.be
        .rejected;
    });
  });

  describe("rounds", function () {
    it("enforces seat, slot range, reuse and one commit per round", async function () {
      const id = await newActiveGame();
      await expect(game.connect(eve).playTile(id, 0)).to.be.revertedWithCustomError(game, "NotAPlayer");
      await expect(game.connect(host).playTile(id, 5)).to.be.revertedWithCustomError(game, "BadSlot");
      await (await game.connect(host).playTile(id, 2)).wait();
      await expect(game.connect(host).playTile(id, 3)).to.be.revertedWithCustomError(game, "AlreadyCommitted");
      await (await game.connect(guest).playTile(id, 2)).wait();
      expect((await game.getGame(id)).round).to.eq(1n);
      await expect(game.connect(host).playTile(id, 2)).to.be.revertedWithCustomError(game, "SlotUsed");
    });

    it("cannot play before the guest joins", async function () {
      await (await game.connect(host).createGame(ethers.ZeroAddress)).wait();
      await expect(game.connect(host).playTile(1, 0)).to.be.revertedWithCustomError(game, "BadStatus");
    });

    it("plays a full game, scores rounds under FHE, then settles with a verified public decryption", async function () {
      const id = await newActiveGame();
      const { h, g, hs, gs } = await playOut(id);
      let state = await game.getGame(id);
      expect(state.status).to.eq(Status.Revealing);
      expect(state.slotPlayed[0].map(Number)).to.deep.eq([0, 1, 2, 3, 4]);
      expect(state.slotPlayed[1].map(Number)).to.deep.eq([4, 3, 2, 1, 0]);

      const tx = await settle(id);
      const winner = hs > gs ? host.address : gs > hs ? guest.address : ethers.ZeroAddress;
      await expect(tx).to.emit(game, "GameSettled").withArgs(id, winner, hs, gs, false);
      state = await game.getGame(id);
      expect(state.status).to.eq(Status.Finished);
      expect(state.winner).to.eq(winner);
      expect(state.clearScore.map(Number)).to.deep.eq([hs, gs]);
      // The full deal is now public and recorded onchain for anyone to audit.
      expect(state.clearHand[0].map(Number)).to.deep.eq(h);
      expect(state.clearHand[1].map(Number)).to.deep.eq(g);
      if (winner !== ethers.ZeroAddress) expect(await game.wins(winner)).to.eq(1n);
      expect(hs + gs).to.be.lte(15);
    });

    it("rejects settlement with forged clear values", async function () {
      const id = await newActiveGame();
      const { hs, gs } = await playOut(id);
      const handles = await game.revealHandles(id);
      const res = await fhevm.publicDecrypt([...handles]);
      const clear = handles.map((hd) => Number(res.clearValues[hd as `0x${string}`]));
      expect(clear[0]).to.eq(hs);
      expect(clear[1]).to.eq(gs);
      clear[0] = 15;
      clear[1] = 0;
      const forged = ethers.AbiCoder.defaultAbiCoder().encode(Array(12).fill("uint8"), clear);
      await expect(game.settle(id, forged, res.decryptionProof)).to.be.reverted;
      expect((await game.getGame(id)).status).to.eq(Status.Revealing);
    });

    it("cannot settle twice or before the game ends", async function () {
      const id = await newActiveGame();
      await expect(game.revealHandles(id)).to.be.revertedWithCustomError(game, "BadStatus");
      await playOut(id);
      await (await settle(id)).wait();
      const handles = await game.revealHandles(id);
      const res = await fhevm.publicDecrypt([...handles]);
      await expect(game.settle(id, res.abiEncodedClearValues, res.decryptionProof)).to.be.revertedWithCustomError(
        game,
        "BadStatus",
      );
    });

    it("counts ties as zero points for both", async function () {
      // Ties cannot be forced with random hands, so check the bookkeeping instead: points from won rounds
      // plus points from tied rounds always add up to 1+2+3+4+5 = 15.
      const id = await newActiveGame();
      const { h, g, hs, gs } = await playOut(id, [0, 1, 2, 3, 4], [0, 1, 2, 3, 4]);
      let expectedTieRounds = 0;
      for (let r = 0; r < 5; r++) if (h[r] === g[r]) expectedTieRounds += r + 1;
      expect(hs + gs + expectedTieRounds).to.eq(15);
    });
  });

  describe("timeouts", function () {
    it("lets a player who committed claim the win after the opponent stalls", async function () {
      const id = await newActiveGame();
      await (await game.connect(host).playTile(id, 0)).wait();
      await expect(game.connect(host).claimTimeout(id)).to.be.revertedWithCustomError(game, "NotTimedOut");
      await expect(game.connect(guest).claimTimeout(id)).to.be.revertedWithCustomError(game, "NothingToClaim");
      await time.increase(Number(TIMEOUT) + 1);
      await expect(game.connect(guest).claimTimeout(id)).to.be.revertedWithCustomError(game, "NothingToClaim");
      await expect(game.connect(host).claimTimeout(id))
        .to.emit(game, "GameSettled")
        .withArgs(id, host.address, 0, 0, true);
      const state = await game.getGame(id);
      expect(state.forfeit).to.eq(true);
      expect(state.winner).to.eq(host.address);
      expect(await game.wins(host.address)).to.eq(1n);
      await expect(game.connect(guest).playTile(id, 0)).to.be.revertedWithCustomError(game, "BadStatus");
    });

    it("does not allow a timeout claim when nobody has committed", async function () {
      const id = await newActiveGame();
      await time.increase(Number(TIMEOUT) + 1);
      await expect(game.connect(host).claimTimeout(id)).to.be.revertedWithCustomError(game, "NothingToClaim");
    });
  });
});
