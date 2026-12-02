import { useI18n, t, localizeKnown } from "../lib/i18n";
import { translateChess } from "../lib/chessTranslate";
import { createContext, useContext, useEffect, useState } from "react";
import type { CoachInsight, QueenMoveReview, QueenWdl } from "../types";
import { assessmentRevealed, type QueenCoachActions, type QueenCoachState } from "../lib/useQueenCoach";
import {
  VERDICTS, mergeCandidates, numberedSanChips, paragraphs, percent, principalLine, recommendedMove,
  sideName, signedPercent, turnOf, verdictFromDelta, whiteWdl, type CoachCandidate, type Verdict,
} from "../lib/teaching";

interface QueenCoachPanelProps {
  fen: string;
  coach: QueenCoachState;
  actions: QueenCoachActions;
  insight: CoachInsight | null;
  onPlayMove: (uci: string) => void;
  onPlayLine: (ucis: string[]) => void;
  onUndoLastMove?: () => void;
  onMakeCard: () => void;
  canMakeCard: boolean;
}

/** Seconds since `startedAt`, re-rendering once per second while a job runs. */
function useElapsed(startedAt: number | null | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!startedAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  return startedAt ? Math.max(0, Math.round((now - startedAt) / 1000)) : 0;
}

function WdlBar({ wdl, fen }: { wdl: QueenWdl; fen: string }) {
  const white = whiteWdl(wdl, turnOf(fen));
  return <div className="wdl" aria-label={t("White wins {w}, draw {d}, Black wins {b}", { w: percent(white.win), d: percent(white.draw), b: percent(white.loss) })}>
    <div className="wdl-bar" aria-hidden="true">
      <span className="wdl-white" style={{ flexGrow: white.win }} />
      <span className="wdl-draw" style={{ flexGrow: white.draw }} />
      <span className="wdl-black" style={{ flexGrow: white.loss }} />
    </div>
    <div className="wdl-legend">
      <span>{t("White")} {percent(white.win)}</span><span>{t("Draw")} {percent(white.draw)}</span><span>{t("Black")} {percent(white.loss)}</span>
    </div>
  </div>;
}

function VerdictBadge({ verdict }: { verdict: Verdict }) {
  return <span className={`verdict verdict-${verdict}`}><b>{VERDICTS[verdict].glyph}</b>{localizeKnown(VERDICTS[verdict].label)}</span>;
}

function Waiting({ startedAt, label, expected, onCancel }: { startedAt: number; label: string; expected: string; onCancel: () => void }) {
  const elapsed = useElapsed(startedAt);
  return <div className="coach-waiting" role="status">
    <span className="coach-spinner" aria-hidden="true" />
    <div><strong>{label}</strong><small>{t("{elapsed}s · usually {expected}", { elapsed, expected })}</small></div>
    <button type="button" onClick={onCancel}>{t("Cancel")}</button>
  </div>;
}

const Translation = createContext<{ translated: boolean; toggle?: () => void }>({ translated: false });

function TranslationToggle() {
  const { translated, toggle } = useContext(Translation);
  return toggle && <button type="button" className="coach-link" onClick={toggle}>
    {translated ? t("Original") : t("Translation")}
  </button>;
}

function Reasoning({ text, open = false, title = t("Queen's reasoning") }: { text: string; open?: boolean; title?: string }) {
  const { translated } = useContext(Translation);
  const blocks = paragraphs(text);
  if (!blocks.length) return null;
  return <details className="coach-reasoning" open={open}>
    <summary>{title}<span>{blocks.length} ¶</span></summary>
    <TranslationToggle />
    {blocks.map((block, index) => <p key={index}>{translated ? translateChess(block) : block}</p>)}
  </details>;
}

