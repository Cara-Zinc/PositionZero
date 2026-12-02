import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sampleStudy } from "./test/study";
import * as storage from "./lib/storage";
import App from "./App";

vi.mock("./lib/vision", () => ({ recognizeBoard: vi.fn() }));

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url.includes("/data/openings")
    ? new Response("{}") : new Response("", { status: 503 })));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function button(name: string | RegExp) {
  return screen.getByRole("button", { name });
}

it("starts in the archive, opens a temporary board, and returns from review to its source", async () => {
  render(<App />);
  expect(screen.getByRole("heading", { name: "Position archive" })).toBeVisible();
  expect(fetch).not.toHaveBeenCalledWith(expect.stringContaining("/v1/policy"), expect.anything());
  fireEvent.click(button(/^Review/));
  fireEvent.click(await screen.findByText("Return to archive"));
  fireEvent.click(button("Free board"));
  expect(button(/PZ—ZERO/)).toHaveTextContent("Unfiled position");
  fireEvent.click(button(/^Review/));
  fireEvent.click(await screen.findByText("Return to workspace"));
  expect(button(/PZ—ZERO/)).toBeVisible();
  fireEvent.click(button("← Archive"));
  expect(await storage.listStudies()).toHaveLength(0);
});

it("imports FEN into the workspace and switches interface language in place", async () => {
  render(<App />);
  fireEvent.click(button("中文"));
  fireEvent.click(button("+ 导入新局面"));
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.click(dialog.getByRole("button", { name: "FEN" }));
  const input = dialog.getByRole("textbox");
  fireEvent.change(input, { target: { value: "oops" } });
  fireEvent.click(dialog.getByText("打开局面"));
  expect(dialog.getByRole("alert")).toHaveTextContent("FEN 无效");
  fireEvent.change(input, { target: { value: sampleStudy().rootFen } });
  fireEvent.click(dialog.getByText("打开局面"));
  expect(await screen.findByRole("button", { name: /PZ—0001.*导入的局面/ })).toBeVisible();
  expect(screen.getByText("制作训练卡")).toBeVisible();
  fireEvent.click(button("English"));
  expect(button(/PZ—0001/)).toHaveTextContent("Imported position");
  fireEvent.click(button("← Archive"));
  fireEvent.click(button("Rename"));
  fireEvent.change(screen.getByRole("textbox", { name: "Archive title" }), { target: { value: "Study in English" } });
  fireEvent.click(button("Save"));
  await screen.findByText("Study in English");
  fireEvent.click(button("中文"));
  expect(button(/PZ—0001/)).toHaveTextContent("Study in English");
  expect(await storage.listStudies()).toHaveLength(1);
});

it("orders pending note writes, renames and confirmed deletes, including associated cards", async () => {
  const study = sampleStudy();
  await storage.saveStudy(study);
  await storage.saveCard({ id: "card", studyId: study.id, promptFen: study.rootFen, acceptedMoves: ["e2e4"],
    forcingLine: ["e2e4"], motifTags: [], dueAt: study.createdAt, intervalDays: 0, lapses: 0, createdAt: study.createdAt, updatedAt: study.updatedAt });
  const realSave = storage.saveStudy;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const save = vi.spyOn(storage, "saveStudy").mockImplementationOnce(async next => { await held; await realSave(next); });
  const remove = vi.spyOn(storage, "deleteStudy");
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Quiet center/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "YOUR NOTE" }), { target: { value: "updated note" } });
  fireEvent.click(button("← Archive"));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  fireEvent.click(button("Rename"));
  fireEvent.change(screen.getByRole("textbox", { name: "Archive title" }), { target: { value: "Renamed" } });
  fireEvent.click(button("Save"));
  await act(async () => { release(); await held; });
  await waitFor(() => expect(button(/Renamed/)).toHaveTextContent("updated note"));
  expect((await storage.listStudies())[0]).toMatchObject({ title: "Renamed", notes: "updated note" });
  fireEvent.click(button(/Renamed/));
  fireEvent.change(screen.getByRole("textbox", { name: "YOUR NOTE" }), { target: { value: "final note" } });
  fireEvent.click(button("← Archive"));
  fireEvent.click(button("Delete"));
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(button("Confirm delete"));
  await screen.findByText("No filed positions.");
  expect(button(/^Review/)).toHaveTextContent("0");
  await new Promise(resolve => setTimeout(resolve, 210));
  expect(await storage.listStudies()).toEqual([]);
  expect(await storage.listCards()).toEqual([]);
});

