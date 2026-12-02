import { useI18n } from "../lib/i18n";
import type { ImportedMove, MoveEvaluation } from "../types";

interface AnalysisTimelineProps {
  moves: ImportedMove[];
  cursor: number;
  evaluations: Record<number, MoveEvaluation>;
  onNavigate: (cursor: number) => void;
}

function notation(move: ImportedMove, index: number): string {
  const parsed = Number(move.fenBefore.split(" ")[5]);
  const moveNumber = Number.isFinite(parsed) && parsed > 0 ? parsed : Math.floor(index / 2) + 1;
  return `${moveNumber}${move.color === "w" ? "." : "…"} ${move.san}`;
}

export function AnalysisTimeline({ moves, cursor, evaluations, onNavigate }: AnalysisTimelineProps) {
  const { t } = useI18n();
  const laterPlies = moves.length - cursor;
  const positionLabel = cursor === 0 ? t("ROOT POSITION") : t("PLY {n}", { n: cursor });

  return <section className="analysis-path" aria-label={t("Analysis path")}>
    <header className="analysis-path-header">
      <div className="analysis-path-title">
        <span className="eyebrow">{t("ANALYSIS PATH")}</span>
        <strong>{positionLabel}</strong>
      </div>
      <div className="analysis-path-controls">
        <button type="button" onClick={() => onNavigate(0)} disabled={cursor === 0} aria-label={t("Go to root position")}>{t("Root")}</button>
        <button type="button" onClick={() => onNavigate(cursor - 1)} disabled={cursor === 0} aria-label={t("Go to previous position")}>{t("← Back")}</button>
        <output aria-live="polite">{String(cursor).padStart(2, "0")} / {String(moves.length).padStart(2, "0")}</output>
        <button type="button" onClick={() => onNavigate(cursor + 1)} disabled={cursor === moves.length} aria-label={t("Go to next position")}>{t("Next →")}</button>
        <button type="button" onClick={() => onNavigate(moves.length)} disabled={cursor === moves.length} aria-label={t("Go to latest position")}>{t("Latest")}</button>
      </div>
    </header>
    {laterPlies > 0 && <div className="analysis-path-note">
      {t(laterPlies === 1 ? "Viewing history. A new move here replaces 1 later ply." : "Viewing history. A new move here replaces {n} later plies.", { n: laterPlies })}
    </div>}
    <div className="move-tape" aria-label={t("Recorded analysis moves")}>
      <button type="button" className={cursor === 0 ? "is-active" : ""} onClick={() => onNavigate(0)} aria-label={t("Open root position")}>{t("ROOT")}</button>
      {moves.map((move, index) => {
        const evaluation = evaluations[move.ply];
        const moveCursor = index + 1;
        return <button
          type="button"
          key={`${moveCursor}-${move.uci}-${move.fenAfter}`}
          className={[
            cursor === moveCursor ? "is-active" : "",
            evaluation && evaluation.severity !== "info" ? `is-${evaluation.severity}` : "",
          ].filter(Boolean).join(" ")}
          onClick={() => onNavigate(moveCursor)}
          aria-label={t("Open position after {move}", { move: notation(move, index) })}
        >
          <span>{notation(move, index)}</span>
          {evaluation && evaluation.severity !== "info" && <i>{evaluation.severity === "blunder" ? "??" : evaluation.severity === "mistake" ? "?" : "?!"}</i>}
        </button>;
      })}
    </div>
  </section>;
}
