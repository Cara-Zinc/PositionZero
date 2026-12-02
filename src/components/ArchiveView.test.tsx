import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { sampleStudy } from "../test/study";
import { ArchiveView } from "./ArchiveView";
import type { TrainingCard } from "../types";

afterEach(cleanup);
function archive() {
  const six = sampleStudy();
  const seven = sampleStudy({ id: "seven", cardNumber: 7, title: "Endgame", notes: "", sourceType: "vision", currentFen: "broken" });
  const onRename = vi.fn().mockResolvedValue(undefined);
  const onRemove = vi.fn().mockResolvedValue(undefined);
  const card: TrainingCard = { id: "due", studyId: six.id, dueAt: six.createdAt, createdAt: six.createdAt, updatedAt: six.createdAt,
    intervalDays: 0, lapses: 0, forcingLine: [], acceptedMoves: [], motifTags: [], promptFen: six.rootFen };
  render(<ArchiveView studies={[six, seven]} openings={new Map([[six.id, { eco: "C45", name: "Scotch" }]])} cards={[card]}
    onOpen={vi.fn()} onFree={vi.fn()} onClear={vi.fn()} onImport={vi.fn()} {...{ onRename, onRemove }} />);
  return { onRename, onRemove };
}

it("shows standard thumbnails, handles malformed placement, and combines search with filters", () => {
  archive();
  const [first, second] = screen.getAllByRole("article");
  expect(first.querySelector('img[src="/pieces/clker/white-king.svg"]')).toBeTruthy();
  expect(second.querySelectorAll(".mini-board > span")).toHaveLength(64);
  expect(second.querySelector("img")).toBeNull();
  expect(first.querySelector("button button")).toBeNull();
  expect(first).toHaveTextContent("1 due");
  const search = screen.getByRole("searchbox");
  for (const query of ["Quiet", "PZ-0006", "０００６", "C45", "scotch", "knight"]) {
    fireEvent.change(search, { target: { value: query } });
    expect(screen.getAllByRole("article")).toEqual([first]);
  }
  for (const dash of ["-", "—"]) {
    fireEvent.change(search, { target: { value: dash } });
    expect(screen.getByText("No matching archives.")).toBeVisible();
  }
  fireEvent.change(search, { target: { value: "Quiet" } });
  fireEvent.click(screen.getByRole("button", { name: "Screenshot" }));
  expect(screen.getByText("No matching archives.")).toBeVisible();
  fireEvent.click(screen.getByText("Reset filters"));
  for (const filter of ["PGN", "FEN", "Screenshot", "Due for review"]) {
    fireEvent.click(screen.getByRole("button", { name: filter }));
    expect(screen.queryAllByRole("article")).toHaveLength(filter === "PGN" ? 0 : 1);
  }
});

it("requires a nonblank rename and explicit deletion confirmation", async () => {
  const { onRename, onRemove } = archive();
  const first = within(screen.getAllByRole("article")[0]);
  fireEvent.click(first.getByText("Rename"));
  fireEvent.change(first.getByRole("textbox"), { target: { value: "   " } });
  expect(first.getByText("Save")).toBeDisabled();
  fireEvent.keyDown(first.getByRole("textbox"), { key: "Escape", isComposing: true });
  expect(first.getByRole("textbox")).toBeVisible();
  fireEvent.keyDown(first.getByRole("textbox"), { key: "Escape" });
  expect(onRename).not.toHaveBeenCalled();
  fireEvent.click(first.getByText("Rename"));
  fireEvent.change(first.getByRole("textbox"), { target: { value: "Unused" } });
  fireEvent.mouseDown(first.getByText("Cancel"));
  fireEvent.click(first.getByText("Cancel"));
  expect(onRename).not.toHaveBeenCalled();
  fireEvent.click(first.getByText("Rename"));
  fireEvent.change(first.getByRole("textbox"), { target: { value: "  Refiled  " } });
  fireEvent.submit(first.getByRole("textbox").closest("form")!);
  expect(onRename).toHaveBeenCalledWith("six", "Refiled");
  fireEvent.click(await first.findByText("Delete"));
  expect(first.getByRole("button", { name: "Cancel" })).toHaveFocus();
  fireEvent.keyDown(first.getByRole("button", { name: "Cancel" }), { key: "Escape" });
  expect(first.queryByText("Confirm delete")).toBeNull();
  fireEvent.click(first.getByText("Delete"));
  expect(onRemove).not.toHaveBeenCalled();
  fireEvent.click(first.getByText("Confirm delete"));
  expect(onRemove).toHaveBeenCalledWith("six");
  await first.findByText("Rename");
});
