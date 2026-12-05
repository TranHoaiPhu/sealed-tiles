import {
  getAddress,
  type Eip1193Provider,
  type JsonRpcProvider,
  type Provider,
  type Signer,
  type TypedDataDomain,
  type TypedDataField,
} from "ethers";
import { isZeroHandle } from "./format";

export interface PublicDecryptResult {
  clearValues: Record<string, bigint>;
  abiEncodedClearValues: string;
  decryptionProof: string;
}

export interface FhevmClient {
  userDecrypt(
    handles: string[],
    contractAddress: string,
    signer: Signer,
  ): Promise<Record<string, bigint>>;
  publicDecrypt(handles: string[]): Promise<PublicDecryptResult>;
}

interface RawEIP712 {
  domain: TypedDataDomain;
  types: {
    UserDecryptRequestVerification: readonly TypedDataField[];
  };
  message: Record<string, unknown>;
}

interface RawFhevmInstance {
  generateKeypair(): { publicKey: string; privateKey: string };
  createEIP712(
    publicKey: string,
    contractAddresses: string[],
    startTimestamp: number,
    durationDays: number,
  ): RawEIP712;
  userDecrypt(
    handles: Array<{ handle: string; contractAddress: string }>,
    privateKey: string,
    publicKey: string,
    signature: string,
    contractAddresses: string[],
    userAddress: string,
    startTimestamp: number,
    durationDays: number,
  ): Promise<Record<string, unknown>>;
  publicDecrypt(handles: string[]): Promise<{
    clearValues: Record<string, unknown>;
    abiEncodedClearValues: string;
    decryptionProof: string;
  }>;
}

interface CachedAuth {
  publicKey: string;
  privateKey: string;
  signature: string;
  startTimestamp: number;
  durationDays: number;
}

interface RelayerMetadata {
  ACLAddress: `0x${string}`;
  KMSVerifierAddress: `0x${string}`;
  InputVerifierAddress: `0x${string}`;
  chainId: number;
  gatewayChainId: number;
}

const LOCAL_CHAIN_ID = 31337;
const SEPOLIA_CHAIN_ID = 11155111;
const AUTH_DURATION_DAYS = 1;
const AUTH_REFRESH_MARGIN_SEC = 300;

// Session-only in-memory caches (never written to localStorage or sessionStorage).
const instanceCache = new Map<string, Promise<RawFhevmInstance>>();
const authCache = new Map<string, CachedAuth>();
const authInFlight = new Map<string, Promise<CachedAuth>>();
const decryptedCache = new Map<string, bigint>();
let sepoliaSdkInitPromise: Promise<unknown> | null = null;

function authKey(chainId: number, account: string, contractAddress: string): string {
  return `${chainId}:${account.toLowerCase()}:${contractAddress.toLowerCase()}`;
}

function plaintextKey(
  chainId: number,
  account: string,
  contractAddress: string,
  handle: string,
): string {
  return `${chainId}:${account.toLowerCase()}:${contractAddress.toLowerCase()}:${handle.toLowerCase()}`;
}

function isAuthValid(auth: CachedAuth): boolean {
  const now = Math.floor(Date.now() / 1000);
  return now < auth.startTimestamp + auth.durationDays * 86400 - AUTH_REFRESH_MARGIN_SEC;
}

function toBigIntValue(val: unknown): bigint {
  if (typeof val === "bigint") return val;
  if (typeof val === "boolean") return val ? 1n : 0n;
  if (typeof val === "number") return BigInt(val);
  if (typeof val === "string") return BigInt(val);
  throw new Error(`Unexpected decrypted value type: ${typeof val}`);
}

export function hasUserDecryptAuth(
  chainId: number,
  account: string | null | undefined,
  contractAddress: string | null | undefined,
): boolean {
  if (!account || !contractAddress) return false;
  const cached = authCache.get(authKey(chainId, account, contractAddress));
  return cached !== undefined && isAuthValid(cached);
}

