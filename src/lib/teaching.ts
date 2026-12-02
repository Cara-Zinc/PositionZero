import { Chess } from "chess.js";
import type {
  AnalysisLine, Color, ImportedMove, QueenAnalysis, QueenMoveReview, QueenPolicy, QueenWdl, Severity,
} from "../types";

/** Teaching verdicts, ordered from best to worst. */
export type Verdict = "best" | "good" | Exclude<Severity, "info">;

export const VERDICTS: Record<Verdict, { label: string; glyph: string; advice: string }> = {
  best: { label: "Best move", glyph: "★", advice: "This matches Queen's first choice." },
  good: { label: "Good move", glyph: "○", advice: "Keeps the balance; the engine sees no real loss." },
  inaccuracy: { label: "Inaccuracy", glyph: "?!", advice: "Playable, but a stronger option gives away less." },
  mistake: { label: "Mistake", glyph: "?", advice: "Hands the opponent a clear improvement. Look for their best reply." },
  blunder: { label: "Blunder", glyph: "??", advice: "Loses a lot. Check what the opponent can do right now." },
};

export function severityFromLoss(loss: number, mate = false): Severity {
  if (mate || loss >= 0.25) return "blunder";
  if (loss >= 0.12) return "mistake";
  if (loss >= 0.05) return "inaccuracy";
  return "info";
}

/** `delta` is the mover-POV change in expected score (negative = the move lost value). */
export function verdictFromDelta(delta: number | null | undefined, isBest = false): Verdict {
  if (isBest) return "best";
  const severity = severityFromLoss(Math.max(0, -(delta ?? 0)));
  return severity === "info" ? "good" : severity;
}

/** Expected score (win + draw/2) for the side to move after `wdl`'s position, mover POV. */
export function moverDelta(before: QueenPolicy | null | undefined, after: QueenPolicy | null | undefined): number | null {
  if (!before?.lc0_wdl || !after) return null;
  if (after.is_terminal) {
    if (after.outcome === "1/2-1/2") return 0.5 - before.lc0_wdl.expected_score;
    // A finished game after our move can only be a win for the mover (mate) here.
    return 1 - before.lc0_wdl.expected_score;
  }
  if (!after.lc0_wdl) return null;
  return (1 - after.lc0_wdl.expected_score) - before.lc0_wdl.expected_score;
}

export function turnOf(fen: string): Color {
  return fen.trim().split(/\s+/)[1] === "b" ? "b" : "w";
}

export function sideName(color: Color): string {
  return color === "w" ? "White" : "Black";
}

/** WDL from White's point of view, whatever side is to move. */
export function whiteWdl(wdl: QueenWdl, sideToMove: Color): QueenWdl {
  if (sideToMove === "w") return wdl;
  return { win: wdl.loss, draw: wdl.draw, loss: wdl.win, expected_score: 1 - wdl.expected_score };
}

export function percent(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return `${(value * 100).toFixed(digits)}%`;
}

export function signedPercent(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  const points = value * 100;
  return `${points >= 0 ? "+" : "−"}${Math.abs(points).toFixed(1)}`;
}

/**
 * Prior FENs the Queen encoder expects for the position at `cursor`
 * (0 = root). The current position is excluded; at most 7 are kept.
 */
export function historyAt(rootFen: string, moves: ImportedMove[], cursor: number): string[] {
  const positions = [rootFen, ...moves.map((move) => move.fenAfter)];
  return positions.slice(0, Math.max(0, cursor)).slice(-7);
}

export function sanFor(fen: string, uci: string): string {
  try {
    const chess = new Chess(fen);
    return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined }).san;
  } catch {
    return uci;
  }
}

export type CandidateTag = "queen-best" | "queen-idea" | "lc0";

export interface CoachCandidate {
  uci: string;
  san: string;
  lc0Prob: number | null;
  tags: CandidateTag[];
}

/**
 * One ordered list for the student: Queen's pick first, then the other ideas
 * Queen mentioned, then the LC0 policy moves by probability.
 */
