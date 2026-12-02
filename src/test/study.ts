import { Chess } from "chess.js";
import type { Study } from "../types";

export function sampleStudy(overrides: Partial<Study> = {}): Study {
  const fen = new Chess().fen();
  const date = "2026-01-01T00:00:00Z";
  return {
    id: "six", cardNumber: 6, title: "Quiet center", sourceType: "fen", rootFen: fen,
    currentFen: fen, sourceGameId: null, accountId: null, originalPgn: null, moveTree: [],
    notes: "Watch the knight", tags: [], createdAt: date, updatedAt: date, ...overrides,
  };
}
