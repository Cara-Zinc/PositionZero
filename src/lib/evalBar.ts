import { Chess } from "chess.js";
import type { Color, QueenAnalysis, QueenPolicy } from "../types";
import { t } from "./i18n";
import { percent, turnOf, whiteWdl } from "./teaching";

interface EvalReading {
  whitePercent: number;
  advantageSide: Color | null;
  label: string;
  description: string;
}

function decisive(winner: Color, moves = 0): EvalReading {
  const side = t(winner === "w" ? "White" : "Black");
  return {
    whitePercent: winner === "w" ? 100 : 0, advantageSide: winner,
    label: moves ? "M" + String(moves).padStart(2, "0") : winner === "w" ? "1-0" : "0-1",
    description: moves ? t("{side} · Mate in {n}", { side, n: moves }) : t("{side} wins", { side }),
  };
}

function advantage(value: number): Color | null {
  return value > 0 ? "w" : value < 0 ? "b" : null;
}

function fill(rate: number) {
  return Math.min(95, Math.max(5, rate * 100));
}

function probability(rate: number, source: "lc0" | "queen"): EvalReading {
  const advantageSide = advantage(rate - 0.5);
  const side = t(advantageSide === "b" ? "Black" : "White");
  const label = percent(advantageSide === "b" ? 1 - rate : rate);
  const message = source === "lc0" ? "LC0 expected score for {side}: {value}" : "Queen win rate for {side}: {value}";
  return { whitePercent: fill(rate), advantageSide, label, description: t(message, { side, value: label }) };
}

// Imported PGNs can name an en passant square after every double push.
// Queen emits it only when a legal capture exists. Keep all other FEN state.
function samePosition(fen: string, responseFen: string) {
  if (fen === responseFen) return true;
  const input = fen.trim().replace(/\s+/g, " ");
  const response = responseFen.trim().replace(/\s+/g, " ");
  if (input === response) return true;
  try { return new Chess(input).fen() === new Chess(response).fen(); }
  catch { return false; }
}

export function evalReading(fen: string, analysis: Pick<QueenAnalysis, "fen" | "evaluation"> | null,
  policy: Pick<QueenPolicy, "fen" | "is_terminal" | "outcome" | "lc0_wdl"> | null): EvalReading {
  const current = policy && samePosition(fen, policy.fen) ? policy : null;
  if (current?.is_terminal) {
    if (current.outcome === "1-0") return decisive("w");
    if (current.outcome === "0-1") return decisive("b");
    if (current.outcome === "1/2-1/2") return { whitePercent: 50, advantageSide: null, label: "0.0", description: t("Draw") };
  }
  const turn = turnOf(fen);
  const evaluation = analysis && samePosition(fen, analysis.fen) ? analysis.evaluation : null;
  const raw = evaluation?.root_pov?.trim() ?? "";
  const mate = /^([+-])M(\d+)$/i.exec(raw);
  if (mate) return decisive((mate[1] === "+") === (turn === "w") ? "w" : "b", Number(mate[2]));

  const rate = evaluation?.winrate;
  const whiteRate = rate != null && rate >= 0 && rate <= 1 ? (turn === "w" ? rate : 1 - rate) : null;
  if (/^[+-]?\d+(?:\.\d+)?$/.test(raw)) {
    const score = Number(raw) * (turn === "w" ? 1 : -1);
    const label = (score > 0 ? "+" : "") + score.toFixed(2);
    return { whitePercent: fill(whiteRate ?? 1 / (1 + Math.exp(-score / 2))), advantageSide: advantage(score),
      label, description: t("Queen score from White's perspective: {value}", { value: label }) };
  }
  if (whiteRate !== null) return probability(whiteRate, "queen");
  if (current?.lc0_wdl) return probability(whiteWdl(current.lc0_wdl, turn).expected_score, "lc0");
  return { whitePercent: 50, advantageSide: null, label: "—", description: t("Awaiting position evaluation") };
}

const storageKey = "position-zero.eval-bar";
export function readEvalBarVisible() {
  try { return localStorage.getItem(storageKey) !== "false"; } catch { return true; }
}
export function saveEvalBarVisible(visible: boolean) {
  try { localStorage.setItem(storageKey, String(visible)); } catch { /* Session state still applies. */ }
}
