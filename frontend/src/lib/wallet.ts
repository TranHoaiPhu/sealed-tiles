import {
  BrowserProvider,
  HDNodeWallet,
  JsonRpcProvider,
  Mnemonic,
  type Eip1193Provider,
  type Signer,
} from "ethers";

export type NetworkId = "local" | "sepolia";

export const LOCAL_CHAIN_ID = 31337;
export const SEPOLIA_CHAIN_ID = 11155111;
export const SEPOLIA_CHAIN_HEX = "0xaa36a7";
export const LOCAL_RPC_URL = "http://127.0.0.1:8545";

// Hardhat's public well-known test mnemonic — strictly for local development node only.
const HARDHAT_TEST_MNEMONIC =
  "test test test test test test test test test test test junk";
const DEV_ACCOUNT_STORAGE_KEY = "sealed-tiles:dev-account-index";

export interface DevAccountInfo {
  index: number; // 1..4
  label: string;
  address: string;
}

export interface InjectedEthereum extends Eip1193Provider {
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
}

declare global {
  interface Window {
    ethereum?: InjectedEthereum;
  }
}

let cachedLocalProvider: JsonRpcProvider | null = null;
let cachedDevWallets: Map<number, HDNodeWallet> | null = null;

function ensureDevWallets(): Map<number, HDNodeWallet> {
  if (!cachedDevWallets) {
    const mnemonic = Mnemonic.fromPhrase(HARDHAT_TEST_MNEMONIC);
    cachedDevWallets = new Map();
    for (let i = 1; i <= 4; i++) {
      cachedDevWallets.set(
        i,
        HDNodeWallet.fromMnemonic(mnemonic, `m/44'/60'/0'/0/${i}`),
      );
    }
  }
  return cachedDevWallets;
}

export function getDevAccounts(): DevAccountInfo[] {
  const wallets = ensureDevWallets();
  return [1, 2, 3, 4].map((index) => ({
    index,
    label: `Account #${index}`,
    address: wallets.get(index)!.address,
  }));
}

export function getSavedDevAccountIndex(): number {
  try {
    const raw = window.sessionStorage.getItem(DEV_ACCOUNT_STORAGE_KEY);
    const parsed = raw ? Number.parseInt(raw, 10) : 1;
    if (parsed >= 1 && parsed <= 4) return parsed;
  } catch {
    // Ignore storage access restrictions.
  }
  return 1;
}

export function saveDevAccountIndex(index: number): void {
  if (index < 1 || index > 4) return;
  try {
    window.sessionStorage.setItem(DEV_ACCOUNT_STORAGE_KEY, String(index));
  } catch {
    // Ignore storage access restrictions.
  }
}

export function getLocalProvider(): JsonRpcProvider {
  if (!cachedLocalProvider) {
    cachedLocalProvider = new JsonRpcProvider(LOCAL_RPC_URL, LOCAL_CHAIN_ID, {
      staticNetwork: true,
    });
  }
  return cachedLocalProvider;
}

export function getLocalSigner(index: number): Signer {
  const wallets = ensureDevWallets();
  const base = wallets.get(index) ?? wallets.get(1)!;
  return base.connect(getLocalProvider());
}

export function getChainIdForNetwork(net: NetworkId): number {
  return net === "local" ? LOCAL_CHAIN_ID : SEPOLIA_CHAIN_ID;
}

export function resolveInitialNetwork(hasSepoliaDeployment: boolean): NetworkId {
  const params = new URLSearchParams(window.location.search);
  const queryNet = params.get("net")?.toLowerCase();
  if (queryNet === "local" || queryNet === "sepolia") {
    return queryNet;
  }
  const host = window.location.hostname;
  const isLocalHost =
    host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  if (isLocalHost && !hasSepoliaDeployment) {
    return "local";
  }
  return "sepolia";
}

export function syncNetworkQueryParam(net: NetworkId): void {
  const url = new URL(window.location.href);
  if (url.searchParams.get("net") !== net) {
    url.searchParams.set("net", net);
    window.history.replaceState(null, "", url.toString());
  }
}

export function getInjectedProvider(): InjectedEthereum | undefined {
  return typeof window !== "undefined" ? window.ethereum : undefined;
}

export interface InjectedConnection {
  eip1193: InjectedEthereum;
  provider: BrowserProvider;
  signer: Signer | null;
  address: string | null;
  chainId: number | null;
}

export async function readInjectedWallet(
  requestAccounts: boolean,
): Promise<InjectedConnection | null> {
  const eip1193 = getInjectedProvider();
  if (!eip1193) return null;

  const method = requestAccounts ? "eth_requestAccounts" : "eth_accounts";
  const accounts = (await eip1193.request({ method })) as string[];
  const chainHex = (await eip1193.request({ method: "eth_chainId" })) as string;
  const chainId = Number.parseInt(chainHex, 16);
  const provider = new BrowserProvider(eip1193);

  if (!accounts || accounts.length === 0) {
    return { eip1193, provider, signer: null, address: null, chainId };
  }

  const signer = await provider.getSigner();
  const address = await signer.getAddress();
  return { eip1193, provider, signer, address, chainId };
}

export async function switchWalletToSepolia(
  eip1193: InjectedEthereum,
): Promise<void> {
  try {
    await eip1193.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: SEPOLIA_CHAIN_HEX }],
    });
  } catch (err: unknown) {
    const code =
      typeof err === "object" && err !== null && "code" in err
        ? (err as { code?: number }).code
        : undefined;
    if (code === 4902) {
      await eip1193.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: SEPOLIA_CHAIN_HEX,
            chainName: "Sepolia Testnet",
            nativeCurrency: { name: "Sepolia ETH", symbol: "ETH", decimals: 18 },
            rpcUrls: ["https://ethereum-sepolia-rpc.publicnode.com"],
            blockExplorerUrls: ["https://sepolia.etherscan.io"],
          },
        ],
      });
      return;
    }
    throw err;
  }
}
