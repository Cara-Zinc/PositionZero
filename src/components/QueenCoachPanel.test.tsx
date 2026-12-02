import { resetLocale } from "../lib/i18n";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { QueenAnalysis, QueenMoveReview, QueenPolicy } from "../types";
import type { QueenCoachActions, QueenCoachState } from "../lib/useQueenCoach";
import { QueenCoachPanel } from "./QueenCoachPanel";

const ITALIAN_BLACK = "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3";
const AFTER_D5 = "r1bqkbnr/ppp2ppp/2n5/3pp3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4";

const POLICY: QueenPolicy = {
  fen: ITALIAN_BLACK,
  side_to_move: "black",
  is_terminal: false,
  outcome: null,
  lc0_wdl: { win: 0.16, draw: 0.66, loss: 0.18, expected_score: 0.49 },
  lc0_top_moves: [
    { uci: "f8c5", san: "Bc5", prob: 0.5, logit: 2.3 },
    { uci: "g8f6", san: "Nf6", prob: 0.39, logit: 2.0 },
    { uci: "d7d6", san: "d6", prob: 0.02, logit: -1.1 },
  ],
  latency_ms: 20,
};

const ANALYSIS: QueenAnalysis = {
  fen: ITALIAN_BLACK,
  side_to_move: "black",
  best_move_uci: "f8e7",
  best_move_san: "Be7",
  move_source: "best_move",
  promising_moves: [{ uci: "f8e7", san: "Be7", source: "best_move", lc0_prob: 0.01 }],
  lc0_top_moves: POLICY.lc0_top_moves,
  lc0_wdl: POLICY.lc0_wdl,
  critical_line: {
    uci: ["f8e7", "d2d3", "g8f6"],
    san: ["Be7", "d3", "Nf6"],
    steps: [],
    full_line_legal: true,
  },
  evaluation: { text: "Equal position.", root_pov: "-0.10", winrate: 0.48 },
  analysis: "Be7 develops peacefully and prepares to castle kingside.",
  raw_text: "",
  candidate_explanations: [],
  usage: { generated_tokens: 180, finish_reason: "stop", latency_ms: 12000 },
};

const D5_REVIEW: QueenMoveReview = {
  move_uci: "d7d5",
  move_san: "d5",
  after_fen: AFTER_D5,
  is_terminal: false,
  outcome: null,
  lc0_expected_score_before: 0.49,
  lc0_expected_score_after: 0.2,
  lc0_score_delta: -0.29,
  opponent_best_move_uci: "c4d5",
  opponent_best_move_san: "Bxd5",
  opponent_promising_moves: [],
  opponent_critical_line: {
    uci: ["c4d5", "g8f6"],
    san: ["Bxd5", "Nf6"],
    steps: [],
    full_line_legal: true,
  },
  opponent_evaluation: null,
  mover_pov_evaluation: { text: null, root_pov: "-1.48", winrate: 0.19 },
  analysis: "White takes on d5 with gain of time against the knight.",
  raw_text: "",
  usage: { generated_tokens: 150, finish_reason: "stop", latency_ms: 15000 },
};

function makeState(overrides: Partial<QueenCoachState> = {}): QueenCoachState {
  return {
    url: "http://127.0.0.1:18765",
    connection: "ready",
    modelName: "queen_pawn-8",
    message: null,
    mode: "solve",
    hintLevel: 0,
    autoAsk: false,
    policy: POLICY,
    policyError: null,
    analysis: null,
    analysisJob: null,
    analysisError: null,
    explanations: {},
    explainJobs: {},
    explainErrors: {},
    lastMove: null,
    lastMoveDelta: null,
    lastMoveBest: null,
    lastMoveReview: null,
    lastMoveBestReview: null,
    lastMoveJob: null,
    lastMoveError: null,
    ...overrides,
  };
}

function makeActions(overrides: Partial<QueenCoachActions> = {}): QueenCoachActions {
  return {
    ask: vi.fn(),
    cancelAnalysis: vi.fn(),
    explain: vi.fn(),
    reviewLastMove: vi.fn(),
    reviewMove: vi.fn(),
    cancelReview: vi.fn(),
    setMode: vi.fn(),
    setHintLevel: vi.fn(),
    setAutoAsk: vi.fn(),
    setUrl: vi.fn(),
    reconnect: vi.fn(),
    clearCache: vi.fn(),
    ...overrides,
  };
}

