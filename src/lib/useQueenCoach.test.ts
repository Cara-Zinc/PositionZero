import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QueenAnalysis, QueenEvaluateResponse, QueenMoveReview, QueenPolicy } from "../types";
import { clearPolicyMemo } from "./queen";
import { clearAnalysisCache } from "./storage";
import { useQueenCoach, type CoachMove } from "./useQueenCoach";

const FEN_BEFORE = "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3";
const FEN_AFTER_BC5 = "r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4";

const HEALTH = {
  status: "ok" as const,
  model_name: "queen_pawn-8",
  model_dir: "/models/queen_pawn-8",
  active_requests: 0,
  max_concurrency: 12,
  max_num_seqs: 16,
  gpu_memory_utilization: 0.28,
};

const POLICY_BEFORE: QueenPolicy = {
  fen: FEN_BEFORE,
  side_to_move: "black",
  is_terminal: false,
  outcome: null,
  lc0_wdl: { win: 0.2, draw: 0.6, loss: 0.2, expected_score: 0.5 },
  lc0_top_moves: [
    { uci: "f8c5", san: "Bc5", prob: 0.55, logit: 2.4 },
    { uci: "g8f6", san: "Nf6", prob: 0.35, logit: 1.9 },
  ],
  latency_ms: 15,
};

const POLICY_AFTER: QueenPolicy = {
  fen: FEN_AFTER_BC5,
  side_to_move: "white",
  is_terminal: false,
  outcome: null,
  lc0_wdl: { win: 0.2, draw: 0.6, loss: 0.2, expected_score: 0.5 },
  lc0_top_moves: [{ uci: "d2d3", san: "d3", prob: 0.45, logit: 2.0 }],
  latency_ms: 15,
};

const BC5_REVIEW: QueenMoveReview = {
  move_uci: "f8c5",
  move_san: "Bc5",
  after_fen: FEN_AFTER_BC5,
  is_terminal: false,
  outcome: null,
  lc0_expected_score_before: 0.5,
  lc0_expected_score_after: 0.5,
  lc0_score_delta: 0,
  opponent_best_move_uci: "d2d3",
  opponent_best_move_san: "d3",
  opponent_promising_moves: [],
  opponent_critical_line: null,
  opponent_evaluation: null,
  mover_pov_evaluation: { text: null, root_pov: "+0.00", winrate: 0.5 },
  analysis: "Bc5 develops actively.",
  raw_text: "",
  usage: { generated_tokens: 80, finish_reason: "stop", latency_ms: 500 },
};

const ANALYSIS_AFTER: QueenAnalysis = {
  fen: FEN_AFTER_BC5,
  side_to_move: "white",
  best_move_uci: "d2d3",
  best_move_san: "d3",
  move_source: "best_move",
  promising_moves: [],
  lc0_top_moves: POLICY_AFTER.lc0_top_moves,
  lc0_wdl: POLICY_AFTER.lc0_wdl,
  critical_line: { uci: ["d2d3"], san: ["d3"], steps: [], full_line_legal: true },
  evaluation: { text: "Balanced.", root_pov: "+0.00", winrate: 0.5 },
  analysis: "d3 supports e4 solidly.",
  raw_text: "",
  candidate_explanations: [],
  usage: { generated_tokens: 100, finish_reason: "stop", latency_ms: 800 },
};

function stubQueenFetch() {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/health")) {
      return new Response(JSON.stringify(HEALTH), { status: 200 });
    }
    if (url.endsWith("/v1/policy")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as { fen?: string };
      const pol = body.fen === FEN_BEFORE ? POLICY_BEFORE : POLICY_AFTER;
      return new Response(JSON.stringify(pol), { status: 200 });
    }
    if (url.endsWith("/v1/evaluate-move")) {
      const resp: QueenEvaluateResponse = {
        fen: FEN_BEFORE,
        side_to_move: "black",
        lc0_wdl: POLICY_BEFORE.lc0_wdl,
        lc0_top_moves: POLICY_BEFORE.lc0_top_moves,
        root_analysis: null,
        evaluations: [BC5_REVIEW],
        evaluation: BC5_REVIEW,
      };
      return new Response(JSON.stringify(resp), { status: 200 });
    }
    if (url.endsWith("/v1/analyze")) {
      return new Response(JSON.stringify(ANALYSIS_AFTER), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  });
}

describe("useQueenCoach", () => {
  beforeEach(async () => {
    clearPolicyMemo();
    await clearAnalysisCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("suspends policy and automatic analysis outside the workspace", async () => {
    const request = stubQueenFetch();
    vi.stubGlobal("fetch", request);
    const { result, rerender, unmount } = renderHook(({ active }) => useQueenCoach(FEN_BEFORE, [], null, active), { initialProps: { active: true } });
    await waitFor(() => expect(result.current[0].connection).toBe("ready"));
    act(() => { result.current[1].setAutoAsk(true); result.current[1].setMode("explore"); });
    rerender({ active: false });
    request.mockClear();
    await new Promise(resolve => setTimeout(resolve, 1050));
    expect(request).not.toHaveBeenCalled();
    unmount();
  });

  it("does not duplicate lastMoveBestReview when the student played the best move, and resets state on clearCache", async () => {
    vi.stubGlobal("fetch", stubQueenFetch());
    const lastMove: CoachMove = { uci: "f8c5", san: "Bc5", fenBefore: FEN_BEFORE, historyBefore: [] };
    const { result } = renderHook(() => useQueenCoach(FEN_AFTER_BC5, [FEN_BEFORE], lastMove));

    await waitFor(() => expect(result.current[0].connection).toBe("ready"));
    await waitFor(() => expect(result.current[0].lastMoveBest?.uci).toBe("f8c5"));

    act(() => {
      result.current[1].reviewLastMove();
    });

    await waitFor(() => expect(result.current[0].lastMoveReview?.move_uci).toBe("f8c5"));
    expect(result.current[0].lastMoveBestReview).toBeNull();

    act(() => {
      result.current[1].clearCache();
    });

    expect(result.current[0].policy).toBeNull();
    expect(result.current[0].lastMoveReview).toBeNull();
    expect(result.current[0].analysis).toBeNull();
  });

  it("only triggers autoAsk in Explore mode (not while Solve first is hidden)", async () => {
    const fetchMock = stubQueenFetch();
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useQueenCoach(FEN_AFTER_BC5, [FEN_BEFORE], null));

    await waitFor(() => expect(result.current[0].connection).toBe("ready"));

    act(() => {
      result.current[1].setAutoAsk(true);
    });

    await new Promise((resolve) => setTimeout(resolve, 1_100));
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/v1/analyze"))).toBe(false);

    act(() => {
      result.current[1].setMode("explore");
    });

    await waitFor(() => expect(result.current[0].analysis?.best_move_uci).toBe("d2d3"), { timeout: 3_000 });
  });
});