export function getCachedClearValue(
  chainId: number,
  account: string,
  contractAddress: string,
  handle: string,
): bigint | undefined {
  if (isZeroHandle(handle)) return undefined;
  return decryptedCache.get(plaintextKey(chainId, account, contractAddress, handle));
}

async function ensureWebSdkInitialized(): Promise<typeof import("@zama-fhe/relayer-sdk/web")> {
  const sdk = await import("@zama-fhe/relayer-sdk/web");
  if (!sepoliaSdkInitPromise) {
    sepoliaSdkInitPromise = sdk.initSDK().catch((err: unknown) => {
      sepoliaSdkInitPromise = null;
      throw err;
    });
  }
  await sepoliaSdkInitPromise;
  return sdk;
}

async function createMockInstance(ethersProvider: Provider): Promise<RawFhevmInstance> {
  // Initialize TKMS web WASM so MockFhevmInstance.generateKeypair() works in browsers.
  await ensureWebSdkInitialized();
  const { MockFhevmInstance, contracts } = await import("@fhevm/mock-utils");
  const rpcProvider = ethersProvider as JsonRpcProvider;
  const md = (await rpcProvider.send("fhevm_relayer_metadata", [])) as RelayerMetadata;
  const kms = await contracts.KMSVerifier.create(rpcProvider, md.KMSVerifierAddress);
  const iv = await contracts.InputVerifier.create(rpcProvider, md.InputVerifierAddress);
  const inst = await MockFhevmInstance.create(
    rpcProvider,
    rpcProvider,
    {
      aclContractAddress: md.ACLAddress,
      chainId: md.chainId,
      gatewayChainId: md.gatewayChainId,
      inputVerifierContractAddress: md.InputVerifierAddress,
      kmsContractAddress: md.KMSVerifierAddress,
      verifyingContractAddressDecryption: kms.gatewayDecryptionAddress,
      verifyingContractAddressInputVerification:
        "0x812b06e1CDCE800494b79fFE4f925A504a9A9810",
    },
    {
      inputVerifierProperties: iv.inputVerifierProperties,
      kmsVerifierProperties: kms.kmsVerifierProperties,
    },
  );
  return inst as unknown as RawFhevmInstance;
}

async function createSepoliaInstance(
  eip1193?: Eip1193Provider,
): Promise<RawFhevmInstance> {
  const sdk = await ensureWebSdkInitialized();

  const injected =
    eip1193 ??
    (typeof window !== "undefined"
      ? (window as Window & { ethereum?: Eip1193Provider }).ethereum
      : undefined);
  if (!injected) {
    throw new Error(
      "Connect an Ethereum wallet on Sepolia before initializing Zama FHEVM.",
    );
  }
  const inst = await sdk.createInstance({
    ...sdk.SepoliaConfig,
    network: injected,
  });
  return inst as unknown as RawFhevmInstance;
}

async function getRawInstance(
  chainId: number,
  ethersProvider: Provider,
  eip1193?: Eip1193Provider,
): Promise<RawFhevmInstance> {
  const key = String(chainId);
  let pending = instanceCache.get(key);
  if (!pending) {
    if (chainId === LOCAL_CHAIN_ID) {
      pending = createMockInstance(ethersProvider);
    } else if (chainId === SEPOLIA_CHAIN_ID) {
      pending = createSepoliaInstance(eip1193);
    } else {
      throw new Error(`Unsupported FHEVM chainId: ${chainId}`);
    }
    pending = pending.catch((err: unknown) => {
      instanceCache.delete(key);
      throw err;
    });
    instanceCache.set(key, pending);
  }
  return pending;
}

