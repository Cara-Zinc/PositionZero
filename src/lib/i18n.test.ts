import { afterEach, expect, it, vi } from "vitest";
import { getLocale, resetLocale, setLocale, t } from "./i18n";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.removeItem("position-zero.locale");
  resetLocale("en");
});

it.each([["zh-Hans", "zh"], ["zh-TW", "zh"], ["fr-FR", "en"]])("detects %s at startup", (language, expected) => {
  vi.spyOn(navigator, "language", "get").mockReturnValue(language);
  resetLocale();
  expect(getLocale()).toBe(expected);
  expect(document.documentElement.lang).toBe(expected === "zh" ? "zh-CN" : "en");
});

it("persists a manual choice over the system language and ignores invalid preferences", () => {
  vi.spyOn(navigator, "language", "get").mockReturnValue("en");
  setLocale("zh");
  resetLocale("en");
  resetLocale();
  expect(t("{count} due", { count: 2 })).toBe("2 张待复习");
  localStorage.setItem("position-zero.locale", "invalid");
  resetLocale();
  expect(getLocale()).toBe("en");
});
