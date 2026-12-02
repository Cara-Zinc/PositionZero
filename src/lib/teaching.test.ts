import { describe, expect, it } from "vitest";
import type { ImportedMove, QueenAnalysis, QueenPolicy } from "../types";
import {
  historyAt, mergeCandidates, moverDelta, numberedSanChips, paragraphs, uciLineToSan,
  verdictFromDelta, whiteWdl,
} from "./teaching";

function policy(expected: number, overrides: Partial<QueenPolicy> = {}): QueenPolicy {
  return {
    fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    side_to_move: "white",
    is_terminal: false,
    outcome: null,
    lc0_wdl: { win: expected, draw: 0, loss: 1 - expected, expected_score: expected },
    lc0_top_moves: [],
    latency_ms: 10,
    ...overrides,
  };
}

describe("teaching helpers", () => {
  it("converts side-to-move WDL into White's point of view", () => {
    const blackWdl = { win: 0.7, draw: 0.2, loss: 0.1, expected_score: 0.8 };
    const asWhite = whiteWdl(blackWdl, "b");
    expect(asWhite.win).toBeCloseTo(0.1);
    expect(asWhite.draw).toBeCloseTo(0.2);
    expect(asWhite.loss).toBeCloseTo(0.7);
    expect(asWhite.expected_score).toBeCloseTo(0.2);

    expect(whiteWdl(blackWdl, "w")).toEqual(blackWdl);
  });

  it("computes mover-POV expected-score deltas including terminal positions", () => {
    const before = policy(0.55);
    // Opponent's expected score is 0.85 -> mover's is 0.15 -> delta = -0.40
    expect(moverDelta(before, policy(0.85))).toBeCloseTo(-0.4);
    expect(moverDelta(before, policy(0, { is_terminal: true, outcome: "1-0", lc0_wdl: null }))).toBeCloseTo(0.45);
    expect(moverDelta(before, policy(0, { is_terminal: true, outcome: "1/2-1/2", lc0_wdl: null }))).toBeCloseTo(-0.05);
  });

  it("maps expected-score losses to teaching verdicts", () => {
    expect(verdictFromDelta(-0.4, true)).toBe("best");
    expect(verdictFromDelta(-0.02)).toBe("good");
    expect(verdictFromDelta(-0.07)).toBe("inaccuracy");
    expect(verdictFromDelta(-0.15)).toBe("mistake");
    expect(verdictFromDelta(-0.3)).toBe("blunder");
  });

  it("merges Queen picks, promising moves, and LC0 candidates without duplicates", () => {
    const pol = policy(0.5, {
      lc0_top_moves: [
        { uci: "f8c5", san: "Bc5", prob: 0.5, logit: 2.3 },
        { uci: "g8f6", san: "Nf6", prob: 0.39, logit: 2.0 },
        { uci: "d7d6", san: "d6", prob: 0.02, logit: -1.1 },
      ],
    });
    const analysis: QueenAnalysis = {
      fen: pol.fen,
      side_to_move: "black",
      best_move_uci: "f8e7",
      best_move_san: "Be7",
      move_source: "best_move",
      promising_moves: [
        { uci: "f8e7", san: "Be7", source: "best_move", lc0_prob: 0.01 },
        { uci: "g8f6", san: "Nf6", source: "promising_moves", lc0_prob: 0.39 },
      ],
      lc0_top_moves: pol.lc0_top_moves,
      lc0_wdl: pol.lc0_wdl,
      critical_line: { uci: ["f8e7"], san: ["Be7"], steps: [], full_line_legal: true },
      evaluation: { text: null, root_pov: "-0.10", winrate: 0.48 },
      analysis: "",
      raw_text: "",
      candidate_explanations: [],
      usage: { generated_tokens: 10, finish_reason: "stop", latency_ms: 100 },
    };
    const merged = mergeCandidates(pol, analysis, 5);
    expect(merged.map((c) => c.san)).toEqual(["Be7", "Nf6", "Bc5", "d6"]);
    expect(merged[0]!.tags).toEqual(["queen-best", "queen-idea"]);
    expect(merged[1]!.tags).toEqual(["queen-idea", "lc0"]);
    expect(merged[1]!.lc0Prob).toBeCloseTo(0.39);
  });

  it("slices at most 7 prior FENs for Queen encoder history", () => {
    const root = "fen0";
    const moves = Array.from({ length: 10 }, (_, idx) => ({
      ply: idx + 1, color: idx % 2 === 0 ? "w" : "b", san: "e4", uci: "e2e4",
      fenBefore: `fen${idx}`, fenAfter: `fen${idx + 1}`, comments: [], nags: [],
    }) satisfies ImportedMove);
    expect(historyAt(root, moves, 0)).toEqual([]);
    expect(historyAt(root, moves, 3)).toEqual(["fen0", "fen1", "fen2"]);
    expect(historyAt(root, moves, 9)).toEqual(["fen2", "fen3", "fen4", "fen5", "fen6", "fen7", "fen8"]);
  });

  it("formats numbered SAN move chips and splits long reasoning blocks", () => {
    const italianBlackFen = "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3";
    const chips = numberedSanChips(italianBlackFen, ["Bc5", "d3", "Nf6"]);
    expect(chips.map((c) => c.label)).toEqual(["3… Bc5", "4. d3", "4… Nf6"]);

    expect(uciLineToSan(italianBlackFen, ["f8c5", "d2d3", "g8f6"])).toEqual(["Bc5", "d3", "Nf6"]);
    const line = "14. e4 e5 15. Nf3 Nc6 16. Bb5 scores +0.35.";
    expect(paragraphs(line)).toEqual([line]);
    expect(paragraphs("First. Second! Third? Fourth. Fifth.")).toEqual([
      "First. Second! Third?",
      "Fourth. Fifth.",
    ]);
  });
});
