import { useMemo, useState } from "react";
import { useI18n } from "../lib/i18n";
import type { OpeningRecord } from "../lib/openings";
import type { Study, TrainingCard } from "../types";
import { MiniBoard } from "./MiniBoard";
import { studyNumber, studyTitle } from "../lib/studyLabels";

type Filter = "all" | "pgn" | "fen" | "vision" | "due";
interface ArchiveProps {
  studies: Study[];
  busyIds?: string[];
  cards: TrainingCard[];
  openings: Map<string, OpeningRecord | null>;
  onOpen: (study: Study) => void;
  onRename: (id: string, title: string) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onFree: () => void;
  onImport: () => void;
  onClear: () => void;
}

function ArchiveCard({ study, opening, due, dateFormat, locked, onOpen, onRename, onRemove }: Pick<ArchiveProps, "onOpen" | "onRename" | "onRemove"> & {
  locked: boolean; study: Study; opening?: OpeningRecord | null; due: number; dateFormat: Intl.DateTimeFormat;
}) {
  const { t } = useI18n();
  const [edit, setEdit] = useState<"rename" | "delete" | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const updated = Date.parse(study.updatedAt);
  async function commit() {
    if (busy || !edit || (edit === "rename" && !draft.trim())) return;
    setBusy(true);
    setError(false);
    try {
      if (edit === "rename") await onRename(study.id, draft.trim());
      else await onRemove(study.id);
      setEdit(null);
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  return <article className="archive-card">
    <button className="archive-open" type="button" disabled={busy || locked} onClick={() => onOpen(study)}>
      <span className="archive-meta"><b>{studyNumber(study)}</b><span>{study.sourceType.toUpperCase()}</span></span>
      <span className="archive-summary"><MiniBoard fen={study.currentFen} />
        <span className="archive-details"><strong>{studyTitle(study)}</strong>
          <span>{opening ? [opening.eco, opening.name].filter(Boolean).join(" / ") : t("Unclassified opening")}</span>
          <small>{t("{count} plies", { count: study.moveTree.length })}</small>
        </span>
      </span>
      <span className="archive-notes">{study.notes || t("No notes yet.")}</span>
      <span className="archive-meta"><span>{t("{count} due", { count: due })}</span>
        <time dateTime={study.updatedAt}>{Number.isFinite(updated) ? dateFormat.format(updated) : "—"}</time></span>
    </button>
    <div className="archive-manage">
      {!edit && <>
        <button disabled={locked} onClick={() => { setDraft(studyTitle(study)); setEdit("rename"); }}>{t("Rename")}</button>
        <button disabled={locked} onClick={() => setEdit("delete")}>{t("Delete")}</button>
      </>}
      {edit && <form onSubmit={event => { event.preventDefault(); void commit(); }}
        onKeyDown={event => { if (event.nativeEvent.isComposing) return; if (!busy && event.key === "Escape") { setEdit(null); setError(false); } }}>
        {edit === "rename" ? <input autoFocus disabled={busy} aria-label={t("Archive title")} value={draft}
          onChange={event => setDraft(event.target.value)} /> : <span>{t("Delete archive and cards?")}</span>}
        <button type="submit" disabled={busy || (edit === "rename" && !draft.trim())}>{edit === "rename" ? t("Save") : t("Confirm delete")}</button>
        <button type="button" autoFocus={edit === "delete"} disabled={busy} onMouseDown={event => event.preventDefault()}
          onClick={() => { setEdit(null); setError(false); }}>{t("Cancel")}</button>
      </form>}
      {error && <span role="alert">{t("Could not update the archive. Try again.")}</span>}
    </div>
  </article>;
}

const filterLabels = { all: "All", pgn: "PGN", fen: "FEN", vision: "Screenshot", due: "Due for review" } as const;
function normalizeNumber(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[\s\p{Dash_Punctuation}]/gu, "");
}

export function ArchiveView({ studies, busyIds = [], cards, openings, onOpen, onRename, onRemove, onFree, onImport, onClear }: ArchiveProps) {
  const { locale, t } = useI18n();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const dateFormat = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }), [locale]);
  const due = new Map<string, number>();
  for (const card of cards) {
    if (Date.parse(card.dueAt) <= Date.now()) due.set(card.studyId, (due.get(card.studyId) ?? 0) + 1);
  }
  const needle = query.trim().toLowerCase();
  const numberNeedle = normalizeNumber(needle);
  const visible = studies.filter(study => {
    if (filter === "due" ? !due.get(study.id) : filter !== "all" && filter !== study.sourceType) return false;
    if (!needle) return true;
    const opening = openings.get(study.id);
    return [studyTitle(study), study.notes, opening?.name, opening?.eco].some(value => value?.toLowerCase().includes(needle))
      || (numberNeedle.length > 0 && normalizeNumber(studyNumber(study)).includes(numberNeedle));
  });
  return <main className="archive-home">
    <header className="archive-heading"><h1>{t("Position archive")}</h1>
      <div><button onClick={onFree}>{t("Free board")}</button><button className="primary-action" onClick={onImport}>{t("+ Import position")}</button></div>
    </header>
    <div className="archive-tools">
      <input type="search" aria-label={t("Search archives")} placeholder={t("Search title, PZ number, opening or notes")} value={query} onChange={e => setQuery(e.target.value)} />
      <div role="group" aria-label={t("Filter archives")}>{(Object.keys(filterLabels) as Filter[]).map(key =>
        <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{t(filterLabels[key])}</button>)}</div>
    </div>
    {visible.length ? <div className="archive-wall">{visible.map(study => <ArchiveCard key={study.id} study={study} locked={busyIds.includes(study.id)}
      opening={openings.get(study.id)} due={due.get(study.id) ?? 0} dateFormat={dateFormat} {...{ onOpen, onRename, onRemove }} />)}</div>
      : <section className="archive-empty"><h2>{studies.length ? t("No matching archives.") : t("No filed positions.")}</h2>
        {studies.length ? <button onClick={() => { setFilter("all"); setQuery(""); }}>{t("Reset filters")}</button>
          : <p>{t("Import a PGN, FEN or screenshot to file your first position, or explore the free board.")}</p>}</section>}
    <footer className="archive-footer"><span>{t("{count} archives", { count: studies.length })}</span><button onClick={onClear}>{t("Clear cache")}</button></footer>
  </main>;
}
