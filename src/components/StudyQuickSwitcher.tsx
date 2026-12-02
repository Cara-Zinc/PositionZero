import { studyNumber, studyTitle } from "../lib/studyLabels";
import { usePopover } from "../lib/usePopover";
import { useI18n } from "../lib/i18n";
import type { Study } from "../types";

export function StudyQuickSwitcher({ current, studies, onSelect }: {
  current: Study; studies: Study[]; onSelect: (study: Study) => void;
}) {
  const { t } = useI18n();
  const { open, setOpen, panelRef, triggerRef } = usePopover();
  return <div className="study-switcher" ref={panelRef}>
    <button type="button" ref={triggerRef} className="switch-trigger" aria-haspopup="dialog" aria-expanded={open}
      onClick={() => setOpen(!open)}><b>{studyNumber(current)}</b> <span>{studyTitle(current)}</span> ▾</button>
    {open && <div className="switch-panel" role="dialog" aria-label={t("Switch archive")}>
      <h2>{t("Switch archive")}</h2>
      {!studies.length && <p>{t("No filed positions.")}</p>}
      {studies.map(study => <button type="button" key={study.id} aria-current={study.id === current.id}
        onClick={() => { setOpen(false); triggerRef.current?.focus(); onSelect(study); }}>
        <b>{studyNumber(study)}</b> {studyTitle(study)}</button>)}
    </div>}
  </div>;
}
