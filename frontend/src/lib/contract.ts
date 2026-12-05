import {
  Contract,
  getAddress,
  Interface,
  isAddress,
  type ContractRunner,
  type InterfaceAbi,
} from "ethers";
import sealedTilesJson from "../contracts/SealedTiles.json";
import { isZeroAddress } from "./format";

export const HAND_SIZE = 5;
export const ROUNDS = 5;
export const TILE_RANGE = 16;

export const OUTCOME_TIE = 0;
export const OUTCOME_HOST = 1;
export const OUTCOME_GUEST = 2;

export enum GameStatus {
  None = 0,
  Open = 1,
  Active = 2,
  Revealing = 3,
  Finished = 4,
  Cancelled = 5,
}

export const STATUS_LABELS: Record<GameStatus, string> = {
  [GameStatus.None]: "None",
  [GameStatus.Open]: "Open",
  [GameStatus.Active]: "Active",
  [GameStatus.Revealing]: "Revealing",
  [GameStatus.Finished]: "Finished",
  [GameStatus.Cancelled]: "Cancelled",
};

export interface GameData {
  id: bigint;
  host: string;
  guest: string;
  status: GameStatus;
  round: number; // number of resolved rounds (0..5)
  usedMask: [number, number];
  committed: [boolean, boolean];
  slotPlayed: [number[], number[]];
  lastActionAt: number;
  winner: string;
  forfeit: boolean;
  clearScore: [number, number];
  clearHand: [number[], number[]];
}

interface SealedTilesArtifact {
  addresses: Record<string, string>;
  abi: InterfaceAbi;
}

const artifact = sealedTilesJson as unknown as SealedTilesArtifact;
export const SEALED_TILES_ABI: InterfaceAbi = artifact.abi;
const sealedTilesInterface = new Interface(SEALED_TILES_ABI);

export function getContractAddress(chainId: number): string | null {
  const override = import.meta.env.VITE_SEALED_TILES_ADDRESS?.trim();
  if (override && isAddress(override)) {
    return override;
  }
  const fromArtifact = artifact.addresses?.[String(chainId)];
  if (fromArtifact && isAddress(fromArtifact)) {
    return fromArtifact;
  }
  return null;
}

export function hasSepoliaContractAddress(): boolean {
  return getContractAddress(11155111) !== null;
}

export function createSealedTilesContract(
  address: string,
  runner: ContractRunner,
): Contract {
  return new Contract(address, SEALED_TILES_ABI, runner);
}

interface RawGameTuple {
  host: string;
  guest: string;
  status: bigint | number;
  round: bigint | number;
  usedMask: [bigint | number, bigint | number];
  committed: [boolean, boolean];
  slotPlayed: [(bigint | number)[], (bigint | number)[]];
  lastActionAt: bigint | number;
  winner: string;
  forfeit: boolean;
  clearScore: [bigint | number, bigint | number];
  clearHand: [(bigint | number)[], (bigint | number)[]];
}

export function parseGameTuple(id: bigint, raw: RawGameTuple): GameData {
  return {
    id,
    host: raw.host,
    guest: raw.guest,
    status: Number(raw.status) as GameStatus,
    round: Number(raw.round),
    usedMask: [Number(raw.usedMask[0]), Number(raw.usedMask[1])],
    committed: [Boolean(raw.committed[0]), Boolean(raw.committed[1])],
    slotPlayed: [
      Array.from(raw.slotPlayed[0], (v) => Number(v)),
      Array.from(raw.slotPlayed[1], (v) => Number(v)),
    ],
    lastActionAt: Number(raw.lastActionAt),
    winner: raw.winner,
    forfeit: Boolean(raw.forfeit),
    clearScore: [Number(raw.clearScore[0]), Number(raw.clearScore[1])],
    clearHand: [
      Array.from(raw.clearHand[0], (v) => Number(v)),
      Array.from(raw.clearHand[1], (v) => Number(v)),
    ],
  };
}

export async function fetchGame(
  contract: Contract,
  gameId: bigint,
): Promise<GameData> {
  const raw = (await contract.getGame(gameId)) as RawGameTuple;
  return parseGameTuple(gameId, raw);
}

export async function fetchRecentGames(
  contract: Contract,
  limit = 15,
): Promise<{ total: bigint; games: GameData[] }> {
  const total = (await contract.gameCount()) as bigint;
  if (total === 0n) {
    return { total: 0n, games: [] };
  }
  const ids: bigint[] = [];
  const minId = total > BigInt(limit) ? total - BigInt(limit) + 1n : 1n;
  for (let id = total; id >= minId; id--) {
    ids.push(id);
  }
  const games = await Promise.all(ids.map((id) => fetchGame(contract, id)));
  return { total, games };
}

export async function fetchWinsForAddresses(
  contract: Contract,
  addresses: string[],
): Promise<Record<string, bigint>> {
  const uniqueMap = new Map<string, string>();
  for (const a of addresses) {
    if (!isZeroAddress(a) && isAddress(a)) {
      uniqueMap.set(a.toLowerCase(), getAddress(a));
    }
  }
  const unique = Array.from(uniqueMap.values());
  if (unique.length === 0) return {};
  const counts = await Promise.all(
    unique.map((addr) => contract.wins(addr) as Promise<bigint>),
  );
  const map: Record<string, bigint> = {};
  unique.forEach((addr, idx) => {
    map[addr] = counts[idx];
  });
  return map;
}

