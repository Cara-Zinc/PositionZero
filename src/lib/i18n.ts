import { useSyncExternalStore } from "react";
import { chinese } from "./translations";

export type Locale = "zh" | "en";
export type Message = keyof typeof chinese;
const key = "position-zero.locale";
const listeners = new Set<() => void>();

function initialLocale(): Locale {
  try {
    const saved = localStorage.getItem(key);
    if (saved === "zh" || saved === "en") return saved;
  } catch { /* Storage is optional. */ }
  return globalThis.navigator?.language?.toLowerCase().startsWith("zh") ? "zh" : "en";
}

let locale = initialLocale();
export const getLocale = () => locale;

export function resetLocale(override?: Locale) {
  locale = override ?? initialLocale();
  if (typeof document !== "undefined") document.documentElement.lang = locale === "zh" ? "zh-CN" : "en";
  for (const listener of listeners) listener();
}
resetLocale(locale);

export function setLocale(value: Locale) {
  try { localStorage.setItem(key, value); } catch { /* Still update the current session. */ }
  resetLocale(value);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useLocale() {
  return useSyncExternalStore(subscribe, getLocale, getLocale);
}

export function t(message: Message, params: Record<string, string | number> = {}) {
  const template = locale === "en" ? message : chinese[message];
  return template.replace(/\{(\w+)\}/g, (match, name) => String(params[name] ?? match));
}

// Existing archives and engine responses can also contain user-authored text.
export function localizeKnown(text: string) {
  return Object.hasOwn(chinese, text) ? t(text as Message) : text;
}

export function useI18n() {
  return { locale: useLocale(), t };
}