function LineChips({ sans, ucis, startFen, onPlayLine, label }: {
  sans: string[]; ucis: string[]; startFen?: string | null; onPlayLine?: (ucis: string[]) => void; label: string;
}) {
  if (!sans.length) return null;
  const chips = numberedSanChips(startFen, sans.slice(0, 10));
  return <ol className="line-chips" aria-label={label}>
    {chips.map((chip, index) => <li key={`${index}-${chip.san}`}>
      {onPlayLine
        ? <button type="button" onClick={() => onPlayLine(ucis.slice(0, index + 1))} title={t("Play the line up to here")}>{chip.label}</button>
        : <span>{chip.label}</span>}
    </li>)}
  </ol>;
}

function ReviewBody({ review, isBest, onPlayLine }: { review: QueenMoveReview; isBest: boolean; onPlayLine?: (ucis: string[]) => void }) {
  const verdict = verdictFromDelta(review.lc0_score_delta, isBest);
  const line = review.opponent_critical_line;
  return <div className="review-body">
    <div className="review-topline">
      <VerdictBadge verdict={verdict} />
      <span className="review-score">{signedPercent(review.lc0_score_delta)} {t("pts")}{review.mover_pov_evaluation?.root_pov ? ` · Queen ${review.mover_pov_evaluation.root_pov}` : ""}</span>
    </div>
    {review.is_terminal
      ? <p className="review-reply">{t("The game ends here ({outcome}).", { outcome: review.outcome ?? "—" })}</p>
      : review.opponent_best_move_san && <p className="review-reply">{t("Opponent's best answer:")} <strong>{review.opponent_best_move_san}</strong></p>}
    {line && line.san.length > 0 && <LineChips sans={line.san} ucis={line.uci} startFen={review.after_fen} onPlayLine={onPlayLine} label={t("What happens next")} />}
    <Reasoning text={review.analysis} title={t("Why, according to Queen")} />
  </div>;
}

function CandidateRow({
  candidate, rank, revealed, ready, review, job, error, onPlay, onPlayLine, onExplain,
}: {
  candidate: CoachCandidate; rank: number; revealed: boolean; ready: boolean;
  review?: QueenMoveReview; job?: { startedAt: number }; error?: string;
  onPlay: () => void; onPlayLine: (ucis: string[]) => void; onExplain: () => void;
}) {
  const elapsed = useElapsed(job?.startedAt);
  return <article className="candidate">
    <div className="candidate-rank">{revealed ? String(rank).padStart(2, "0") : "··"}</div>
    <div className="candidate-main">
      <div className="candidate-topline">
        <strong>{candidate.san}</strong>
        {revealed && <span className="candidate-tags">
          {candidate.tags.includes("queen-best") && <i className="tag tag-strong">{t("Queen's pick")}</i>}
          {candidate.tags.includes("queen-idea") && <i className="tag">{t("Queen idea")}</i>}
          {candidate.lc0Prob !== null && <i className="tag tag-plain">LC0 {percent(candidate.lc0Prob)}</i>}
        </span>}
      </div>
      {revealed && candidate.lc0Prob !== null && <div className="candidate-prob" aria-hidden="true"><span style={{ width: `${Math.max(2, candidate.lc0Prob * 100)}%` }} /></div>}
      <div className="candidate-actions">
        {revealed && <button type="button" onClick={onExplain} disabled={!ready || Boolean(job) || Boolean(review)}>
          {job ? t("Thinking {n}s…", { n: elapsed }) : review ? t("Explained") : t("Why / why not?")}
        </button>}
        <button type="button" onClick={onPlay}>{t("Play move")}</button>
      </div>
      {revealed && error && <p className="coach-error">{t("Move review failed. Try again.")}</p>}
      {revealed && review && <ReviewBody review={review} isBest={candidate.tags.includes("queen-best")} onPlayLine={(ucis) => onPlayLine([candidate.uci, ...ucis])} />}
    </div>
  </article>;
}