describe("QueenCoachPanel", () => {
  afterEach(cleanup);

  it("hides candidates in Solve first mode and steps through the hint ladder", () => {
    const actions = makeActions();
    const { rerender } = render(
      <QueenCoachPanel
        fen={ITALIAN_BLACK}
        coach={makeState({ mode: "solve", hintLevel: 0 })}
        actions={actions}
        insight={null}
        onPlayMove={vi.fn()}
        onPlayLine={vi.fn()}
        onMakeCard={vi.fn()}
        canMakeCard
      />,
    );

    expect(screen.queryByText(/LC0 expectation/i)).toBeNull();
    expect(screen.queryByLabelText(/White wins/i)).toBeNull();
    expect(screen.queryByText("CANDIDATE MOVES")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /1 · which piece/i }));
    expect(actions.setHintLevel).toHaveBeenCalledWith(1);

    rerender(
      <QueenCoachPanel
        fen={ITALIAN_BLACK}
        coach={makeState({ mode: "solve", hintLevel: 1 })}
        actions={actions}
        insight={null}
        onPlayMove={vi.fn()}
        onPlayLine={vi.fn()}
        onMakeCard={vi.fn()}
        canMakeCard
      />,
    );
    expect(screen.getByText(/look at the piece on/i)).toHaveTextContent("f8");

    fireEvent.click(screen.getByRole("button", { name: /2 · candidates/i }));
    expect(actions.setHintLevel).toHaveBeenCalledWith(2);

    rerender(
      <QueenCoachPanel
        fen={ITALIAN_BLACK}
        coach={makeState({ mode: "solve", hintLevel: 2, explanations: { f8c5: D5_REVIEW } })}
        actions={actions}
        insight={null}
        onPlayMove={vi.fn()}
        onPlayLine={vi.fn()}
        onMakeCard={vi.fn()}
        canMakeCard
      />,
    );
    expect(screen.getByText("ONE OF THESE IS BEST")).toBeInTheDocument();
    expect(screen.queryByText(/LC0 50%/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /why \/ why not\?/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Opponent's best answer/i)).not.toBeInTheDocument();
  });

  it("disables per-candidate explanation button when Queen is not ready", () => {
    render(
      <QueenCoachPanel
        fen={ITALIAN_BLACK}
        coach={makeState({ mode: "explore", connection: "offline" })}
        actions={makeActions()}
        insight={null}
        onPlayMove={vi.fn()}
        onPlayLine={vi.fn()}
        onMakeCard={vi.fn()}
        canMakeCard={false}
      />,
    );
    const explainButtons = screen.getAllByRole("button", { name: /why \/ why not\?/i });
    expect(explainButtons.length).toBeGreaterThan(0);
    for (const button of explainButtons) expect(button).toBeDisabled();
  });

  it("avoids spoiling the best move on a blunder in Solve mode and offers Undo & retry", () => {
    const onUndoLastMove = vi.fn();
    const actions = makeActions();
    render(
      <QueenCoachPanel
        fen={AFTER_D5}
        coach={makeState({
          mode: "solve",
          lastMove: { uci: "d7d5", san: "d5", fenBefore: ITALIAN_BLACK, historyBefore: [] },
          lastMoveDelta: -0.29,
          lastMoveBest: { uci: "f8c5", san: "Bc5" },
        })}
        actions={actions}
        insight={null}
        onPlayMove={vi.fn()}
        onPlayLine={vi.fn()}
        onUndoLastMove={onUndoLastMove}
        onMakeCard={vi.fn()}
        canMakeCard
      />,
    );

    expect(screen.getByText("Blunder")).toBeInTheDocument();
    expect(screen.queryByText(/Preferred:/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /undo & retry/i }));
    expect(onUndoLastMove).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /ask queen why/i }));
    expect(actions.reviewLastMove).toHaveBeenCalledTimes(1);
  });

  it("plays critical line prefixes and candidate refutations in Explore mode", () => {
    const onPlayLine = vi.fn();
    const actions = makeActions();
    render(
      <QueenCoachPanel
        fen={ITALIAN_BLACK}
        coach={makeState({
          mode: "explore",
          analysis: ANALYSIS,
          explanations: { d7d5: D5_REVIEW },
        })}
        actions={actions}
        insight={null}
        onPlayMove={vi.fn()}
        onPlayLine={onPlayLine}
        onMakeCard={vi.fn()}
        canMakeCard
      />,
    );

    expect(screen.getByText("CANDIDATE MOVES")).toBeInTheDocument();
    expect(screen.getByText("QUEEN'S EXPLANATION")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "4. d3" }));
    expect(onPlayLine).toHaveBeenCalledWith(["f8e7", "d2d3"]);

    fireEvent.click(screen.getByRole("button", { name: /explain top 3/i }));
    expect(actions.explain).toHaveBeenCalledWith(["f8e7", "f8c5", "g8f6"]);
  });
});

it("localizes the connection state and keeps the card action in the footer", () => {
  resetLocale("zh");
  const { unmount } = render(<QueenCoachPanel fen={ITALIAN_BLACK}
    coach={makeState({ connection: "initializing", message: "Loading weights in English" })}
    actions={makeActions()} insight={null} onPlayMove={vi.fn()} onPlayLine={vi.fn()} onMakeCard={vi.fn()} canMakeCard={false} />);
  expect(screen.getByText("初始化")).toHaveClass("state-starting");
  expect(screen.getByText(/正在 GPU 上加载/)).toBeVisible();
  expect(screen.queryByText("Loading weights in English")).toBeNull();
  expect(screen.getByRole("button", { name: "制作训练卡" }).closest("footer")).toBeTruthy();
  unmount();
});

