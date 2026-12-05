import {
  GameStatus,
  OUTCOME_GUEST,
  OUTCOME_HOST,
  OUTCOME_TIE,
  ROUNDS,
  type GameData,
} from "../lib/contract";

interface RoundTrackProps {
  game: GameData;
  mySeat: 0 | 1 | null;
  roundOutcomes: (number | null)[]; // decrypted 0|1|2 per 0-based round
}

export function RoundTrack({ game, mySeat, roundOutcomes }: RoundTrackProps) {
  const isRevealedClear = game.status === GameStatus.Finished && !game.forfeit;

  return (
    <div className="round-track" data-testid="round-track" aria-label="Round progression">
      {Array.from({ length: ROUNDS }, (_, r) => {
        const points = r + 1;
        const resolved = r < game.round;
        const isCurrent =
          game.status === GameStatus.Active && r === game.round;

        let outcomeCode: number | null = roundOutcomes[r] ?? null;
        let matchupLabel: string | null = null;

        if (isRevealedClear && resolved) {
          const hSlot = game.slotPlayed[0][r];
          const gSlot = game.slotPlayed[1][r];
          const hVal = game.clearHand[0][hSlot];
          const gVal = game.clearHand[1][gSlot];
          outcomeCode =
            hVal > gVal
              ? OUTCOME_HOST
              : gVal > hVal
                ? OUTCOME_GUEST
                : OUTCOME_TIE;
          if (mySeat === 0) {
            matchupLabel = `${hVal} vs ${gVal}`;
          } else if (mySeat === 1) {
            matchupLabel = `${gVal} vs ${hVal}`;
          } else {
            matchupLabel = `${hVal}–${gVal}`;
          }
        }

        let outcomeText = "—";
        let outcomeTone = "pending";

        if (resolved) {
          if (outcomeCode === null) {
            outcomeText = "🔒";
            outcomeTone = "sealed";
          } else if (outcomeCode === OUTCOME_TIE) {
            outcomeText = "Tie";
            outcomeTone = "tie";
          } else if (mySeat !== null) {
            const myWinCode = mySeat === 0 ? OUTCOME_HOST : OUTCOME_GUEST;
            if (outcomeCode === myWinCode) {
              outcomeText = "You";
              outcomeTone = "win";
            } else {
              outcomeText = "Opponent";
              outcomeTone = "loss";
            }
          } else {
            outcomeText = outcomeCode === OUTCOME_HOST ? "Host" : "Guest";
            outcomeTone = outcomeCode === OUTCOME_HOST ? "win" : "loss";
          }
        } else if (isCurrent) {
          outcomeText = "Live";
          outcomeTone = "live";
        }

        return (
          <div
            key={r}
            data-testid={`round-step-${points}`}
            className={`round-step ${isCurrent ? "current" : ""} ${resolved ? "resolved" : ""} tone-${outcomeTone}`}
          >
            <div className="round-step-head">
              <span className="round-label">R{points}</span>
              <span className="round-pts">
                {points} {points === 1 ? "pt" : "pts"}
              </span>
            </div>
            <div className="round-outcome">{outcomeText}</div>
            {matchupLabel && <div className="round-matchup">{matchupLabel}</div>}
          </div>
        );
      })}
    </div>
  );
}