async function getOrCreateAuth(
  chainId: number,
  inst: RawFhevmInstance,
  contractAddress: string,
  signer: Signer,
  userAddress: string,
): Promise<CachedAuth> {
  const key = authKey(chainId, userAddress, contractAddress);
  const existing = authCache.get(key);
  if (existing && isAuthValid(existing)) {
    return existing;
  }

  const pending = authInFlight.get(key);
  if (pending) return pending;

  const checksumContract = getAddress(contractAddress);
  const promise = (async (): Promise<CachedAuth> => {
    const kp = inst.generateKeypair();
    const startTimestamp = Math.floor(Date.now() / 1000);
    const eip = inst.createEIP712(
      kp.publicKey,
      [checksumContract],
      startTimestamp,
      AUTH_DURATION_DAYS,
    );
    const signature = await signer.signTypedData(
      eip.domain,
      {
        UserDecryptRequestVerification: [
          ...eip.types.UserDecryptRequestVerification,
        ],
      },
      eip.message,
    );
    const created: CachedAuth = {
      publicKey: kp.publicKey,
      privateKey: kp.privateKey,
      signature,
      startTimestamp,
      durationDays: AUTH_DURATION_DAYS,
    };
    authCache.set(key, created);
    return created;
  })().finally(() => {
    authInFlight.delete(key);
  });

  authInFlight.set(key, promise);
  return promise;
}

export async function getFhevm(
  chainId: number,
  ethersProvider: Provider,
  eip1193?: Eip1193Provider,
): Promise<FhevmClient> {
  const inst = await getRawInstance(chainId, ethersProvider, eip1193);

  return {
    async userDecrypt(
      handles: string[],
      contractAddress: string,
      signer: Signer,
    ): Promise<Record<string, bigint>> {
      const validHandles = handles.filter((h) => !isZeroHandle(h));
      if (validHandles.length === 0) return {};

      const checksumContract = getAddress(contractAddress);
      const userAddress = getAddress(await signer.getAddress());

      // Check session cache first; acquire one-time EIP-712 permit if not yet signed.
      const auth = await getOrCreateAuth(
        chainId,
        inst,
        checksumContract,
        signer,
        userAddress,
      );

      const output: Record<string, bigint> = {};
      const missingLower = new Set<string>();
      const missingOriginals: string[] = [];

      for (const h of validHandles) {
        const lower = h.toLowerCase();
        const cached = decryptedCache.get(
          plaintextKey(chainId, userAddress, checksumContract, lower),
        );
        if (cached !== undefined) {
          output[h] = cached;
        } else if (!missingLower.has(lower)) {
          missingLower.add(lower);
          missingOriginals.push(h);
        }
      }

      if (missingOriginals.length > 0) {
        const rawResult = await inst.userDecrypt(
          missingOriginals.map((h) => ({
            handle: h,
            contractAddress: checksumContract,
          })),
          auth.privateKey,
          auth.publicKey,
          auth.signature,
          [checksumContract],
          userAddress,
          auth.startTimestamp,
          auth.durationDays,
        );

        const normalizedMap = new Map<string, bigint>();
        for (const [k, v] of Object.entries(rawResult)) {
          normalizedMap.set(k.toLowerCase(), toBigIntValue(v));
        }

        for (const h of validHandles) {
          const lower = h.toLowerCase();
          if (output[h] !== undefined) continue;
          const val = normalizedMap.get(lower);
          if (val !== undefined) {
            decryptedCache.set(
              plaintextKey(chainId, userAddress, checksumContract, lower),
              val,
            );
            output[h] = val;
          }
        }
      }

      return output;
    },

    async publicDecrypt(handles: string[]): Promise<PublicDecryptResult> {
      const validHandles = handles.filter((h) => !isZeroHandle(h));
      if (validHandles.length === 0) {
        throw new Error("No decryptable handles available yet.");
      }
      const res = await inst.publicDecrypt(validHandles);
      const clearValues: Record<string, bigint> = {};
      for (const [k, v] of Object.entries(res.clearValues)) {
        const bi = toBigIntValue(v);
        clearValues[k] = bi;
        clearValues[k.toLowerCase()] = bi;
      }
      return {
        clearValues,
        abiEncodedClearValues: res.abiEncodedClearValues,
        decryptionProof: res.decryptionProof,
      };
    },
  };
}
