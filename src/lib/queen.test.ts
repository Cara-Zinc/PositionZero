import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QueenAnalysis, QueenEvaluateResponse, QueenMoveReview, QueenPolicy } from "../types";
import { clearPolicyMemo, isAbortError, normalizeQueenUrl, queenAnalyze, queenExplainMoves, queenHealth, queenPolicy } from "./queen";
import { clearAnalysisCache } from "./storage";

const FEN = "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3";

function mockReview(uci: string, san: string): QueenMoveReview {
  return {
    move_uci: uci,
    move_san: san,
    after_fen: FEN,
    is_terminal: false,
    outcome: null,
    lc0_expected_score_before: 0.48,
    lc0_expected_score_after: 0.48,
    lc0_score_delta: 0,
    opponent_best_move_uci: "d2d3",
    opponent_best_move_san: "d3",
    opponent_promising_moves: [],
    opponent_critical_line: null,
    opponent_evaluation: null,
    mover_pov_evaluation: { text: null, root_pov: "+0.05", winrate: 0.5 },
    analysis: `Analysis for ${san}.`,
    raw_text: "",
    usage: { generated_tokens: 100, finish_reason: "stop", latency_ms: 500 },
  };
}

describe("queen HTTP client", () => {
  beforeEach(async () => {
    clearPolicyMemo();
    await clearAnalysisCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("normalizes user-configured base URLs", () => {
    expect(normalizeQueenUrl("")).toBe("http://127.0.0.1:18765");
    expect(normalizeQueenUrl("localhost:18765/")).toBe("http://localhost:18765");
    expect(normalizeQueenUrl("https://gpu.example:9000///")).toBe("https://gpu.example:9000");
  });

  it("checks health and memoizes /v1/policy calls", async () => {
    const pol: QueenPolicy = {
      fen: FEN, side_to_move: "black", is_terminal: false, outcome: null,
      lc0_wdl: { win: 0.2, draw: 0.6, loss: 0.2, expected_score: 0.5 },
      lc0_top_moves: [{ uci: "f8c5", san: "Bc5", prob: 0.5, logit: 2.2 }],
      latency_ms: 25,
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        status: "ok", model_name: "queen_pawn-8", model_dir: "/m",
        active_requests: 0, max_concurrency: 12, max_num_seqs: 16, gpu_memory_utilization: 0.28,
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(pol), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const h = await queenHealth();
    expect(h.status).toBe("ok");

    const p1 = await queenPolicy(FEN, [], 8);
    const p2 = await queenPolicy(FEN, [], 8);
    expect(p1).toEqual(p2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("caches /v1/analyze and batches only uncached moves in queenExplainMoves", async () => {
    const analysis: QueenAnalysis = {
      fen: FEN, side_to_move: "black", best_move_uci: "f8e7", best_move_san: "Be7",
      move_source: "best_move", promising_moves: [], lc0_top_moves: [],
      lc0_wdl: null, critical_line: { uci: ["f8e7"], san: ["Be7"], steps: [], full_line_legal: true },
      evaluation: { text: "Equal.", root_pov: "0.00", winrate: 0.5 },
      analysis: "Solid reply.", raw_text: "", candidate_explanations: [],
      usage: { generated_tokens: 50, finish_reason: "stop", latency_ms: 200 },
    };
    const evalResp: QueenEvaluateResponse = {
      fen: FEN, side_to_move: "black", lc0_wdl: null, lc0_top_moves: [],
      root_analysis: null, evaluations: [mockReview("f8c5", "Bc5"), mockReview("g8f6", "Nf6")], evaluation: null,
    };
    const evalSecond: QueenEvaluateResponse = {
      fen: FEN, side_to_move: "black", lc0_wdl: null, lc0_top_moves: [],
      root_analysis: null, evaluations: [mockReview("d7d5", "d5")], evaluation: mockReview("d7d5", "d5"),
    };

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(analysis), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(evalResp), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(evalSecond), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    expect(await queenAnalyze(FEN)).toEqual(analysis);
    expect(await queenAnalyze(FEN)).toEqual(analysis);

    await queenExplainMoves(FEN, ["f8c5", "g8f6"]);
    const batch = await queenExplainMoves(FEN, ["f8c5", "d7d5"]);
    expect(batch.map((r) => r.move_uci)).toEqual(["f8c5", "d7d5"]);
    expect(JSON.parse(String(fetchMock.mock.calls[2]![1]!.body)).moves).toEqual(["d7d5"]);
  });

  it("identifies aborted calls and surfaces server HTTP details", async () => {
    const controller = new AbortController();
    controller.abort();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new DOMException("Aborted", "AbortError")));
    await expect(queenPolicy(FEN, [], 8, controller.signal)).rejects.toSatisfy(isAbortError);

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: "Illegal move" }), { status: 400 })));
    await expect(queenExplainMoves(FEN, ["e1e8"])).rejects.toThrow("Illegal move");
  });
});
