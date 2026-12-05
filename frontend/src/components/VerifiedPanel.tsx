import { ROUNDS, type GameData } from "../lib/contract";
import { explorerTxUrl, shortAddress } from "../lib/format";

interface VerifiedPanelProps {
  game: GameData;
  chainId: number;
  settleTxHash: string | null;
}

export function VerifiedPanel({
  game,
  chainId,
  settleTxHash,
}: VerifiedPanelProps) {
  const txUrl = settleTxHash ? explorerTxUrl(chainId, settleTxHash) : null;

  return (
    <section className="panel verified-panel" data-testid="verified-panel">
      <div className="verified-header">
        <span className="verified-badge">✓ Verified onchain</span>
        {settleTxHash && (
          <span className="verified-tx">
            Settle tx:{" "}
            {txUrl ? (
              <a
                href={txUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="tx-link"
              >
                {shortAddress(settleTxHash)} ↗
              </a>
            ) : (
              <code>{shortAddress(settleTxHash)}</code>
            )}
          </span>
        )}
      </div>

      {game.forfeit ? (
        <p className="muted">
          This match ended by timeout claim via <code>claimTimeout()</code> after an
          opponent stalled past the move deadline. Because the game ended early, hidden
          hands were not publicly decrypted.
        </p>
      ) : (
        <>
          <p className="muted">
            All 12 encrypted handles (both scores and both 5-tile hands) were publicly
            decrypted by the Zama KMS and cryptographically verified onchain by{" "}
            <code>FHE.checkSignatures</code> during <code>settle()</code>. Anyone can
            audit every round against the clear deal below.
          </p>

          <div className="audit-table-wrap">
            <table className="audit-table">
              <thead>
                <tr>
                  <th>Round</th>
                  <th>Pts</th>
                  <th>Host ({shortAddress(game.host)})</th>
                  <th>Guest ({shortAddress(game.guest)})</th>
                  <th>Winner</th>
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: ROUNDS }, (_, r) => {
                  const hSlot = game.slotPlayed[0][r];
                  const gSlot = game.slotPlayed[1][r];
                  const hVal = game.clearHand[0][hSlot];
                  const gVal = game.clearHand[1][gSlot];
                  const winnerLabel =
                    hVal > gVal ? "Host" : gVal > hVal ? "Guest" : "Tie";

                  return (
                    <tr key={r}>
                      <td>R{r + 1}</td>
                      <td>{r + 1}</td>
                      <td>
                        <strong>{hVal}</strong>{" "}
                        <span className="muted">(slot #{hSlot + 1})</span>
                      </td>
                      <td>
                        <strong>{gVal}</strong>{" "}
                        <span className="muted">(slot #{gSlot + 1})</span>
                      </td>
                      <td className={`audit-winner-${winnerLabel.toLowerCase()}`}>
                        {winnerLabel}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
