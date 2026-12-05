import type { DevAccountInfo, NetworkId } from "../lib/wallet";
import { shortAddress } from "../lib/format";

interface HeaderProps {
  network: NetworkId;
  onSelectNetwork: (net: NetworkId) => void;
  account: string | null;
  devAccounts: DevAccountInfo[];
  devAccountIndex: number;
  onSelectDevAccount: (index: number) => void;
  hasInjectedWallet: boolean;
  walletChainId: number | null;
  onConnectWallet: () => void;
  onSwitchToSepolia: () => void;
  onGoHome: () => void;
}

export function Header({
  network,
  onSelectNetwork,
  account,
  devAccounts,
  devAccountIndex,
  onSelectDevAccount,
  hasInjectedWallet,
  walletChainId,
  onConnectWallet,
  onSwitchToSepolia,
  onGoHome,
}: HeaderProps) {
  const wrongSepoliaChain =
    network === "sepolia" &&
    account !== null &&
    walletChainId !== null &&
    walletChainId !== 11155111;

  return (
    <header className="app-header">
      <div className="header-inner">
        <button
          type="button"
          className="brand-button"
          onClick={onGoHome}
          aria-label="Go to Sealed Tiles lobby"
        >
          <span className="brand-emblem" aria-hidden="true">
            <span className="brand-emblem-num">16</span>
          </span>
          <span className="brand-text">
            <span className="brand-title">Sealed Tiles</span>
            <span className="brand-tagline">
              A duel of hidden hands — powered by Zama FHE
            </span>
          </span>
        </button>

        <div className="header-controls">
          <div className="net-toggle" role="group" aria-label="Network selector">
            <button
              type="button"
              data-testid="net-local-btn"
              className={`net-btn ${network === "local" ? "active" : ""}`}
              onClick={() => onSelectNetwork("local")}
            >
              Local
            </button>
            <button
              type="button"
              data-testid="net-sepolia-btn"
              className={`net-btn ${network === "sepolia" ? "active" : ""}`}
              onClick={() => onSelectNetwork("sepolia")}
            >
              Sepolia
            </button>
          </div>

          {network === "local" ? (
            <div className="wallet-box local-wallet">
              <label className="sr-only" htmlFor="dev-account-select">
                Local dev account
              </label>
              <select
                id="dev-account-select"
                data-testid="dev-account-select"
                className="account-select"
                value={devAccountIndex}
                onChange={(e) => onSelectDevAccount(Number(e.target.value))}
              >
                {devAccounts.map((acc) => (
                  <option key={acc.index} value={acc.index}>
                    {acc.label} ({shortAddress(acc.address)})
                  </option>
                ))}
              </select>
              <span className="dev-warning" data-testid="dev-warning">
                Local test accounts — never use on a real network
              </span>
            </div>
          ) : (
            <div className="wallet-box">
              {!hasInjectedWallet ? (
                <span className="wallet-pill warn">No wallet detected</span>
              ) : !account ? (
                <button
                  type="button"
                  data-testid="connect-wallet-btn"
                  className="btn btn-gold btn-sm"
                  onClick={onConnectWallet}
                >
                  Connect wallet
                </button>
              ) : wrongSepoliaChain ? (
                <button
                  type="button"
                  data-testid="switch-sepolia-btn"
                  className="btn btn-danger btn-sm"
                  onClick={onSwitchToSepolia}
                >
                  Switch to Sepolia
                </button>
              ) : (
                <span className="wallet-pill connected" data-testid="connected-account">
                  <span className="status-dot" />
                  {shortAddress(account)}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
