import { useCallback, useEffect, useMemo, useState } from "react";
import { Header } from "./components/Header";
import { Lobby } from "./components/Lobby";
import { NotDeployed } from "./components/NotDeployed";
import { TableView } from "./components/TableView";
import {
  decodeContractError,
  getContractAddress,
  hasSepoliaContractAddress,
} from "./lib/contract";
import {
  getChainIdForNetwork,
  getDevAccounts,
  getInjectedProvider,
  getLocalProvider,
  getLocalSigner,
  getSavedDevAccountIndex,
  readInjectedWallet,
  resolveInitialNetwork,
  saveDevAccountIndex,
  SEPOLIA_CHAIN_ID,
  switchWalletToSepolia,
  syncNetworkQueryParam,
  type InjectedConnection,
  type NetworkId,
} from "./lib/wallet";

function parseGameIdFromHash(hash: string): bigint | null {
  const match = /^#\/game\/(\d+)$/.exec(hash.trim());
  if (!match) return null;
  try {
    const id = BigInt(match[1]);
    return id > 0n ? id : null;
  } catch {
    return null;
  }
}

export function App() {
  const devAccounts = useMemo(() => getDevAccounts(), []);
  const [network, setNetwork] = useState<NetworkId>(() =>
    resolveInitialNetwork(hasSepoliaContractAddress()),
  );
  const [devAccountIndex, setDevAccountIndex] = useState<number>(() =>
    getSavedDevAccountIndex(),
  );
  const [injected, setInjected] = useState<InjectedConnection | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [activeGameId, setActiveGameId] = useState<bigint | null>(() =>
    parseGameIdFromHash(window.location.hash),
  );

  const hasInjectedWallet = getInjectedProvider() !== undefined;

  // Keep hash routing synchronized.
  useEffect(() => {
    const onHashChange = () => {
      setActiveGameId(parseGameIdFromHash(window.location.hash));
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  // Keep `?net=` query param aligned with active network.
  useEffect(() => {
    syncNetworkQueryParam(network);
  }, [network]);

  // Auto-read already-authorized injected wallet state and listen to account/chain changes.
  useEffect(() => {
    const eip1193 = getInjectedProvider();
    if (!eip1193) return;

    let cancelled = false;
    const sync = () => {
      void readInjectedWallet(false)
        .then((conn) => {
          if (!cancelled) setInjected(conn);
        })
        .catch(() => {
          // Silent probe failure is safe to ignore.
        });
    };

    sync();
    const handleChanged = () => sync();
    eip1193.on?.("accountsChanged", handleChanged);
    eip1193.on?.("chainChanged", handleChanged);

    return () => {
      cancelled = true;
      eip1193.removeListener?.("accountsChanged", handleChanged);
      eip1193.removeListener?.("chainChanged", handleChanged);
    };
  }, []);

  const handleSelectNetwork = useCallback((next: NetworkId) => {
    setWalletError(null);
    setNetwork(next);
    if (window.location.hash && window.location.hash !== "#/") {
      window.location.hash = "#/";
    }
  }, []);

  const handleSelectDevAccount = useCallback((index: number) => {
    saveDevAccountIndex(index);
    setDevAccountIndex(index);
  }, []);

  const handleConnectWallet = useCallback(async () => {
    setWalletError(null);
    try {
      const conn = await readInjectedWallet(true);
      setInjected(conn);
      if (conn && conn.chainId !== SEPOLIA_CHAIN_ID) {
        await switchWalletToSepolia(conn.eip1193);
        const refreshed = await readInjectedWallet(false);
        setInjected(refreshed);
      }
    } catch (err) {
      setWalletError(decodeContractError(err));
    }
  }, []);

  const handleSwitchToSepolia = useCallback(async () => {
    setWalletError(null);
    const eip1193 = getInjectedProvider();
    if (!eip1193) return;
    try {
      await switchWalletToSepolia(eip1193);
      const refreshed = await readInjectedWallet(false);
      setInjected(refreshed);
    } catch (err) {
      setWalletError(decodeContractError(err));
    }
  }, []);

  const openGame = useCallback((id: bigint) => {
    window.location.hash = `#/game/${id.toString()}`;
  }, []);

  const goHome = useCallback(() => {
    window.location.hash = "#/";
  }, []);

  const chainId = getChainIdForNetwork(network);
  const contractAddress = getContractAddress(chainId);
  const otherChainId = getChainIdForNetwork(
    network === "local" ? "sepolia" : "local",
  );
  const otherNetworkAvailable = getContractAddress(otherChainId) !== null;

  const localProvider = useMemo(
    () => (network === "local" ? getLocalProvider() : null),
    [network],
  );
  const localSigner = useMemo(
    () => (network === "local" ? getLocalSigner(devAccountIndex) : null),
    [network, devAccountIndex],
  );
  const localAddress =
    devAccounts.find((a) => a.index === devAccountIndex)?.address ??
    devAccounts[0].address;

  const isSepoliaCorrectChain =
    network === "sepolia" && injected?.chainId === SEPOLIA_CHAIN_ID;

  const provider =
    network === "local"
      ? localProvider
      : isSepoliaCorrectChain
        ? (injected?.provider ?? null)
        : null;
  const signer =
    network === "local"
      ? localSigner
      : isSepoliaCorrectChain
        ? (injected?.signer ?? null)
        : null;
  const account = network === "local" ? localAddress : (injected?.address ?? null);
  const canTransact =
    network === "local"
      ? localSigner !== null
      : isSepoliaCorrectChain && injected?.signer !== null;

  return (
    <div className="app-shell">
      <Header
        network={network}
        onSelectNetwork={handleSelectNetwork}
        account={account}
        devAccounts={devAccounts}
        devAccountIndex={devAccountIndex}
        onSelectDevAccount={handleSelectDevAccount}
        hasInjectedWallet={hasInjectedWallet}
        walletChainId={injected?.chainId ?? null}
        onConnectWallet={() => void handleConnectWallet()}
        onSwitchToSepolia={() => void handleSwitchToSepolia()}
        onGoHome={goHome}
      />

      <main className="app-main">
        {walletError && (
          <div className="alert alert-error" role="alert">
            <span>{walletError}</span>
            <button
              type="button"
              className="alert-dismiss"
              onClick={() => setWalletError(null)}
              aria-label="Dismiss error"
            >
              ×
            </button>
          </div>
        )}

        {network === "sepolia" && contractAddress && !isSepoliaCorrectChain && (
          <section className="panel wallet-prompt-banner">
            {!hasInjectedWallet ? (
              <p>
                No injected Ethereum wallet found. Install MetaMask to play on Sepolia,
                or switch to <strong>Local</strong> mode in the header.
              </p>
            ) : !injected?.address ? (
              <div className="wallet-prompt-row">
                <span>Connect your Ethereum wallet on Sepolia to play Sealed Tiles.</span>
                <button
                  type="button"
                  className="btn btn-gold"
                  onClick={() => void handleConnectWallet()}
                >
                  Connect wallet
                </button>
              </div>
            ) : (
              <div className="wallet-prompt-row">
                <span>
                  Your wallet is on chain {injected.chainId}. Switch to Sepolia
                  (11155111) to play.
                </span>
                <button
                  type="button"
                  className="btn btn-gold"
                  onClick={() => void handleSwitchToSepolia()}
                >
                  Switch to Sepolia
                </button>
              </div>
            )}
          </section>
        )}

        {!contractAddress ? (
          <NotDeployed
            network={network}
            otherNetworkAvailable={otherNetworkAvailable}
            onSwitchNetwork={handleSelectNetwork}
          />
        ) : activeGameId !== null ? (
          <TableView
            gameId={activeGameId}
            chainId={chainId}
            network={network}
            provider={provider}
            signer={signer}
            eip1193={network === "sepolia" ? injected?.eip1193 : undefined}
            account={account}
            contractAddress={contractAddress}
            canTransact={canTransact}
            onBack={goHome}
          />
        ) : (
          <Lobby
            provider={provider}
            signer={signer}
            account={account}
            contractAddress={contractAddress}
            canTransact={canTransact}
            onOpenGame={openGame}
          />
        )}
      </main>
    </div>
  );
}