it("localizes waiting estimates and latency seconds consistently in Chinese", () => {
  resetLocale("zh");
  const { rerender, unmount } = render(<QueenCoachPanel fen={ITALIAN_BLACK}
    coach={makeState({
      mode: "explore",
      analysisJob: { startedAt: Date.now() },
      lastMove: { uci: "d7d5", san: "d5", fenBefore: ITALIAN_BLACK, historyBefore: [] },
      lastMoveJob: { startedAt: Date.now() },
    })}
    actions={makeActions()} insight={null} onPlayMove={vi.fn()} onPlayLine={vi.fn()} onMakeCard={vi.fn()} canMakeCard />);
  expect(screen.getByText(/通常需 45–60 秒/)).toBeVisible();
  expect(screen.getByText(/通常需 60–80 秒/)).toBeVisible();

  rerender(<QueenCoachPanel fen={ITALIAN_BLACK}
    coach={makeState({ mode: "explore", analysis: ANALYSIS })}
    actions={makeActions()} insight={null} onPlayMove={vi.fn()} onPlayLine={vi.fn()} onMakeCard={vi.fn()} canMakeCard />);
  expect(screen.getByText("180 词元 · 12 秒")).toBeVisible();
  unmount();
});

it("switches the assessment, plan and all three move reviews together without losing notation or paragraphs", () => {
  resetLocale("zh");
  const coach = makeState({
    mode: "explore",
    analysis: { ...ANALYSIS, analysis: "14...Be7 prepares to castle kingside (+0.35).\n\nBlack controls the center." },
    explanations: { f8c5: D5_REVIEW },
    lastMove: { uci: "d7d5", san: "d5", fenBefore: ITALIAN_BLACK, historyBefore: [] },
    lastMoveReview: D5_REVIEW, lastMoveBestReview: D5_REVIEW,
  });
  const { unmount } = render(<QueenCoachPanel fen={ITALIAN_BLACK} coach={coach} actions={makeActions()} insight={null}
    onPlayMove={vi.fn()} onPlayLine={vi.fn()} onMakeCard={vi.fn()} canMakeCard />);
  expect(screen.getByText("局势均衡。")).toBeVisible();
  expect(screen.getByText("14...Be7 准备短易位 (+0.35)。")).toBeVisible();
  expect(screen.getAllByText("白方在 d5 吃子并抢先攻击马。")).toHaveLength(3);
  const plan = screen.getByText("2 ¶").closest("details")!;
  fireEvent.click(within(plan).getByRole("button", { name: "原文" }));
  expect(screen.getByText("Equal position.")).toBeVisible();
  expect(screen.getByText("14...Be7 prepares to castle kingside (+0.35).")).toBeVisible();
  expect(screen.getAllByText(D5_REVIEW.analysis)).toHaveLength(3);
  expect(screen.getByText("2 ¶")).toBeVisible();
  fireEvent.click(within(plan).getByRole("button", { name: "译文" }));
  expect(screen.getByText("黑方控制中心。")).toBeVisible();
  unmount();
});

it("renders original English scores intact when splitting a single paragraph", () => {
  const text = "14...Be7 is +0.35. A quiet move.";
  const { unmount } = render(<QueenCoachPanel fen={ITALIAN_BLACK} coach={makeState({ mode: "explore", analysis: { ...ANALYSIS, analysis: text } })}
    actions={makeActions()} insight={null} onPlayMove={vi.fn()} onPlayLine={vi.fn()} onMakeCard={vi.fn()} canMakeCard />);
  expect(screen.getByText(text)).toBeVisible();
  expect(screen.queryByRole("button", { name: /original|translation/i })).toBeNull();
  unmount();
});

it("keeps a local toggle when only the last move review or terminal assessment is available", () => {
  resetLocale("zh");
  const props = { fen: ITALIAN_BLACK, actions: makeActions(), insight: null, onPlayMove: vi.fn(),
    onPlayLine: vi.fn(), onMakeCard: vi.fn(), canMakeCard: true };
  const coach = makeState({ lastMoveReview: D5_REVIEW,
    lastMove: { uci: "d7d5", san: "d5", fenBefore: ITALIAN_BLACK, historyBefore: [] } });
  const view = render(<QueenCoachPanel {...props} coach={coach} />);
  const review = view.container.querySelector("details.coach-reasoning")!;
  fireEvent.click(review.querySelector("summary")!);
  fireEvent.click(within(review as HTMLElement).getByRole("button", { name: "原文" }));
  expect(screen.getByText(D5_REVIEW.analysis)).toBeVisible();
  view.rerender(<QueenCoachPanel {...props} coach={makeState({ policy: { ...POLICY, is_terminal: true, outcome: "1-0" },
    analysis: { ...ANALYSIS, evaluation: { text: "Checkmate in 0.", root_pov: "-M0", winrate: 0 } } })} />);
  fireEvent.click(screen.getByRole("button", { name: "译文" }));
  expect(screen.getByText("0 步将杀。")).toBeVisible();
  view.unmount();
});
