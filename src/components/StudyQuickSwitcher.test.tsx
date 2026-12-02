import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { sampleStudy } from "../test/study";
import { StudyQuickSwitcher } from "./StudyQuickSwitcher";

afterEach(cleanup);
it("switches archives and dismisses on Escape or an outside pointer", () => {
  const current = sampleStudy();
  const other = sampleStudy({ id: "other", title: "Other", cardNumber: 7 });
  const onSelect = vi.fn();
  render(<StudyQuickSwitcher current={current} studies={[current, other]} onSelect={onSelect} />);
  const trigger = screen.getByRole("button", { name: /PZ—0006/ });
  fireEvent.click(trigger);
  fireEvent.keyDown(document, { key: "Escape" });
  expect(trigger).toHaveFocus();
  fireEvent.click(trigger);
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(trigger);
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Other/ }));
  expect(onSelect).toHaveBeenCalledWith(other);
  expect(screen.queryByRole("dialog")).toBeNull();
});
