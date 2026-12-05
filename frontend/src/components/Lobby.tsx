import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isAddress, type Provider, type Signer } from "ethers";
import {
  createSealedTilesContract,
  decodeContractError,
  fetchRecentGames,
  fetchWinsForAddresses,
  GameStatus,
  ROUNDS,
  STATUS_LABELS,
  type GameData,
} from "../lib/contract";
import { isZeroAddress, sameAddress, shortAddress, ZERO_ADDRESS } from "../lib/format";
import { HowPrivacyWorks } from "./HowPrivacyWorks";

interface LobbyProps {
  provider: Provider | null;
  signer: Signer | null;
  account: string | null;
  contractAddress: string;
  canTransact: boolean;
  onOpenGame: (id: bigint) => void;
}

export function Lobby({
  provider,
  signer,
  account,
  contractAddress,
  canTransact,
  onOpenGame,
}: LobbyProps) {
  const [games, setGames] = useState<GameData[]>([]);
  const [totalGames, setTotalGames] = useState<bigint>(0n);
  const [winsMap, setWinsMap] = useState<Record<string, bigint>>({});
  const [loading, setLoading] = useState(true);
  const [myGamesOnly, setMyGamesOnly] = useState(false);
  const [inviteInput, setInviteInput] = useState("");
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchInFlightRef = useRef(false);

  const loadLobby = useCallback(async () => {
    if (!provider || fetchInFlightRef.current) return;
    fetchInFlightRef.current = true;
    try {
      const contract = createSealedTilesContract(contractAddress, provider);
      const { total, games: recent } = await fetchRecentGames(contract, 15);
      const seenAddresses: string[] = [];
      for (const g of recent) {
        if (!isZeroAddress(g.host)) seenAddresses.push(g.host);
        if (!isZeroAddress(g.guest)) seenAddresses.push(g.guest);
        if (!isZeroAddress(g.winner)) seenAddresses.push(g.winner);
      }
      if (account) seenAddresses.push(account);
      const wins = await fetchWinsForAddresses(contract, seenAddresses);
      setTotalGames(total);
      setGames(recent);
      setWinsMap(wins);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(decodeContractError(err));
    } finally {
      setLoading(false);
      fetchInFlightRef.current = false;
    }
  }, [provider, contractAddress, account]);

  useEffect(() => {
    setLoading(true);
    void loadLobby();
    const timer = window.setInterval(() => {
      void loadLobby();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [loadLobby]);

  async function handleCreateGame(invitedAddress: string) {
    if (!signer || !canTransact) {
      setErrorMsg("Connect a wallet on the selected network to create a table.");
      return;
    }
    setErrorMsg(null);
    setBusyLabel("Waiting for tx…");
    try {
      const contract = createSealedTilesContract(contractAddress, signer);
      const tx = await contract.createGame(invitedAddress);
      const receipt = await tx.wait();

      let createdId: bigint | null = null;
      if (receipt?.logs) {
        for (const log of receipt.logs) {
          try {
            const parsed = contract.interface.parseLog({
              topics: [...log.topics],
              data: log.data,
            });
            if (parsed && parsed.name === "GameCreated") {
              createdId = parsed.args[0] as bigint;
              break;
            }
          } catch {
            // Ignore non-matching logs.
          }
        }
      }
      if (createdId === null) {
        createdId = (await contract.gameCount()) as bigint;
      }
      setInviteInput("");
      onOpenGame(createdId);
    } catch (err) {
      setErrorMsg(decodeContractError(err));
    } finally {
      setBusyLabel(null);
    }
  }

  function handleCreateInviteSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = inviteInput.trim();
    if (!isAddress(trimmed)) {
      setErrorMsg("Enter a valid 0x Ethereum address to invite.");
      return;
    }
    if (sameAddress(trimmed, account)) {
      setErrorMsg("You cannot invite your own address.");
      return;
    }
    void handleCreateGame(trimmed);
  }

  async function handleJoinGame(gameId: bigint) {
    if (!signer || !canTransact) {
      setErrorMsg("Connect a wallet on the selected network to join a table.");
      return;
    }
    setErrorMsg(null);
    setBusyLabel("Dealing encrypted hands — Waiting for tx…");
    try {
      const contract = createSealedTilesContract(contractAddress, signer);
      const tx = await contract.joinGame(gameId);
      await tx.wait();
      onOpenGame(gameId);
    } catch (err) {
      setErrorMsg(decodeContractError(err));
    } finally {
      setBusyLabel(null);
    }
  }

  const visibleGames = useMemo(() => {
    if (!myGamesOnly || !account) return games;
    return games.filter(
      (g) => sameAddress(g.host, account) || sameAddress(g.guest, account),
    );
  }, [games, myGamesOnly, account]);

  const leaderboard = useMemo(() => {
    return Object.entries(winsMap)
      .map(([address, count]) => ({ address, count }))
      .sort((a, b) => {
        if (b.count !== a.count) return b.count > a.count ? 1 : -1;
        return a.address.localeCompare(b.address);
      })
      .slice(0, 10);
  }, [winsMap]);

  return (
    <div className="lobby-layout">
      {errorMsg && (
        <div className="alert alert-error" role="alert" data-testid="lobby-error">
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
        <div className="alert alert-busy" role="status" data-testid="lobby-busy">
          <span className="spinner" aria-hidden="true" />
          <span>{busyLabel}</span>
        </div>
      )}

      <section className="panel create-panel">
        <div className="create-hero">
          <div>
            <h2>Open a New Table</h2>
            <p className="muted">
              5 hidden tiles (1–16) dealt onchain with FHE randomness. 5 escalating
              rounds worth 1 to 5 points.
            </p>
          </div>
          <button
            type="button"
            data-testid="create-open-btn"
            className="btn btn-gold btn-lg"
            disabled={!canTransact || busyLabel !== null}
            onClick={() => void handleCreateGame(ZERO_ADDRESS)}
          >
            Create open table
          </button>
        </div>

        <form className="invite-form" onSubmit={handleCreateInviteSubmit}>
          <label className="sr-only" htmlFor="invite-address-input">
            Opponent address for invite-only table
          </label>
          <input
            id="invite-address-input"
            data-testid="invite-address-input"
            type="text"
            className="text-input"
            placeholder="0x… opponent address (for an invite-only table)"
            value={inviteInput}
            onChange={(e) => setInviteInput(e.target.value)}
            disabled={busyLabel !== null}
          />
          <button
            type="submit"
            data-testid="create-invite-btn"
            className="btn btn-outline"
            disabled={!canTransact || busyLabel !== null || inviteInput.trim().length === 0}
          >
            Create invite-only table
          </button>
        </form>
      </section>

      <div className="lobby-columns">
        <section className="panel tables-panel">
          <div className="section-head">
            <div>
              <h3>
                Recent Tables{" "}
                <span className="count-pill">{totalGames.toString()}</span>
              </h3>
              <p className="muted small">Showing up to 15 most recent tables</p>
            </div>
            <div className="section-tools">
              <button
                type="button"
                data-testid="my-games-filter"
                className={`filter-chip ${myGamesOnly ? "active" : ""}`}
                aria-pressed={myGamesOnly}
                onClick={() => setMyGamesOnly((v) => !v)}
              >
                My games
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void loadLobby()}
              >
                Refresh
              </button>
            </div>
          </div>

          {!provider ? (
            <p className="empty-state">
              Connect your wallet to browse tables on this network.
            </p>
          ) : loading && games.length === 0 ? (
            <p className="empty-state">Loading tables…</p>
          ) : visibleGames.length === 0 ? (
            <p className="empty-state" data-testid="empty-tables">
              {myGamesOnly
                ? "You have no tables among the 15 most recent games."
                : "No tables created yet. Open the first table above!"}
            </p>
          ) : (
            <div className="games-list" data-testid="games-list">
              {visibleGames.map((g) => {
                const isHost = sameAddress(g.host, account);
                const isGuest = sameAddress(g.guest, account);
                const isOpenSeat = isZeroAddress(g.guest);
                const canJoin =
                  g.status === GameStatus.Open &&
                  canTransact &&
                  account !== null &&
                  !isHost &&
                  (isOpenSeat || isGuest);

                const guestDisplay =
                  g.status === GameStatus.Open
                    ? isOpenSeat
                      ? "Anyone"
                      : `Invited ${shortAddress(g.guest)}`
                    : shortAddress(g.guest);

                return (
                  <div
                    key={g.id.toString()}
                    className="game-row"
                    data-testid={`game-row-${g.id.toString()}`}
                  >
                    <div className="game-row-main">
                      <span className="game-id">#{g.id.toString()}</span>
                      <span className={`status-badge status-${STATUS_LABELS[g.status].toLowerCase()}`}>
                        {STATUS_LABELS[g.status]}
                      </span>
                      <span className="game-round-chip">
                        R{g.round}/{ROUNDS}
                      </span>
                    </div>

                    <div className="game-row-players">
                      <span className="player-cell">
                        <span className="role-label">Host</span>{" "}
                        <span className={isHost ? "you-text" : ""}>
                          {shortAddress(g.host)}
                          {isHost ? " (You)" : ""}
                        </span>
                      </span>
                      <span className="vs-sep">vs</span>
                      <span className="player-cell">
                        <span className="role-label">Guest</span>{" "}
                        <span className={isGuest && !isOpenSeat ? "you-text" : ""}>
                          {guestDisplay}
                          {isGuest && !isOpenSeat ? " (You)" : ""}
                        </span>
                      </span>
                    </div>

                    <div className="game-row-actions">
                      {canJoin && (
                        <button
                          type="button"
                          data-testid={`join-game-${g.id.toString()}`}
                          className="btn btn-gold btn-sm"
                          disabled={busyLabel !== null}
                          onClick={() => void handleJoinGame(g.id)}
                        >
                          Join
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid={`open-game-${g.id.toString()}`}
                        className="btn btn-outline btn-sm"
                        onClick={() => onOpenGame(g.id)}
                      >
                        Open
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <aside className="panel leaderboard-panel">
          <div className="section-head">
            <div>
              <h3>Wins Leaderboard</h3>
              <p className="muted small">Players seen in recent tables</p>
            </div>
          </div>

          {leaderboard.length === 0 ? (
            <p className="empty-state">No settled players yet.</p>
          ) : (
            <ol className="leaderboard-list" data-testid="leaderboard-list">
              {leaderboard.map((entry, idx) => {
                const isYou = sameAddress(entry.address, account);
                return (
                  <li
                    key={entry.address}
                    className={`leaderboard-row ${isYou ? "is-you" : ""}`}
                  >
                    <span className="rank-num">{idx + 1}</span>
                    <span className="leader-addr">
                      {shortAddress(entry.address)}
                      {isYou && <span className="you-tag">You</span>}
                    </span>
                    <span className="leader-wins">
                      {entry.count.toString()}{" "}
                      {entry.count === 1n ? "win" : "wins"}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </aside>
      </div>

      <HowPrivacyWorks />
    </div>
  );
}
