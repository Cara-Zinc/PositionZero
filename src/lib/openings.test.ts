import { afterEach, expect, it, vi } from "vitest";
import { Chess } from "chess.js";
import { sampleStudy } from "../test/study";
import { parsePgnText } from "./pgn";
import { epdKey, loadOpeningBook, resolveStudyOpening } from "./openings";

afterEach(() => vi.unstubAllGlobals());

it("resolves the deepest recorded opening and respects the workspace cursor", () => {
  const [game] = parsePgnText('[Event "Opening test"]\n\n1. e4 e5 2. Nf3 Nc6 *');
  const first = { eco: "B00", name: "King's Pawn" };
  const second = { eco: "C20", name: "King's Pawn Game" };
  const book = { [epdKey(game.moves[0].fenAfter)]: first, [epdKey(game.moves[1].fenAfter)]: second };
  const study = sampleStudy({ moveTree: game.moves });
  expect(resolveStudyOpening(study, book)).toEqual(second);
  expect(resolveStudyOpening(study, book, 1)).toEqual(first);
  const separate = new Chess();
  separate.move("d4");
  expect(resolveStudyOpening({ ...study, currentFen: separate.fen() }, { ...book, [epdKey(separate.fen())]: first })).toEqual(first);
});

it("falls back to PGN headers after leaving the book", () => {
  expect(resolveStudyOpening(sampleStudy({ originalPgn: '[ECO "C44"]\n[Opening "Scotch"]\n[Variation "Classical"]' }), {}))
    .toEqual({ eco: "C44", name: "Scotch, Classical" });
});

it("retries a failed download and a failed JSON parse", async () => {
  const request = vi.fn().mockResolvedValueOnce(new Response("", { status: 503 }))
    .mockResolvedValueOnce(new Response("invalid")).mockResolvedValueOnce(new Response("{}"));
  vi.stubGlobal("fetch", request);
  await expect(loadOpeningBook()).rejects.toThrow();
  await expect(loadOpeningBook()).rejects.toThrow();
  await expect(loadOpeningBook()).resolves.toEqual({});
  await loadOpeningBook();
  expect(request).toHaveBeenCalledTimes(3);
});
