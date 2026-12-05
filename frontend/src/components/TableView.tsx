import { useCallback, useEffect, useRef, useState } from "react";
import type { Eip1193Provider, Provider, Signer } from "ethers";
import {
  createSealedTilesContract,
  decodeContractError,
  fetchGame,
  fetchSettleTxHash,
  GameStatus,
  getSlotPlayedRound,
  HAND_SIZE,
  isSlotUsed,
  ROUNDS,
  STATUS_LABELS,
  type GameData,
} from "../lib/contract";
import {
  getCachedClearValue,
  getFhevm,
  hasUserDecryptAuth,
} from "../lib/fhevm";
import {
  formatCountdown,
  isZeroAddress,
  isZeroHandle,
  sameAddress,
  shortAddress,
} from "../lib/format";
import type { NetworkId } from "../lib/wallet";
import { HowPrivacyWorks } from "./HowPrivacyWorks";
import { RoundTrack } from "./RoundTrack";
import { Tile } from "./Tile";
import { VerifiedPanel } from "./VerifiedPanel";

interface TableViewProps {
  gameId: bigint;
  chainId: number;
  network: NetworkId;
  provider: Provider | null;
  signer: Signer | null;
  eip1193?: Eip1193Provider;
  account: string | null;
  contractAddress: string;
  canTransact: boolean;
  onBack: () => void;
}

const EMPTY_FIVE: (number | null)[] = [null, null, null, null, null];

