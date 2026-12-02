import { afterEach, expect, it, vi } from "vitest";
import { parsePgnText } from "./pgn";
import { evalReading, readEvalBarVisible, saveEvalBarVisible } from "./evalBar";

const white = "8/8/1k6/8/8/1P6/1K6/8 w - - 0 1";
const black = white.replace(" w ", " b ");
function analysis(fen: string, root_pov: string | null, winrate: number | null = null) {
  return { fen, evaluation: { root_pov, winrate, text: null } };
}
const policy = { fen: black, is_terminal: false, outcome: null,
  lc0_wdl: { win: 0.1, draw: 0.2, loss: 0.7, expected_score: 0.2 } };

it.each([
  [white, "+1.35", 0.8, "+1.35", 80, "w"],
  [black, "+1.35", 0.8, "-1.35", 20, "b"],
  [black, "-0.80", 0.3, "+0.80", 70, "w"],
  [white, "+9.00", 1, "+9.00", 95, "w"],
  [black, "+9.00", 1, "-9.00", 5, "b"],
  [black, "+0.00", 0.5, "0.00", 50, null],
] as const)("projects %s %s to White's perspective", (fen, score, rate, label, fraction, side) => {
  const value = evalReading(fen, analysis(fen, score, rate), policy);
  expect(value).toMatchObject({ label, advantageSide: side });
  expect(value.whitePercent).toBeCloseTo(fraction);
});

it.each([
  [white, "+M5", "M05", 100, "White · Mate in 5"],
  [black, "-M5", "M05", 100, "White · Mate in 5"],
  [white, "-M10", "M10", 0, "Black · Mate in 10"],
  [black, "+M10", "M10", 0, "Black · Mate in 10"],
  [black, "+M0", "0-1", 0, "Black wins"],
  [black, "-M0", "1-0", 100, "White wins"],
] as const)("assigns mate to the winning side for %s %s", (fen, score, label, whitePercent, description) => {
  expect(evalReading(fen, analysis(fen, score), null)).toMatchObject({ label, whitePercent, description });
});

it.each([["1-0", 100, "1-0"], ["0-1", 0, "0-1"], ["1/2-1/2", 50, "0.0"]] as const)(
  "prioritizes terminal outcome %s over Queen and LC0", (outcome, whitePercent, label) => {
    expect(evalReading(black, analysis(black, "-M2"), { ...policy, is_terminal: true, outcome }))
      .toMatchObject({ whitePercent, label });
  });

it("falls back to current LC0 expected score, including draws, and rejects stale positions", () => {
  expect(evalReading(black, analysis(white, "+M2"), policy)).toMatchObject({
    whitePercent: 80, advantageSide: "w", label: "80%", description: "LC0 expected score for White: 80%",
  });
  expect(evalReading(white, null, { ...policy, fen: white })).toMatchObject({ whitePercent: 20, advantageSide: "b", label: "80%" });
  expect(evalReading(white, null, policy)).toMatchObject({ whitePercent: 50, label: "—" });
});

it("accepts Queen's normalized double-push FEN for both LC0 and deep analysis", () => {
  const imported = parsePgnText('[Event "Double push"]\n\n1. e4 e5 2. Nf3 Nc6 *')[0].moves[0].fenAfter;
  const responseFen = imported.replace(" e3 ", " - ");
  expect(imported).toContain(" e3 ");
  const spaced = "  " + imported.replaceAll(" ", "  ") + "  ";
  expect(evalReading(spaced, null, { ...policy, fen: responseFen })).toMatchObject({ label: "80%", advantageSide: "w" });
  expect(evalReading(spaced, analysis(responseFen, "+M5"), null)).toMatchObject({ label: "M05", advantageSide: "b" });
});

it("keeps legal en passant rights and the halfmove clock in the position identity", () => {
  const legal = "4k3/8/8/8/3pP3/8/8/4K3 b - e3 0 1";
  for (const stale of [legal.replace(" e3 ", " - "), legal.replace("0 1", "99 1")]) {
    expect(evalReading(legal, analysis(stale, "-M5"), { ...policy, fen: stale }).label).toBe("—");
  }
});

it("handles incomplete Queen evaluations without inventing a mate", () => {
  const reading = evalReading(black, analysis(black, "+2.40"), policy);
  expect(reading.label).toBe("-2.40");
  expect(reading.whitePercent).toBeLessThan(50);
  expect(evalReading(black, analysis(black, null, 1), policy)).toMatchObject({ label: "100%", whitePercent: 5 });
  expect(evalReading(black, analysis(black, "?", null), policy).label).toBe("80%");
});

afterEach(() => { vi.restoreAllMocks(); localStorage.removeItem("position-zero.eval-bar"); });
it("defaults to visible, restores the choice and tolerates blocked storage", () => {
  expect(readEvalBarVisible()).toBe(true);
  saveEvalBarVisible(false);
  expect(readEvalBarVisible()).toBe(false);
  saveEvalBarVisible(true);
  expect(readEvalBarVisible()).toBe(true);
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error(); });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error(); });
  expect(readEvalBarVisible()).toBe(true);
  expect(() => saveEvalBarVisible(false)).not.toThrow();
});