export async function fetchSettleTxHash(
  contract: Contract,
  gameId: bigint,
): Promise<string | null> {
  try {
    const filter = contract.filters.GameSettled(gameId);
    const logs = await contract.queryFilter(filter, 0, "latest");
    if (logs.length > 0) {
      return logs[logs.length - 1].transactionHash;
    }
  } catch {
    // Public Sepolia RPCs sometimes cap log range; retry over recent 50k blocks.
    try {
      const runner = contract.runner;
      const provider =
        runner && "provider" in runner && runner.provider
          ? runner.provider
          : null;
      if (provider) {
        const latest = await provider.getBlockNumber();
        const fromBlock = Math.max(0, latest - 50_000);
        const filter = contract.filters.GameSettled(gameId);
        const logs = await contract.queryFilter(filter, fromBlock, latest);
        if (logs.length > 0) {
          return logs[logs.length - 1].transactionHash;
        }
      }
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Returns the 1-based round number in which `seat` played `slot`, or null if unused.
 * Only resolved rounds and the current round (when already committed) have valid entries.
 */
export function getSlotPlayedRound(
  game: GameData,
  seat: 0 | 1,
  slot: number,
): number | null {
  const maxIndex = game.committed[seat] ? game.round : game.round - 1;
  for (let r = 0; r <= maxIndex && r < ROUNDS; r++) {
    if (game.slotPlayed[seat][r] === slot) {
      return r + 1;
    }
  }
  return null;
}

export function isSlotUsed(game: GameData, seat: 0 | 1, slot: number): boolean {
  return (game.usedMask[seat] & (1 << slot)) !== 0;
}

function extractRevertData(err: unknown): string | null {
  if (!err || typeof err !== "object") return null;
  const obj = err as Record<string, unknown>;

  if (typeof obj.data === "string" && obj.data.startsWith("0x") && obj.data.length >= 10) {
    return obj.data;
  }
  if (obj.info && typeof obj.info === "object") {
    const fromInfo = extractRevertData(obj.info);
    if (fromInfo) return fromInfo;
  }
  if (obj.error && typeof obj.error === "object") {
    const fromInner = extractRevertData(obj.error);
    if (fromInner) return fromInner;
  }
  if (obj.cause && typeof obj.cause === "object") {
    const fromCause = extractRevertData(obj.cause);
    if (fromCause) return fromCause;
  }
  return null;
}

export function decodeContractError(err: unknown): string {
  if (err && typeof err === "object") {
    const e = err as { code?: string | number; shortMessage?: string; message?: string };
    if (e.code === "ACTION_REJECTED" || e.code === 4001) {
      return "Request rejected in wallet.";
    }
  }

  const data = extractRevertData(err);
  if (data) {
    try {
      const parsed = sealedTilesInterface.parseError(data);
      if (parsed) {
        switch (parsed.name) {
          case "UnknownGame":
            return "Table not found on this network.";
          case "BadStatus": {
            const expected = STATUS_LABELS[Number(parsed.args[0]) as GameStatus] ?? String(parsed.args[0]);
            const actual = STATUS_LABELS[Number(parsed.args[1]) as GameStatus] ?? String(parsed.args[1]);
            return `This action requires the table to be ${expected}, but it is currently ${actual}.`;
          }
          case "NotInvited":
            return "This is an invite-only table — only the invited address can join.";
          case "NotAPlayer":
            return "Your active account is not a player at this table.";
          case "CannotPlaySelf":
            return "You cannot play against your own address.";
          case "OnlyHost":
            return "Only the host can cancel this open table.";
          case "BadSlot":
            return "Selected tile slot is out of range.";
          case "SlotUsed":
            return "That tile has already been played in an earlier round.";
          case "AlreadyCommitted":
            return "You already committed a tile for the current round.";
          case "NotTimedOut":
            return "The opponent move timeout has not elapsed yet.";
          case "NothingToClaim":
            return "You can only claim a timeout after you commit and your opponent stalls.";
          case "InvalidKMSSignatures":
            return "KMS decryption proof verification failed onchain.";
          case "ZamaProtocolUnsupported":
            return "Zama FHEVM protocol is not supported on this chain.";
          default:
            return `Contract reverted: ${parsed.name}`;
        }
      }
    } catch {
      // Fall through to generic message extraction.
    }
  }

  const message =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "Transaction failed.";

  if (
    message.includes("Failed to fetch") ||
    message.includes("ECONNREFUSED") ||
    message.includes("could not detect network")
  ) {
    return "Cannot connect to the RPC node. Check that your local Hardhat node (127.0.0.1:8545) or wallet network is reachable.";
  }
  if (message.includes("user rejected") || message.includes("User denied")) {
    return "Request rejected in wallet.";
  }

  // Keep error messages concise and readable.
  const firstLine = message.split("\n")[0];
  return firstLine.length > 180 ? `${firstLine.slice(0, 177)}…` : firstLine;
}