export function TableView({
  gameId,
  chainId,
  network,
  provider,
  signer,
  eip1193,
  account,
  contractAddress,
  canTransact,
  onBack,
}: TableViewProps) {
  const [game, setGame] = useState<GameData | null>(null);
  const [loading, setLoading] = useState(true);
  const [moveTimeoutSec, setMoveTimeoutSec] = useState<number | null>(null);
  const [clockOffsetSec, setClockOffsetSec] = useState(0);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const [settleTxHash, setSettleTxHash] = useState<string | null>(null);

  const [myHand, setMyHand] = useState<(number | null)[]>(EMPTY_FIVE);
  const [myScore, setMyScore] = useState<number | null>(null);
  const [roundOutcomes, setRoundOutcomes] = useState<(number | null)[]>(EMPTY_FIVE);
  const [unsealed, setUnsealed] = useState(false);

  const [selectedSlot, setSelectedSlot] = useState<number | null>(null);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const pollBusyRef = useRef(false);
  const decryptBusyRef = useRef(false);

  // Reset per-account / per-game decrypted view state when switching table or wallet.
  useEffect(() => {
    setMyHand([...EMPTY_FIVE]);
    setMyScore(null);
    setRoundOutcomes([...EMPTY_FIVE]);
    setUnsealed(false);
    setSelectedSlot(null);
    setErrorMsg(null);
    setSettleTxHash(null);
  }, [gameId, account, contractAddress, chainId]);

  const decryptSecretsForGame = useCallback(
    async (snapshot: GameData, interactive: boolean) => {
      if (!provider || !signer || !account || !canTransact) return;
      if (
        snapshot.status !== GameStatus.Active &&
        snapshot.status !== GameStatus.Revealing &&
        !(snapshot.status === GameStatus.Finished && snapshot.forfeit)
      ) {
        return;
      }

      const seat: 0 | 1 | null = sameAddress(account, snapshot.host)
        ? 0
        : sameAddress(account, snapshot.guest)
          ? 1
          : null;
      if (seat === null) return;

      const hasSessionPermit = hasUserDecryptAuth(chainId, account, contractAddress);
      if (!interactive && !hasSessionPermit) {
        return;
      }
      if (decryptBusyRef.current) return;
      decryptBusyRef.current = true;

      try {
        const readContract = createSealedTilesContract(contractAddress, provider);
        const [handTuple, scoreHandle, ...outcomeHandles] = await Promise.all([
          readContract.getHand(snapshot.id, account) as Promise<string[]>,
          readContract.getScore(snapshot.id, account) as Promise<string>,
          ...Array.from(
            { length: snapshot.round },
            (_, r) => readContract.getRoundOutcome(snapshot.id, r) as Promise<string>,
          ),
        ]);

        const handHandles = Array.from(handTuple, String);
        const allHandles = [...handHandles, String(scoreHandle), ...outcomeHandles.map(String)];
        const nonZero = allHandles.filter((h) => !isZeroHandle(h));
        if (nonZero.length === 0) return;

        // Check if every handle is already decrypted in memory.
        const allCached = nonZero.every(
          (h) => getCachedClearValue(chainId, account, contractAddress, h) !== undefined,
        );

        let clearMap: Record<string, bigint>;
        if (allCached) {
          clearMap = {};
          for (const h of nonZero) {
            clearMap[h] = getCachedClearValue(chainId, account, contractAddress, h)!;
          }
        } else {
          if (interactive) {
            setBusyLabel(
              hasSessionPermit ? "Decrypting…" : "Signing permit & decrypting…",
            );
          }
          const fhevm = await getFhevm(chainId, provider, eip1193);
          clearMap = await fhevm.userDecrypt(nonZero, contractAddress, signer);
        }

        const nextHand = handHandles.map((h) =>
          !isZeroHandle(h) && clearMap[h] !== undefined ? Number(clearMap[h]) : null,
        );
        const nextScore =
          !isZeroHandle(scoreHandle) && clearMap[scoreHandle] !== undefined
            ? Number(clearMap[scoreHandle])
            : null;
        const nextOutcomes = Array.from({ length: ROUNDS }, (_, r) => {
          const h = outcomeHandles[r];
          if (!h || isZeroHandle(h)) return null;
          return clearMap[h] !== undefined ? Number(clearMap[h]) : null;
        });

        setMyHand(nextHand);
        setMyScore(nextScore);
        setRoundOutcomes(nextOutcomes);
        if (nextHand.some((v) => v !== null)) {
          setUnsealed(true);
        }
        if (interactive) setErrorMsg(null);
      } catch (err) {
        if (interactive) {
          setErrorMsg(decodeContractError(err));
        }
      } finally {
        if (interactive) setBusyLabel(null);
        decryptBusyRef.current = false;
      }
    },
    [provider, signer, account, canTransact, chainId, contractAddress, eip1193],
  );

  const loadGameState = useCallback(async () => {
    if (!provider || pollBusyRef.current) return;
    pollBusyRef.current = true;
    try {
      const readContract = createSealedTilesContract(contractAddress, provider);
      const [snapshot, timeoutVal, latestBlock] = await Promise.all([
        fetchGame(readContract, gameId),
        moveTimeoutSec === null
          ? (readContract.moveTimeout() as Promise<bigint>)
          : Promise.resolve(null),
        provider.getBlock("latest"),
      ]);

      setGame(snapshot);
      if (timeoutVal !== null) {
        setMoveTimeoutSec(Number(timeoutVal));
      }
      if (latestBlock) {
        const localNow = Math.floor(Date.now() / 1000);
        setClockOffsetSec(Number(latestBlock.timestamp) - localNow);
      }
      if (snapshot.status === GameStatus.Finished && settleTxHash === null) {
        void fetchSettleTxHash(readContract, gameId).then((hash) => {
          if (hash) setSettleTxHash(hash);
        });
      }
      setLoading(false);

      // Automatically refresh decrypted score & round outcomes once session is unsealed.
      if (
        snapshot.status === GameStatus.Active ||
        snapshot.status === GameStatus.Revealing
      ) {
        void decryptSecretsForGame(snapshot, false);
      }
    } catch (err) {
      setErrorMsg(decodeContractError(err));
      setLoading(false);
    } finally {
      pollBusyRef.current = false;
    }
  }, [
    provider,
    contractAddress,
    gameId,
    moveTimeoutSec,
    settleTxHash,
    decryptSecretsForGame,
  ]);

  useEffect(() => {
    setLoading(true);
    void loadGameState();

    const intervalId = window.setInterval(() => {
      void loadGameState();
    }, 3000);

    let lastBlockRefresh = 0;
    const onBlock = () => {
      const now = Date.now();
      if (now - lastBlockRefresh >= 1500) {
        lastBlockRefresh = now;
        void loadGameState();
      }
    };
    if (provider) {
      provider.on("block", onBlock);
    }

    return () => {
      window.clearInterval(intervalId);
      if (provider) {
        provider.off("block", onBlock);
      }
    };
  }, [loadGameState, provider]);

  // 1-second local tick for timeout countdown display.
  useEffect(() => {
    if (!game || game.status !== GameStatus.Active) return;
    const id = window.setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [game]);

  const mySeat: 0 | 1 | null =
    game && account
      ? sameAddress(account, game.host)
        ? 0
        : game.status !== GameStatus.Open && sameAddress(account, game.guest)
          ? 1
          : null
      : null;

  const topSeat: 0 | 1 = mySeat === 0 ? 1 : mySeat === 1 ? 0 : 1;
  const bottomSeat: 0 | 1 = mySeat === 0 ? 0 : mySeat === 1 ? 1 : 0;

  async function handleJoin() {
    if (!signer || !canTransact) {
      setErrorMsg("Connect a wallet on this network to join.");
      return;
    }
    setErrorMsg(null);
    setBusyLabel("Dealing encrypted hands — Waiting for tx…");
    try {
      const contract = createSealedTilesContract(contractAddress, signer);
      const tx = await contract.joinGame(gameId);
      await tx.wait();
      await loadGameState();
    } catch (err) {
      setErrorMsg(decodeContractError(err));
    } finally {
      setBusyLabel(null);
    }
  }

  async function handleCancel() {
    if (!signer || !canTransact) return;
    setErrorMsg(null);
    setBusyLabel("Cancelling table — Waiting for tx…");
    try {
      const contract = createSealedTilesContract(contractAddress, signer);
      const tx = await contract.cancelGame(gameId);
      await tx.wait();
      await loadGameState();
    } catch (err) {
      setErrorMsg(decodeContractError(err));
    } finally {
      setBusyLabel(null);
    }
  }

  async function handleCommitTile() {
    if (!signer || !canTransact || selectedSlot === null || !game) return;
    setErrorMsg(null);
    setBusyLabel("Committing sealed tile — Waiting for tx…");
    try {
      const contract = createSealedTilesContract(contractAddress, signer);
      const tx = await contract.playTile(gameId, selectedSlot);
      await tx.wait();
      setSelectedSlot(null);
      await loadGameState();
    } catch (err) {
      setErrorMsg(decodeContractError(err));
    } finally {
      setBusyLabel(null);
    }
  }

  async function handleRevealAndSettle() {
    if (!provider || !signer || !canTransact) {
      setErrorMsg("Connect a wallet on this network to settle this table.");
      return;
    }
    setErrorMsg(null);
    setBusyLabel("Decrypting…");
    try {
      const readContract = createSealedTilesContract(contractAddress, provider);
      const handles = Array.from(
        (await readContract.revealHandles(gameId)) as string[],
        String,
      );
      const fhevm = await getFhevm(chainId, provider, eip1193);
      const decrypted = await fhevm.publicDecrypt(handles);

      setBusyLabel("Verifying KMS proof onchain — Waiting for tx…");
      const writeContract = createSealedTilesContract(contractAddress, signer);
      const tx = await writeContract.settle(
        gameId,
        decrypted.abiEncodedClearValues,
        decrypted.decryptionProof,
      );
      const receipt = await tx.wait();
      if (receipt?.hash) {
        setSettleTxHash(receipt.hash);
      }
      await loadGameState();
    } catch (err) {
      setErrorMsg(decodeContractError(err));
    } finally {
      setBusyLabel(null);
    }
  }

  async function handleClaimTimeout() {
    if (!signer || !canTransact) return;
    setErrorMsg(null);
    setBusyLabel("Claiming timeout win — Waiting for tx…");
    try {
      const contract = createSealedTilesContract(contractAddress, signer);
      const tx = await contract.claimTimeout(gameId);
      const receipt = await tx.wait();
      if (receipt?.hash) {
        setSettleTxHash(receipt.hash);
      }
      await loadGameState();
    } catch (err) {
      setErrorMsg(decodeContractError(err));
    } finally {
      setBusyLabel(null);
    }
  }

  async function handleCopyInvite() {
    const url = `${window.location.origin}${window.location.pathname}?net=${network}#/game/${gameId.toString()}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedInvite(true);
    } catch {
      const el = document.createElement("textarea");
      el.value = url;
      document.body.appendChild(el);
      el.select();
      document.execCommand("copy");
      document.body.removeChild(el);
      setCopiedInvite(true);
    }
    window.setTimeout(() => setCopiedInvite(false), 2000);
  }

  if (loading && !game) {
    return (
      <section className="panel table-loading">
        <span className="spinner" aria-hidden="true" />
        <span>Loading table #{gameId.toString()}…</span>
      </section>
    );
  }

  if (!game) {
    return (
      <section className="panel table-loading">
        <p>{errorMsg ?? `Table #${gameId.toString()} could not be loaded.`}</p>
        <button type="button" className="btn btn-outline" onClick={onBack}>
          ← Back to lobby
        </button>
      </section>
    );
  }

  const isHost = sameAddress(account, game.host);
  const canJoinOpen =
    game.status === GameStatus.Open &&
    canTransact &&
    account !== null &&
    !isHost &&
    (isZeroAddress(game.guest) || sameAddress(account, game.guest));

  const isClearRevealed = game.status === GameStatus.Finished && !game.forfeit;
  const currentRoundDisplay = Math.min(game.round + 1, ROUNDS);
  const myCommitted = mySeat !== null ? game.committed[mySeat] : false;
  const oppCommitted = mySeat !== null ? game.committed[1 - mySeat] : false;

  // Timeout state
  const showTimeoutBox =
    game.status === GameStatus.Active &&
    mySeat !== null &&
    myCommitted &&
    !oppCommitted &&
    moveTimeoutSec !== null;
  const chainNowSec = nowSec + clockOffsetSec;
  const timeoutDeadline =
    moveTimeoutSec !== null ? game.lastActionAt + moveTimeoutSec : 0;
  const remainingTimeoutSec = timeoutDeadline - chainNowSec;
  const timeoutClaimable = showTimeoutBox && remainingTimeoutSec < 0;

  // Status banner copy & tone
  let bannerText = "";
  let bannerTone = "neutral";
  if (game.status === GameStatus.Open) {
    if (isHost) {
      bannerText = isZeroAddress(game.guest)
        ? "Waiting for an opponent to join — share the invite link below."
        : `Waiting for invited player ${shortAddress(game.guest)} to join…`;
    } else if (canJoinOpen) {
      bannerText = "Open seat available — join now to deal encrypted hands onchain.";
      bannerTone = "action";
    } else {
      bannerText = `Private table reserved for ${shortAddress(game.guest)}.`;
    }
  } else if (game.status === GameStatus.Active) {
    if (mySeat === null) {
      bannerText = `Round ${currentRoundDisplay} of ${ROUNDS} (worth ${currentRoundDisplay} pts) — Spectator view`;
    } else if (!unsealed) {
      bannerText = `Round ${currentRoundDisplay} of ${ROUNDS} — Unseal your hand (one-time signature) to view your tiles.`;
      bannerTone = "action";
    } else if (!myCommitted) {
      bannerText = `Round ${currentRoundDisplay} of ${ROUNDS} (worth ${currentRoundDisplay} ${currentRoundDisplay === 1 ? "pt" : "pts"}) — Your move! Pick a tile and commit.`;
      bannerTone = "action";
    } else {
      bannerText = `Round ${currentRoundDisplay} of ${ROUNDS} — Your tile is locked in. Waiting for opponent's move…`;
      bannerTone = "waiting";
    }
  } else if (game.status === GameStatus.Revealing) {
    bannerText =
      "All 5 rounds played! The 12 ciphertexts are now publicly decryptable — click Reveal & settle to verify and finalize onchain.";
    bannerTone = "reveal";
  } else if (game.status === GameStatus.Finished) {
    bannerTone = "finished";
    const isTie = isZeroAddress(game.winner);
    const iWon = mySeat !== null && sameAddress(game.winner, account);
    const scorePair =
      mySeat !== null
        ? `${game.clearScore[mySeat]} – ${game.clearScore[1 - mySeat]}`
        : `${game.clearScore[0]} – ${game.clearScore[1]}`;

    if (game.forfeit) {
      if (mySeat === null) {
        bannerText = `Match Finished — ${sameAddress(game.winner, game.host) ? "Host" : "Guest"} won by forfeit`;
      } else {
        bannerText = iWon
          ? "Victory by forfeit! Opponent timed out."
          : "Defeat — Opponent claimed a timeout win.";
      }
    } else if (isTie) {
      bannerText = `Match Finished — Draw (${scorePair})`;
    } else if (mySeat !== null) {
      bannerText = iWon
        ? `Victory! You won (${scorePair})`
        : `Match Finished — Opponent won (${scorePair})`;
    } else {
      const winnerRole = sameAddress(game.winner, game.host) ? "Host" : "Guest";
      bannerText = `Match Finished — ${winnerRole} won (${scorePair})`;
    }
  } else if (game.status === GameStatus.Cancelled) {
    bannerText = "This table was cancelled by the host.";
  }

  // Score displays
  const topScoreDisplay = isClearRevealed
    ? String(game.clearScore[topSeat])
    : game.status === GameStatus.Open || game.status === GameStatus.Cancelled
      ? "—"
      : "🔒";

  const bottomScoreDisplay = isClearRevealed
    ? String(game.clearScore[bottomSeat])
    : mySeat !== null
      ? myScore !== null
        ? String(myScore)
        : game.status === GameStatus.Open || game.status === GameStatus.Cancelled
          ? "—"
          : "🔒"
      : game.status === GameStatus.Open || game.status === GameStatus.Cancelled
        ? "—"
        : "🔒";

  const topPlayerAddress = topSeat === 0 ? game.host : game.guest;
  const bottomPlayerAddress = bottomSeat === 0 ? game.host : game.guest;

  const canSelectMyTile =
    game.status === GameStatus.Active &&
    mySeat !== null &&
    unsealed &&
    !myCommitted &&
    busyLabel === null &&
    canTransact;

  const canCommitNow =
    canSelectMyTile &&
    selectedSlot !== null &&
    !isSlotUsed(game, mySeat, selectedSlot);

  const needsUnseal =
    mySeat !== null &&
    !unsealed &&
    canTransact &&
    (game.status === GameStatus.Active || game.status === GameStatus.Revealing);

  return (
    <div className="table-layout">
      <div className="table-topbar">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onBack}>
          ← Back to lobby
        </button>

        <div className="table-meta">
          <span className="table-id-pill" data-testid="table-id">
            Table #{game.id.toString()}
          </span>
          <span
            data-testid="table-status"
            className={`status-badge status-${STATUS_LABELS[game.status].toLowerCase()}`}
          >
            {STATUS_LABELS[game.status]}
          </span>
        </div>

        <div className="table-top-actions">
          <button
            type="button"
            data-testid="copy-invite-btn"
            className="btn btn-outline btn-sm"
            onClick={() => void handleCopyInvite()}
          >
            {copiedInvite ? "Copied!" : "Copy invite link"}
          </button>
          {game.status === GameStatus.Open && isHost && canTransact && (
            <button
              type="button"
              data-testid="cancel-game-btn"
              className="btn btn-danger btn-sm"
              disabled={busyLabel !== null}
              onClick={() => void handleCancel()}
            >
              Cancel table
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="alert alert-error" role="alert" data-testid="table-error">
          <span>{errorMsg}</span>
          <button
            type="button"
            className="alert-dismiss"
            onClick={() => setErrorMsg(null)}
            aria-label="Dismiss error"
          >
            ×
          </button>
        </div>
      )}

      {busyLabel && (
        <div className="alert alert-busy" role="status" data-testid="table-busy">
          <span className="spinner" aria-hidden="true" />
          <span>{busyLabel}</span>
        </div>
      )}

      <div
        className={`status-banner tone-${bannerTone}`}
        data-testid={
          game.status === GameStatus.Finished ? "finished-banner" : "status-banner"
        }
      >
        <div className="status-banner-text">{bannerText}</div>

        {canJoinOpen && (
          <button
            type="button"
            data-testid="join-table-btn"
            className="btn btn-gold"
            disabled={busyLabel !== null}
            onClick={() => void handleJoin()}
          >
            Join table &amp; deal hands
          </button>
        )}

        {game.status === GameStatus.Revealing && (
          <button
            type="button"
            data-testid="reveal-settle-btn"
            className="btn btn-gold btn-lg"
            disabled={!canTransact || busyLabel !== null}
            onClick={() => void handleRevealAndSettle()}
          >
            Reveal &amp; settle
          </button>
        )}
      </div>

      {showTimeoutBox && (
        <div className="timeout-bar" data-testid="timeout-bar">
          {timeoutClaimable ? (
            <>
              <span>Opponent move timeout elapsed. You can claim a forfeit victory.</span>
              <button
                type="button"
                data-testid="claim-timeout-btn"
                className="btn btn-gold btn-sm"
                disabled={busyLabel !== null}
                onClick={() => void handleClaimTimeout()}
              >
                Claim timeout win
              </button>
            </>
          ) : (
            <span>
              Opponent timeout window:{" "}
              <strong>{formatCountdown(remainingTimeoutSec)}</strong> remaining before
              forfeit can be claimed.
            </span>
          )}
        </div>
      )}

      <section className="felt-table">
        {/* Opponent / Top Player Row */}
        <div className="seat-zone opponent-zone">
          <div className="seat-header">
            <div className="seat-identity">
              <span className="seat-role">
                {mySeat !== null ? "Opponent" : "Guest"}
              </span>
              <span className="seat-addr">
                {game.status === GameStatus.Open && isZeroAddress(topPlayerAddress)
                  ? "Waiting for player…"
                  : shortAddress(topPlayerAddress)}
              </span>
              {game.status === GameStatus.Active && game.committed[topSeat] && (
                <span className="commit-pill">Committed</span>
              )}
            </div>
            <div className="score-box" data-testid="opponent-score">
              <span className="score-label">Score</span>
              <span className="score-val">{topScoreDisplay}</span>
            </div>
          </div>

          <div className="hand-grid" data-testid="opponent-hand">
            {Array.from({ length: HAND_SIZE }, (_, slot) => {
              const empty =
                game.status === GameStatus.Open || game.status === GameStatus.Cancelled;
              const usedRound = empty ? null : getSlotPlayedRound(game, topSeat, slot);
              const isCommittedCurrent =
                game.status === GameStatus.Active &&
                game.committed[topSeat] &&
                usedRound === game.round + 1;
              const value = isClearRevealed ? game.clearHand[topSeat][slot] : null;

              return (
                <Tile
                  key={slot}
                  slot={slot}
                  value={value}
                  empty={empty}
                  usedRound={usedRound}
                  isCommittedCurrent={isCommittedCurrent}
                  testId={`opponent-tile-${slot}`}
                />
              );
            })}
          </div>
        </div>

        {/* Center Round Track */}
        <div className="center-felt">
          <RoundTrack game={game} mySeat={mySeat} roundOutcomes={roundOutcomes} />
        </div>

        {/* Player / Bottom Row */}
        <div className="seat-zone player-zone">
          <div className="seat-header">
            <div className="seat-identity">
              <span className="seat-role">
                {mySeat !== null ? "Your Hand" : "Host"}
              </span>
              <span className="seat-addr">
                {shortAddress(bottomPlayerAddress)}
                {mySeat !== null ? " (You)" : ""}
              </span>
              {game.status === GameStatus.Active && game.committed[bottomSeat] && (
                <span className="commit-pill own">Committed</span>
              )}
            </div>
            <div className="score-box own" data-testid="my-score">
              <span className="score-label">
                {mySeat !== null ? "Your Score" : "Score"}
              </span>
              <span className="score-val">{bottomScoreDisplay}</span>
            </div>
          </div>

          <div className="hand-grid" data-testid="my-hand">
            {Array.from({ length: HAND_SIZE }, (_, slot) => {
              const empty =
                game.status === GameStatus.Open || game.status === GameStatus.Cancelled;
              const usedRound = empty
                ? null
                : getSlotPlayedRound(game, bottomSeat, slot);
              const isCommittedCurrent =
                game.status === GameStatus.Active &&
                game.committed[bottomSeat] &&
                usedRound === game.round + 1;
              const value = isClearRevealed
                ? game.clearHand[bottomSeat][slot]
                : mySeat !== null
                  ? myHand[slot]
                  : null;
              const tileInteractive =
                canSelectMyTile && !isSlotUsed(game, bottomSeat, slot);

              return (
                <Tile
                  key={slot}
                  slot={slot}
                  value={value}
                  empty={empty}
                  usedRound={usedRound}
                  isCommittedCurrent={isCommittedCurrent}
                  selected={selectedSlot === slot}
                  interactive={tileInteractive}
                  onSelect={() =>
                    setSelectedSlot((prev) => (prev === slot ? null : slot))
                  }
                  testId={`my-tile-${slot}`}
                />
              );
            })}
          </div>

          <div className="hand-action-bar">
            {needsUnseal && (
              <div className="unseal-prompt">
                <button
                  type="button"
                  data-testid="unseal-hand-btn"
                  className="btn btn-gold btn-lg"
                  disabled={busyLabel !== null}
                  onClick={() => void decryptSecretsForGame(game, true)}
                >
                  Unseal my hand
                </button>
                <span className="muted small">
                  One-time EIP-712 session signature — decrypts your tiles, score, and
                  round outcomes.
                </span>
              </div>
            )}

            {game.status === GameStatus.Active && mySeat !== null && unsealed && (
              <div className="commit-bar">
                <span className="muted small">
                  {myCommitted
                    ? "Tile committed for this round — waiting on opponent."
                    : selectedSlot !== null
                      ? `Selected slot #${selectedSlot + 1} (tile ${myHand[selectedSlot] ?? "?"}) for Round ${currentRoundDisplay}`
                      : `Click an available tile to play in Round ${currentRoundDisplay} (${currentRoundDisplay} ${currentRoundDisplay === 1 ? "pt" : "pts"}).`}
                </span>
                <button
                  type="button"
                  data-testid="commit-tile-btn"
                  className="btn btn-gold"
                  disabled={!canCommitNow}
                  onClick={() => void handleCommitTile()}
                >
                  Commit tile
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {game.status === GameStatus.Finished && (
        <VerifiedPanel game={game} chainId={chainId} settleTxHash={settleTxHash} />
      )}

      <HowPrivacyWorks />
    </div>
  );
}