export function QueenCoachPanel({
  fen, coach, actions, insight, onPlayMove, onPlayLine, onUndoLastMove, onMakeCard, canMakeCard,
}: QueenCoachPanelProps) {
  const { locale } = useI18n();
  const [original, setOriginal] = useState(false);
  const translated = locale === "zh" && !original;
  const [urlDraft, setUrlDraft] = useState(coach.url);
  useEffect(() => setUrlDraft(coach.url), [coach.url]);

  const turn = turnOf(fen);
  const solving = coach.mode === "solve";
  const revealed = assessmentRevealed(coach);
  const showCandidates = !solving || coach.hintLevel >= 2;
  const ready = coach.connection === "ready";
  const analysis = coach.analysis;
  const candidates = mergeCandidates(coach.policy, analysis, 5);
  const listed = revealed ? candidates : [...candidates].slice(0, 3).sort((a, b) => a.san.localeCompare(b.san));
  const recommended = recommendedMove(coach.policy, analysis);
  const plan = principalLine(analysis);
  const terminal = coach.policy?.is_terminal;
  const stateLabel = coach.analysisJob || coach.lastMoveJob || Object.keys(coach.explainJobs).length ? "thinking" : coach.connection;
  const lastDelta = coach.lastMoveDelta ?? coach.lastMoveReview?.lc0_score_delta ?? null;
  const lastVerdict = coach.lastMove && lastDelta !== null
    ? verdictFromDelta(lastDelta, coach.lastMoveBest?.uci === coach.lastMove.uci)
    : null;
  const lastNeedsAttention = lastVerdict === "inaccuracy" || lastVerdict === "mistake" || lastVerdict === "blunder";
  const unexplained = candidates.slice(0, 3).map((candidate) => candidate.uci)
    .filter((uci) => !coach.explanations[uci] && !coach.explainJobs[uci]);

  return (
    <aside className="analysis-panel coach-panel" aria-label={t("Queen coach")}>
      <Translation.Provider value={{ translated, toggle: locale === "zh" ? () => setOriginal(value => !value) : undefined }}>
      <div className="coach-scroll">
      <div className="panel-heading">
        <div>
          <span className="eyebrow">{t("QUEEN COACH")}</span>
          <h2>{coach.modelName || "queen_pawn-8"}</h2>
        </div>
        <span className={`engine-state state-${stateLabel === "thinking" ? "thinking" : stateLabel === "ready" ? "ready" : stateLabel === "offline" ? "error" : "starting"}`}>{t(stateLabel)}</span>
      </div>

      {!ready && <div className="engine-notice coach-offline">
        <p>{coach.connection === "initializing"
          ? t("Queen is loading on the GPU (about 30 s).")
          : coach.connection === "connecting" ? t("Connecting to the Queen server…") : t("Queen server unavailable.")}</p>
        {coach.connection === "offline" && <p className="coach-hint">{t("Start")} <code>server/queen-api/run_server.sh</code> {t("on the GPU host, then forward the port")} <code>ssh -L 18765:127.0.0.1:18765 &lt;gpu-host&gt;</code></p>}
        <button type="button" onClick={actions.reconnect}>{t("Retry")}</button>
      </div>}

      <div className="coach-modes" role="tablist" aria-label={t("Coaching mode")}>
        <button type="button" role="tab" aria-selected={solving} className={solving ? "is-active" : ""} onClick={() => actions.setMode("solve")}>{t("Solve first")}</button>
        <button type="button" role="tab" aria-selected={!solving} className={!solving ? "is-active" : ""} onClick={() => actions.setMode("explore")}>{t("Explore")}</button>
      </div>

      <section className="coach-section coach-position" aria-label={t("Position assessment")}>
        <div className="coach-section-head">
          <span className="eyebrow">{terminal ? t("GAME OVER") : t(turn === "w" ? "WHITE TO MOVE" : "BLACK TO MOVE")}</span>
          {revealed && coach.policy?.lc0_wdl && <small>{t("LC0 expectation")} {percent(coach.policy.lc0_wdl.expected_score)}</small>}
        </div>
        {!revealed ? <p className="coach-muted">{t("Evaluation hidden while solving")}</p>
          : terminal && coach.policy?.outcome ? <p className="coach-muted">{t("The game ends here ({outcome}).", { outcome: coach.policy.outcome })}</p>
          : coach.policy?.lc0_wdl ? <WdlBar wdl={coach.policy.lc0_wdl} fen={fen} /> : <p className="coach-muted">{coach.policyError ? t("Position assessment failed.") : (ready ? t("Reading the position…") : t("Win/draw/loss appears once Queen is connected."))}</p>}
        {revealed && analysis?.evaluation?.text && <div className="coach-section-head">
          <p className="coach-eval"><b>{analysis.evaluation.root_pov}</b> {translated ? translateChess(analysis.evaluation.text) : analysis.evaluation.text}</p>
          <TranslationToggle />
        </div>}
      </section>

      {coach.lastMove && <section className="coach-section coach-last-move" aria-label={t("Last move review")}>
        <div className="coach-section-head">
          <span className="eyebrow">{t("LAST MOVE ·")} {coach.lastMove.san}</span>
          {lastVerdict && <VerdictBadge verdict={lastVerdict} />}
        </div>
        {lastVerdict && <p className="coach-muted">
          {lastNeedsAttention && solving && !coach.lastMoveReview
            ? t("This gives up ground. Undo to try another move, or ask Queen what it allows.")
            : localizeKnown(VERDICTS[lastVerdict].advice)}
          {lastDelta !== null && t(" ({delta} pts for {side})", { delta: signedPercent(lastDelta), side: localizeKnown(sideName(turnOf(coach.lastMove.fenBefore))) })}
        </p>}
        {lastNeedsAttention && (!solving || coach.lastMoveReview) && coach.lastMoveBest && (
          <p className="coach-muted">{t("Preferred:")} <strong>{coach.lastMoveBest.san}</strong>.</p>
        )}
        {coach.lastMoveReview ? <>
          <ReviewBody review={coach.lastMoveReview} isBest={coach.lastMoveBest?.uci === coach.lastMove.uci} onPlayLine={onPlayLine} />
          {coach.lastMoveBestReview && <div className="coach-compare">
            <span className="eyebrow">{t("COMPARE ·")} {coach.lastMoveBestReview.move_san}</span>
            <ReviewBody review={coach.lastMoveBestReview} isBest />
          </div>}
        </> : coach.lastMoveJob
          ? <Waiting startedAt={coach.lastMoveJob.startedAt} label={t("Queen is reviewing {move}", { move: coach.lastMove.san })} expected={t("60–80 s")} onCancel={actions.cancelReview} />
          : <div className="coach-row-actions">
            {lastNeedsAttention && solving && onUndoLastMove && (
              <button type="button" className="coach-button" onClick={onUndoLastMove}>{t("↺ Undo & retry")}</button>
            )}
            <button type="button" className="coach-button" onClick={actions.reviewLastMove} disabled={!ready}>
              {lastNeedsAttention && solving ? t("Ask Queen why") : t("Ask Queen about {move}", { move: coach.lastMove.san })}
            </button>
          </div>}
        {coach.lastMoveError && <p className="coach-error">{t("Move review failed. Try again.")}</p>}
      </section>}

      {!terminal && solving && coach.hintLevel < 3 && <section className="coach-section coach-solve" aria-label={t("Find the move")}>
        <span className="eyebrow">{t("YOUR TURN")}</span>
        <h3>{t("Find the best move for {side}.", { side: localizeKnown(sideName(turn)) })}</h3>
        <p className="coach-muted">{t("Play it on the board — Queen will check it. Stuck? Take a hint.")}</p>
        <div className="hint-ladder">
          <button type="button" onClick={() => actions.setHintLevel(1)} disabled={coach.hintLevel >= 1 || !recommended}>{t("1 · Which piece?")}</button>
          <button type="button" onClick={() => actions.setHintLevel(2)} disabled={coach.hintLevel >= 2 || !candidates.length}>{t("2 · Candidates")}</button>
          <button type="button" onClick={() => actions.setHintLevel(3)} disabled={!recommended}>{t("Show answer")}</button>
        </div>
        {coach.hintLevel >= 1 && recommended && <p className="coach-hint">{t("Look at the piece on")} <strong>{recommended.uci.slice(0, 2)}</strong> {t("(marked on the board).")}</p>}
      </section>}

      {!terminal && showCandidates && <section className="coach-section coach-candidates" aria-label={t("Candidate moves")}>
        <div className="coach-section-head">
          <span className="eyebrow">{revealed ? t("CANDIDATE MOVES") : t("ONE OF THESE IS BEST")}</span>
          {revealed && unexplained.length > 0 && <button type="button" className="coach-link" onClick={() => actions.explain(unexplained)} disabled={!ready}>{t("Explain top {n}", { n: unexplained.length })}</button>}
        </div>
        {listed.length === 0
          ? <p className="coach-muted">{ready ? t("Waiting for candidates…") : t("Connect Queen to see candidates.")}</p>
          : listed.map((candidate, index) => <CandidateRow
            key={candidate.uci}
            candidate={candidate}
            rank={index + 1}
            revealed={revealed}
            ready={ready}
            review={coach.explanations[candidate.uci]}
            job={coach.explainJobs[candidate.uci]}
            error={coach.explainErrors[candidate.uci]}
            onPlay={() => onPlayMove(candidate.uci)}
            onPlayLine={onPlayLine}
            onExplain={() => actions.explain([candidate.uci])}
          />)}
      </section>}

      {!terminal && revealed && <section className="coach-section coach-plan" aria-label={t("Queen's plan")} aria-live="polite">
        <span className="eyebrow">{t("QUEEN'S EXPLANATION")}</span>
        {analysis ? <>
          <h3>{analysis.best_move_san ?? "—"} <small>{analysis.move_source === "best_move" ? "" : `(${localizeKnown(analysis.move_source.replace(/_/g, " "))})`}</small></h3>
          {plan.length > 1 && <>
            <small className="coach-muted">{t("Critical line — click a move to play up to it")}</small>
            <LineChips sans={analysis.critical_line.san} ucis={analysis.critical_line.uci} startFen={fen} onPlayLine={onPlayLine} label={t("Critical line")} />
          </>}
          <Reasoning text={analysis.analysis} open />
          <small className="coach-muted">{t("{tokens} tokens · {seconds} s", { tokens: analysis.usage.generated_tokens, seconds: (analysis.usage.latency_ms / 1000).toFixed(0) })}</small>
        </> : coach.analysisJob
          ? <Waiting startedAt={coach.analysisJob.startedAt} label={t("Queen is reading the position")} expected={t("45–60 s")} onCancel={actions.cancelAnalysis} />
          : <>
            <p className="coach-muted">{t("Queen explains plans, threats and the critical line in words. One explanation takes about a minute of GPU time and is saved for later.")}</p>
            <button type="button" className="coach-button" onClick={actions.ask} disabled={!ready}>{t("Ask Queen to explain")}</button>
          </>}
        {coach.analysisError && <p className="coach-error">{t("Analysis failed. Try again.")}</p>}
        {insight && insight.motif !== "ENGINE PREFERENCE" && <p className="coach-motif"><b>{localizeKnown(insight.motif)}</b> {insight.message}</p>}
        <label className="coach-toggle"><input type="checkbox" checked={coach.autoAsk} onChange={(event) => actions.setAutoAsk(event.target.checked)} /> {t("Ask automatically for every position")}</label>
      </section>}

      <details className="engine-settings coach-settings">
        <summary>{t("Queen server")} <span>{coach.url.replace(/^https?:\/\//, "")}</span></summary>
        <form className="coach-url" onSubmit={(event) => { event.preventDefault(); actions.setUrl(urlDraft); }}>
          <label>{t("API base URL")}<input value={urlDraft} onChange={(event) => setUrlDraft(event.target.value)} spellCheck={false} /></label>
          <button type="submit" className="settings-apply">{t("Connect")}</button>
        </form>
      </details>

      </div>
      </Translation.Provider>
      <footer className="coach-footer"><button
        type="button"
        className="primary-action"
        onClick={onMakeCard}
        disabled={!canMakeCard}
        title={canMakeCard ? t("Save this position as a spaced-repetition card") : t("Import a PGN, FEN, or image first (and connect Queen) to file training cards")}
      >
        {t("Make training card")}
      </button></footer>
    </aside>
  );
}
