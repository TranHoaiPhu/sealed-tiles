import type { NetworkId } from "../lib/wallet";

interface NotDeployedProps {
  network: NetworkId;
  otherNetworkAvailable: boolean;
  onSwitchNetwork: (net: NetworkId) => void;
}

export function NotDeployed({
  network,
  otherNetworkAvailable,
  onSwitchNetwork,
}: NotDeployedProps) {
  const targetName = network === "local" ? "Local Hardhat (31337)" : "Sepolia (11155111)";
  const deployCmd =
    network === "local"
      ? "npx hardhat deploy --network localhost"
      : "npx hardhat deploy --network sepolia";
  const altNet: NetworkId = network === "local" ? "sepolia" : "local";

  return (
    <section className="panel not-deployed" data-testid="not-deployed">
      <div className="not-deployed-badge">Contract not deployed</div>
      <h2>Sealed Tiles is not deployed on {targetName} yet</h2>
      <p className="muted">
        Deploy the contract from the repository root to populate{" "}
        <code>frontend/src/contracts/SealedTiles.json</code>, or set{" "}
        <code>VITE_SEALED_TILES_ADDRESS</code> in your build environment.
      </p>
      <pre className="code-block">
        <code>{deployCmd}</code>
      </pre>
      {otherNetworkAvailable && (
        <div className="not-deployed-actions">
          <button
            type="button"
            className="btn btn-gold"
            onClick={() => onSwitchNetwork(altNet)}
          >
            Switch to {altNet === "local" ? "Local Hardhat" : "Sepolia"}
          </button>
        </div>
      )}
    </section>
  );
}
