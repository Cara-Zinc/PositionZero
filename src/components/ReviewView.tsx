import { studyTitle } from "../lib/studyLabels";
import { useI18n, localizeKnown } from "../lib/i18n";
import { useEffect, useMemo, useState } from "react";
import { Chess, type Square } from "chess.js";
import type { ReviewGrade, Study, TrainingCard } from "../types";
import { numberedSanChips, sideName, turnOf, uciLineToSan } from "../lib/teaching";
import { ChessBoard } from "./ChessBoard";

interface ReviewViewProps {
  cards: TrainingCard[];
  studies: Study[];
  inverted?: boolean;
  returnTo?: "archive" | "study";
  onGrade: (card: TrainingCard, grade: ReviewGrade) => void;
  onExit: () => void;
}

export function ReviewView({ cards, studies, inverted = false, returnTo = "study", onGrade, onExit }: ReviewViewProps) {
  const { t } = useI18n();
  const [index, setIndex] = useState(0);
  const card = cards[index];
  const study = studies.find((item) => item.id === card?.studyId);
  const [fen, setFen] = useState(card?.promptFen || new Chess().fen());
  const [lineIndex, setLineIndex] = useState(0);
  const [result, setResult] = useState<"correct" | "wrong" | "revealed" | null>(null);

  useEffect(() => {
    if (!card) return;
    setFen(card.promptFen);
    setLineIndex(0);
    setResult(null);
  }, [card]);

  const orientation = card ? turnOf(card.promptFen) : "w";

  const forcingSan = useMemo(() => {
    if (!card) return "";
    const line = card.forcingLine.slice(0, 4);
    const sans = uciLineToSan(card.promptFen, line);
    if (!sans.length) return line.join("  ");
    return numberedSanChips(card.promptFen, sans).map((chip) => chip.label).join("  ");
  }, [card]);

  const arrow = useMemo(() => result && card?.forcingLine[0]
    ? [{ from: card.forcingLine[0].slice(0, 2), to: card.forcingLine[0].slice(2, 4) }]
    : [], [card, result]);

  if (!card) {
    return <main className={inverted ? "review-complete is-inverted" : "review-complete"}><span className="card-stamp">PZ—ZERO</span><h1>{t("Queue complete.")}</h1><p>{t("No position is due right now.")}</p><button type="button" className="primary-action" onClick={onExit}>{t(returnTo === "archive" ? "Return to archive" : "Return to workspace")}</button></main>;
  }

  function play(from: Square, to: Square): boolean {
    if (result) return false;
    const uci = `${from}${to}`;
    const expected = card.forcingLine[lineIndex];
    const accepted = lineIndex === 0 ? card.acceptedMoves : [expected];
    if (!accepted.some((move) => move.startsWith(uci))) {
      setResult("wrong");
      return false;
    }
    const chess = new Chess(fen);
    try {
      chess.move({ from, to, promotion: (expected?.[4] || "q") as "q" | "r" | "b" | "n" });
    } catch {
      setResult("wrong");
      return false;
    }
    setFen(chess.fen());
    const nextIndex = lineIndex + 1;
    if (nextIndex >= Math.min(4, card.forcingLine.length)) {
      setResult("correct");
      return true;
    }
    setLineIndex(nextIndex);
    const reply = card.forcingLine[nextIndex];
    if (reply) {
      window.setTimeout(() => {
        const replyChess = new Chess(chess.fen());
        replyChess.move({
          from: reply.slice(0, 2) as Square,
          to: reply.slice(2, 4) as Square,
          promotion: (reply[4] || "q") as "q" | "r" | "b" | "n",
        });
        setFen(replyChess.fen());
        const userIndex = nextIndex + 1;
        setLineIndex(userIndex);
        if (userIndex >= Math.min(4, card.forcingLine.length)) setResult("correct");
      }, 420);
    }
    return true;
  }

  function grade(value: ReviewGrade): void {
    onGrade(card, value);
    setIndex((current) => current + 1);
  }

  return <main className={inverted ? "review-layout is-inverted" : "review-layout"}>
    <header className="review-header">
      <button type="button" onClick={onExit}>{t(returnTo === "archive" ? "← Archive" : "← Workspace")}</button>
      <span>{index + 1} / {cards.length}</span>
    </header>
    <section className="review-copy">
      <span className="card-stamp">PZ—{study?.cardNumber.toString().padStart(4, "0") || "----"}</span>
      <span className="eyebrow">{t("ACTIVE RECALL")} · {t(orientation === "w" ? "WHITE TO MOVE" : "BLACK TO MOVE")}{card.motifTags[0] ? ` · ${localizeKnown(card.motifTags[0])}` : ""}</span>
      <h1>{study ? studyTitle(study) : t("Find the move")}</h1>
      <p>{t("Find the first move for {side}, then calculate the forcing reply before you continue.", { side: localizeKnown(sideName(orientation)) })}</p>
      {result && <div className={`review-result is-${result}`}><strong>{result === "correct" ? t("Pattern found.") : result === "revealed" ? t("Line revealed.") : t("Pattern missed.")}</strong><span>{forcingSan}</span></div>}
      {!result && <button type="button" className="text-action" onClick={() => setResult("revealed")}>{t("Reveal line")}</button>}
      {result && <div className="grade-actions"><button type="button" onClick={() => grade("again")}>{t("Again")}<small>{t("10 min")}</small></button><button type="button" onClick={() => grade("hard")}>{t("Hard")}<small>{t("≥ 1 day")}</small></button><button type="button" className="is-good" onClick={() => grade("good")}>{t("Good")}<small>× 2.5</small></button></div>}
    </section>
    <section className="review-board"><ChessBoard fen={fen} orientation={orientation} onMove={play} arrows={arrow} disabled={Boolean(result)} /></section>
  </main>;
}
