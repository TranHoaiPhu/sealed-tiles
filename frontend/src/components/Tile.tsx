interface TileProps {
  slot: number; // 0..4
  value: number | null; // 1..16 if face-up, null if sealed
  empty?: boolean;
  usedRound: number | null; // 1..5 if played/committed
  isCommittedCurrent?: boolean;
  selected?: boolean;
  interactive?: boolean;
  onSelect?: () => void;
  testId?: string;
}

function tierClass(value: number): string {
  if (value >= 12) return "tier-high";
  if (value >= 6) return "tier-mid";
  return "tier-low";
}

export function Tile({
  slot,
  value,
  empty = false,
  usedRound,
  isCommittedCurrent = false,
  selected = false,
  interactive = false,
  onSelect,
  testId,
}: TileProps) {
  if (empty) {
    return (
      <div className="tile tile-empty" data-testid={testId} aria-label={`Empty slot ${slot + 1}`}>
        <span className="tile-slot-tag">#{slot + 1}</span>
        <span className="tile-empty-dash">—</span>
      </div>
    );
  }

  const faceUp = value !== null && value > 0;
  const used = usedRound !== null;
  const classes = [
    "tile",
    faceUp ? `tile-face ${tierClass(value)}` : "tile-back",
    used ? "tile-used" : "",
    isCommittedCurrent ? "tile-committed" : "",
    selected ? "tile-selected" : "",
    interactive ? "tile-interactive" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const badgeText = isCommittedCurrent
    ? `Locked R${usedRound}`
    : used
      ? `R${usedRound}`
      : null;

  const content = (
    <>
      <span className="tile-slot-tag">#{slot + 1}</span>
      {faceUp ? (
        <>
          <span className="tile-number" data-testid={testId ? `${testId}-value` : undefined}>
            {value}
          </span>
          <span className="tile-pips" aria-hidden="true">
            {value >= 12 ? "◆◆◆" : value >= 6 ? "◆◆" : "◆"}
          </span>
        </>
      ) : (
        <span className="tile-lock" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8">
            <rect x="5" y="11" width="14" height="10" rx="2" />
            <path d="M8 11V7a4 4 0 0 1 8 0v4" />
          </svg>
        </span>
      )}
      {badgeText && <span className="tile-round-badge">{badgeText}</span>}
    </>
  );

  if (interactive) {
    return (
      <button
        type="button"
        className={classes}
        onClick={onSelect}
        data-testid={testId}
        aria-pressed={selected}
        aria-label={
          faceUp
            ? `Slot ${slot + 1}, tile value ${value}${used ? `, used in round ${usedRound}` : ""}`
            : `Sealed tile slot ${slot + 1}`
        }
      >
        {content}
      </button>
    );
  }

  return (
    <div
      className={classes}
      data-testid={testId}
      aria-label={
        faceUp
          ? `Slot ${slot + 1}, tile value ${value}${used ? `, played round ${usedRound}` : ""}`
          : `Hidden tile slot ${slot + 1}${used ? `, played round ${usedRound}` : ""}`
      }
    >
      {content}
    </div>
  );
}
