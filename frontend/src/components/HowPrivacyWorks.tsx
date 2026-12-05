import { useState } from "react";

export function HowPrivacyWorks() {
  const [open, setOpen] = useState(false);

  return (
    <section className="panel privacy-panel">
      <button
        type="button"
        className="privacy-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="privacy-toggle-left">
          <span className="lock-chip" aria-hidden="true">
            🔒
          </span>
          <span>What stays secret?</span>
        </span>
        <span className={`chevron ${open ? "open" : ""}`} aria-hidden="true">
          ▾
        </span>
      </button>

      {open && (
        <div className="privacy-body">
          <div className="privacy-grid">
            <div className="privacy-item">
              <h4>Encrypted onchain deal</h4>
              <p>
                Joining a table deals 5 tiles (1–16) to each player using onchain FHE
                randomness (<code>FHE.randEuint8</code>). Not even validators or the
                contract learn the values — only each tile&apos;s owner receives ACL
                decrypt rights.
              </p>
            </div>
            <div className="privacy-item">
              <h4>Zero second-mover advantage</h4>
              <p>
                When you play a tile with <code>playTile(gameId, slot)</code>, only the
                slot index (1–5) is public. The tile value on the table stays an FHE
                ciphertext, so committing first or second leaks nothing.
              </p>
            </div>
            <div className="privacy-item">
              <h4>Private running scores</h4>
              <p>
                Each round&apos;s comparison runs under FHE. Your running score is
                decryptable only by you, while each round outcome (You / Opponent / Tie)
                is decryptable only by the two players.
              </p>
            </div>
            <div className="privacy-item">
              <h4>Verifiable public reveal</h4>
              <p>
                After round 5, all 12 handles (both final scores and both 5-tile hands)
                become publicly decryptable. Anyone submits the KMS decryption proof to{" "}
                <code>settle()</code>, verified onchain by <code>FHE.checkSignatures</code>.
              </p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
