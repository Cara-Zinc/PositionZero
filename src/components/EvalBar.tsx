import type { Color, QueenAnalysis, QueenPolicy } from "../types";
import { evalReading } from "../lib/evalBar";
import { useI18n } from "../lib/i18n";

interface Props {
  fen: string;
  orientation: Color;
  analysis: Pick<QueenAnalysis, "fen" | "evaluation"> | null;
  policy: QueenPolicy | null;
  revealed: boolean;
}

export function EvalBar({ fen, orientation, analysis, policy, revealed }: Props) {
  const { t } = useI18n();
  if (!revealed) {
    const message = t("Evaluation hidden while solving");
    return <div className="eval-bar is-locked" role="img" aria-label={message} title={message} />;
  }
  const { advantageSide, label, description, whitePercent } = evalReading(fen, analysis, policy);
  const labelSide = advantageSide ?? "w";
  return <div className="eval-bar" data-bottom={orientation} role="img" aria-label={description} title={description}>
    <span className="eval-white" style={{ height: whitePercent + "%" }} />
    <b className="eval-label" data-side={labelSide} data-end={labelSide === orientation ? "bottom" : "top"}>{label}</b>
  </div>;
}