it("flushes both sides of a quick switch and the last edit on unmount", async () => {
  await storage.saveStudy(sampleStudy());
  await storage.saveStudy(sampleStudy({ id: "other", cardNumber: 7, title: "Other" }));
  const { unmount } = render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Quiet center/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "YOUR NOTE" }), { target: { value: "first" } });
  fireEvent.click(button(/PZ—0006/));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Other/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "YOUR NOTE" }), { target: { value: "second" } });
  unmount();
  await waitFor(async () => expect((await storage.listStudies()).map(item => item.notes).sort()).toEqual(["first", "second"]));
});

it("locks the eval bar until reveal, follows the board flip and remembers hiding it across mounts", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/health")) return Response.json({ status: "ok", model_name: "Queen" });
    if (url.endsWith("/v1/policy")) return Response.json({
      fen: JSON.parse(String(init?.body)).fen, is_terminal: false, outcome: null,
      lc0_wdl: { win: 0.7, draw: 0.2, loss: 0.1, expected_score: 0.8 },
      lc0_top_moves: [{ uci: "e2e4", san: "e4", prob: 1, logit: 1 }],
    });
    return Response.json({});
  }));
  const first = render(<App />);
  fireEvent.click(button("Free board"));
  expect(screen.getByRole("img", { name: /hidden while solving/ })).toBeEmptyDOMElement();
  await waitFor(() => expect(button("Show answer")).toBeEnabled());
  fireEvent.click(button("Show answer"));
  const bar = screen.getByRole("img", { name: "LC0 expected score for White: 80%" });
  expect(bar.nextElementSibling).toHaveClass("board-frame");
  fireEvent.click(button("Flip"));
  expect(bar).toHaveAttribute("data-bottom", "b");
  fireEvent.click(screen.getByRole("tab", { name: "Explore" }));
  expect(bar).toHaveTextContent("80%");
  fireEvent.click(screen.getByRole("tab", { name: "Solve first" }));
  expect(screen.getByRole("img", { name: /hidden while solving/ })).toBeEmptyDOMElement();
  fireEvent.click(screen.getByRole("tab", { name: "Explore" }));
  expect(screen.getByRole("img", { name: /LC0 expected score/ })).toBeVisible();
  fireEvent.click(button("Eval bar"));
  expect(first.container.querySelector(".board-stage")?.children).toHaveLength(1);
  first.unmount();
  const second = render(<App />);
  fireEvent.click(button("Free board"));
  expect(button("Eval bar")).toHaveAttribute("aria-pressed", "false");
  expect(second.container.querySelector(".eval-bar")).toBeNull();
  fireEvent.click(button("Eval bar"));
  expect(button("Eval bar")).toHaveAttribute("aria-pressed", "true");
});

it.each([
  ["7k/6Q1/5K2/8/8/8/8/8 b - - 0 1", "1-0", "1-0", "White wins", "100%"],
  ["8/8/8/8/8/5k2/6q1/7K w - - 0 1", "0-1", "0-1", "Black wins", "0%"],
  ["7k/5Q2/6K1/8/8/8/8/8 b - - 0 1", "1/2-1/2", "0.0", "Draw", "50%"],
])("reveals a terminal %s in Solve first as soon as policy arrives", async (fen, outcome, label, description, fill) => {
  await storage.saveStudy(sampleStudy({ rootFen: fen, currentFen: fen }));
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/health")) return Response.json({ status: "ok", model_name: "Queen" });
    if (url.endsWith("/v1/policy")) return Response.json({
      fen, is_terminal: true, outcome, lc0_wdl: null, lc0_top_moves: [],
    });
    return Response.json({});
  }));
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Quiet center/ }));
  const bar = await screen.findByRole("img", { name: description });
  expect(bar).toHaveTextContent(label);
  expect(bar.querySelector(".eval-white")).toHaveStyle({ height: fill });
  expect(screen.getByRole("tab", { name: "Solve first" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByText("GAME OVER").closest("section")).toHaveTextContent(outcome);
  expect(screen.queryByText("Evaluation hidden while solving")).toBeNull();
  expect(screen.queryByRole("button", { name: "Show answer" })).toBeNull();
});
