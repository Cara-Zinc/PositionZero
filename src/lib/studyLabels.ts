import type { Study } from "../types";
import { t } from "./i18n";

export const DEFAULT_TITLE_TAG = "title:default";

export function studyTitle(study: Study) {
  if (study.id === "transient") return t("Unfiled position");
  if (study.tags.includes(DEFAULT_TITLE_TAG)) {
    return t(study.sourceType === "vision" ? "Recognized position" : "Imported position");
  }
  return study.title;
}

export function studyNumber(study: Study) {
  return study.id === "transient" ? "PZ—ZERO" : `PZ—${String(study.cardNumber).padStart(4, "0")}`;
}
