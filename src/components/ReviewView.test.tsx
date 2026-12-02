import { resetLocale } from "../lib/i18n";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Study, TrainingCard } from "../types";
import { ReviewView } from "./ReviewView";

const BLACK_FEN = "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3";

const STUDY: Study = {
  id: "s1",
  cardNumber: 7,
  title: "Italian defense",
  sourceType: "pgn",
  sourceGameId: null,
  accountId: null,
  rootFen: BLACK_FEN,
  currentFen: BLACK_FEN,
  originalPgn: null,
  moveTree: [],
  notes: "",
  tags: [],
  createdAt: "2026-11-26T00:00:00Z",
  updatedAt: "2026-11-26T00:00:00Z",
};

const CARD: TrainingCard = {
  id: "c1",
  studyId: "s1",
  promptFen: BLACK_FEN,
  acceptedMoves: ["f8c5"],
  forcingLine: ["f8c5", "d2d3", "g8f6"],
  motifTags: ["DEVELOPMENT"],
  dueAt: "2026-11-26T00:00:00Z",
  intervalDays: 0,
  lapses: 0,
  createdAt: "2026-11-26T00:00:00Z",
  updatedAt: "2026-11-26T00:00:00Z",
};

describe("ReviewView", () => {
  afterEach(cleanup);

  it("orients the board for the side to move and renders forcing lines in SAN", () => {
    render(
      <ReviewView
        cards={[CARD]}
        studies={[STUDY]}
        inverted
        onGrade={vi.fn()}
        onExit={vi.fn()}
      />,
    );

    expect(screen.getByText(/BLACK TO MOVE/i)).toBeInTheDocument();
    expect(screen.getByText(/DEVELOPMENT/)).toBeInTheDocument();
    // Black-oriented board has h1 at top-left (data-board-index="0").
    const firstSquare = document.querySelector<HTMLButtonElement>('[data-board-index="0"]');
    expect(firstSquare?.getAttribute("aria-label")).toMatch(/^h1/);

    fireEvent.click(screen.getByRole("button", { name: /reveal line/i }));
    expect(screen.getByText("Line revealed.")).toBeInTheDocument();
    expect(screen.getByText(/3… Bc5\s+4\. d3\s+4… Nf6/)).toBeInTheDocument();
  });
});

it.each(["archive", "study"] as const)("keeps the origin in the %s back button and completion action", returnTo => {
  resetLocale("zh");
  const props = { studies: [STUDY], returnTo, onExit: vi.fn(), onGrade: vi.fn() };
  const { rerender, unmount } = render(<ReviewView cards={[CARD]} {...props} />);
  const origin = returnTo === "archive" ? "档案馆" : "详情实验室";
  expect(screen.getByRole("button", { name: "← " + origin })).toBeVisible();
  rerender(<ReviewView cards={[]} {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "返回" + origin }));
  expect(props.onExit).toHaveBeenCalledOnce();
  unmount();
});
