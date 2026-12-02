import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { QueenPolicy } from "../types";
import { resetLocale } from "../lib/i18n";
import { EvalBar } from "./EvalBar";

afterEach(cleanup);
const fen = "8/8/1k6/8/8/1P6/1K6/8 b - - 0 1";
const policy: QueenPolicy = { fen, side_to_move: "black", is_terminal: false, outcome: null, latency_ms: 1,
  lc0_wdl: { win: 0.7, draw: 0.2, loss: 0.1, expected_score: 0.8 }, lc0_top_moves: [] };

it("omits the score, fill and accessible description while solving", () => {
  resetLocale("zh");
  const props = { fen, policy, analysis: null, orientation: "w" as const };
  const view = render(<EvalBar {...props} revealed={false} />);
  const bar = screen.getByRole("img", { name: "解题中已隐藏局势" });
  expect(bar).toBeEmptyDOMElement();
  expect(bar).toHaveAttribute("title", "解题中已隐藏局势");
  view.rerender(<EvalBar {...props} revealed />);
  expect(screen.getByRole("img", { name: /黑方得分率：80%/ })).toHaveTextContent("80%");
});

it.each(["w", "b"] as const)("aligns both scores with their fills when %s is at the bottom", orientation => {
  const props = { fen, policy, analysis: null, orientation, revealed: true };
  const view = render(<EvalBar {...props} />);
  expect(screen.getByRole("img")).toHaveAttribute("data-bottom", orientation);
  expect(screen.getByText("80%")).toHaveAttribute("data-end", orientation === "b" ? "bottom" : "top");
  view.rerender(<EvalBar {...props} policy={{ ...policy, is_terminal: true, outcome: "1-0" }} />);
  expect(screen.getByText("1-0")).toHaveAttribute("data-end", orientation === "w" ? "bottom" : "top");
  expect(view.container.querySelector(".eval-white")).toHaveStyle({ height: "100%" });
});

it("explains the mate distance in Chinese and anchors it to the winning end", () => {
  resetLocale("zh");
  const analysis = { fen, evaluation: { root_pov: "-M5", winrate: 0, text: null } };
  render(<EvalBar fen={fen} orientation="b" policy={policy} analysis={analysis} revealed />);
  const bar = screen.getByRole("img", { name: "白方 · 5 步将杀" });
  expect(bar).toHaveAttribute("title", "白方 · 5 步将杀");
  expect(screen.getByText("M05")).toHaveAttribute("data-end", "top");
  expect(screen.getByText("M05")).toHaveAttribute("data-side", "w");
});
