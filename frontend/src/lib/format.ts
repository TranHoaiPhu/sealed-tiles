export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
export const ZERO_HANDLE = "0x" + "0".repeat(64);

export function isZeroAddress(addr: string | null | undefined): boolean {
  if (!addr) return true;
  return addr.toLowerCase() === ZERO_ADDRESS;
}

export function isZeroHandle(handle: string | null | undefined): boolean {
  if (!handle) return true;
  return /^0x0+$/i.test(handle);
}

export function sameAddress(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  if (!a || !b) return false;
  return a.toLowerCase() === b.toLowerCase();
}

export function shortAddress(addr: string | null | undefined): string {
  if (!addr || isZeroAddress(addr)) return "Open";
  if (addr.length < 12) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (hours > 0) {
    return `${hours}h ${pad(minutes)}m ${pad(seconds)}s`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

export function explorerTxUrl(chainId: number, txHash: string): string | null {
  if (chainId === 11155111) {
    return `https://sepolia.etherscan.io/tx/${txHash}`;
  }
  return null;
}

export function explorerAddressUrl(
  chainId: number,
  address: string,
): string | null {
  if (chainId === 11155111) {
    return `https://sepolia.etherscan.io/address/${address}`;
  }
  return null;
}