export function mergeCandidates(policy: QueenPolicy | null, analysis: QueenAnalysis | null, limit = 5): CoachCandidate[] {
  const prob = new Map<string, number>();
  for (const move of [...(analysis?.lc0_top_moves ?? []), ...(policy?.lc0_top_moves ?? [])]) prob.set(move.uci, move.prob);
  const byUci = new Map<string, CoachCandidate>();
  const add = (uci: string | null | undefined, san: string | null | undefined, tag: CandidateTag) => {
    if (!uci) return;
    const existing = byUci.get(uci);
    if (existing) {
      if (!existing.tags.includes(tag)) existing.tags.push(tag);
      return;
    }
    byUci.set(uci, { uci, san: san || uci, lc0Prob: prob.get(uci) ?? null, tags: [tag] });
  };
  if (analysis) {
    add(analysis.best_move_uci, analysis.best_move_san, "queen-best");
    for (const move of analysis.promising_moves) add(move.uci, move.san, "queen-idea");
  }
  for (const move of policy?.lc0_top_moves ?? analysis?.lc0_top_moves ?? []) add(move.uci, move.san, "lc0");
  return [...byUci.values()].slice(0, Math.max(limit, analysis ? 1 + analysis.promising_moves.length : 0));
}

/** The move the coach currently stands behind: Queen's choice, else LC0's top policy move. */
export function recommendedMove(policy: QueenPolicy | null, analysis: QueenAnalysis | null): { uci: string; san: string } | null {
  if (analysis?.best_move_uci) return { uci: analysis.best_move_uci, san: analysis.best_move_san || analysis.best_move_uci };
  const top = policy?.lc0_top_moves[0];
  return top ? { uci: top.uci, san: top.san } : null;
}

/** Principal line for rule-based motif detection (coach.ts). */
export function lineFromUci(pv: string[]): AnalysisLine {
  return { rank: 1, scoreCp: null, mateIn: null, wdl: null, depth: 0, selDepth: 0, nodes: 0, nps: 0, hashFull: 0, pvUci: pv };
}

export function principalLine(analysis: QueenAnalysis | null): string[] {
  if (!analysis?.best_move_uci) return [];
  const line = analysis.critical_line?.uci ?? [];
  return line[0] === analysis.best_move_uci ? line : [analysis.best_move_uci];
}

/** Queen writes one long block; split it into readable paragraphs. */
export function paragraphs(text: string | null | undefined): string[] {
  if (!text) return [];
  const blocks = text.split(/\n\s*\n/).map((block) => block.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (blocks.length > 1) return blocks;
  // A move number belongs to its SAN even when the PGN uses a space.
  const sentences = text.replace(/\s+/g, " ").trim().split(/(?<=[.!?])(?<!\b\d+\.)(?<!\b\d+\.\.\.)\s+/);
  const grouped: string[] = [];
  for (let index = 0; index < sentences.length; index += 3) grouped.push(sentences.slice(index, index + 3).join(" ").trim());
  return grouped.filter(Boolean);
}

/** Queen's own score string ("+0.35", "-M3") flipped to the mover's view is already done server-side. */
export function evaluationLabel(review: QueenMoveReview | null): string | null {
  return review?.mover_pov_evaluation?.root_pov ?? null;
}

export interface NumberedSanChip {
  ply: number;
  label: string;
  san: string;
}

/** Formats a sequence of SAN moves starting at `startFen` with chess move numbers (e.g. `3… Be7`, `4. d4`). */
export function numberedSanChips(startFen: string | null | undefined, sans: string[]): NumberedSanChip[] {
  if (!startFen) {
    return sans.map((san, index) => ({ ply: index + 1, label: san, san }));
  }
  const fields = startFen.trim().split(/\s+/);
  let turn: Color = fields[1] === "b" ? "b" : "w";
  const parsedMove = Number(fields[5]);
  let moveNumber = Number.isFinite(parsedMove) && parsedMove > 0 ? parsedMove : 1;
  return sans.map((san, index) => {
    const label = `${moveNumber}${turn === "w" ? "." : "…"} ${san}`;
    if (turn === "b") moveNumber += 1;
    turn = turn === "w" ? "b" : "w";
    return { ply: index + 1, label, san };
  });
}

/** Converts a UCI line starting at `startFen` into SAN moves (truncating safely if invalid). */
export function uciLineToSan(startFen: string, ucis: string[]): string[] {
  try {
    const chess = new Chess(startFen);
    const out: string[] = [];
    for (const uci of ucis) {
      if (uci.length < 4) break;
      const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined });
      if (!move) break;
      out.push(move.san);
    }
    return out;
  } catch {
    return [];
  }
}
