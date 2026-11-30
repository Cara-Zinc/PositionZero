import { useEffect, useState } from "react";
import type { CoachInsight, QueenMoveReview, QueenWdl } from "../types";
import type { QueenCoachActions, QueenCoachState } from "../lib/useQueenCoach";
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
  return <div className="wdl" aria-label={`White wins ${percent(white.win)}, draw ${percent(white.draw)}, Black wins ${percent(white.loss)}`}>
    <div className="wdl-bar" aria-hidden="true">
      <span className="wdl-white" style={{ flexGrow: white.win }} />
      <span className="wdl-draw" style={{ flexGrow: white.draw }} />
      <span className="wdl-black" style={{ flexGrow: white.loss }} />
    </div>
    <div className="wdl-legend">
      <span>White {percent(white.win)}</span><span>Draw {percent(white.draw)}</span><span>Black {percent(white.loss)}</span>
    </div>
  </div>;
}

function VerdictBadge({ verdict }: { verdict: Verdict }) {
  return <span className={`verdict verdict-${verdict}`}><b>{VERDICTS[verdict].glyph}</b>{VERDICTS[verdict].label}</span>;
}

function Waiting({ startedAt, label, expected, onCancel }: { startedAt: number; label: string; expected: string; onCancel: () => void }) {
  const elapsed = useElapsed(startedAt);
  return <div className="coach-waiting" role="status">
    <span className="coach-spinner" aria-hidden="true" />
    <div><strong>{label}</strong><small>{elapsed}s · usually {expected}</small></div>
    <button type="button" onClick={onCancel}>Cancel</button>
  </div>;
}

function Reasoning({ text, open = false, title = "Queen's reasoning" }: { text: string; open?: boolean; title?: string }) {
  const blocks = paragraphs(text);
  if (!blocks.length) return null;
  return <details className="coach-reasoning" open={open}>
    <summary>{title}<span>{blocks.length} ¶</span></summary>
    {blocks.map((block, index) => <p key={index}>{block}</p>)}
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
        ? <button type="button" onClick={() => onPlayLine(ucis.slice(0, index + 1))} title="Play the line up to here">{chip.label}</button>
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
      <span className="review-score">{signedPercent(review.lc0_score_delta)} pts{review.mover_pov_evaluation?.root_pov ? ` · Queen ${review.mover_pov_evaluation.root_pov}` : ""}</span>
    </div>
    {review.is_terminal
      ? <p className="review-reply">The game ends here ({review.outcome}).</p>
      : review.opponent_best_move_san && <p className="review-reply">Opponent's best answer: <strong>{review.opponent_best_move_san}</strong></p>}
    {line && line.san.length > 0 && <LineChips sans={line.san} ucis={line.uci} startFen={review.after_fen} onPlayLine={onPlayLine} label="What happens next" />}
    <Reasoning text={review.analysis} title="Why, according to Queen" />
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
          {candidate.tags.includes("queen-best") && <i className="tag tag-strong">Queen's pick</i>}
          {candidate.tags.includes("queen-idea") && <i className="tag">Queen idea</i>}
          {candidate.lc0Prob !== null && <i className="tag tag-plain">LC0 {percent(candidate.lc0Prob)}</i>}
        </span>}
      </div>
      {revealed && candidate.lc0Prob !== null && <div className="candidate-prob" aria-hidden="true"><span style={{ width: `${Math.max(2, candidate.lc0Prob * 100)}%` }} /></div>}
      <div className="candidate-actions">
        {revealed && <button type="button" onClick={onExplain} disabled={!ready || Boolean(job) || Boolean(review)}>
          {job ? `Thinking ${elapsed}s…` : review ? "Explained" : "Why / why not?"}
        </button>}
        <button type="button" onClick={onPlay}>Play</button>
      </div>
      {revealed && error && <p className="coach-error">{error}</p>}
      {revealed && review && <ReviewBody review={review} isBest={candidate.tags.includes("queen-best")} onPlayLine={(ucis) => onPlayLine([candidate.uci, ...ucis])} />}
    </div>
  </article>;
}

export function QueenCoachPanel({
  fen, coach, actions, insight, onPlayMove, onPlayLine, onUndoLastMove, onMakeCard, canMakeCard,
}: QueenCoachPanelProps) {
  const [urlDraft, setUrlDraft] = useState(coach.url);
  useEffect(() => setUrlDraft(coach.url), [coach.url]);

  const turn = turnOf(fen);
  const solving = coach.mode === "solve";
  const revealed = !solving || coach.hintLevel >= 3;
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
    <aside className="analysis-panel coach-panel" aria-label="Queen coach">
      <div className="panel-heading">
        <div>
          <span className="eyebrow">QUEEN COACH</span>
          <h2>{coach.modelName || "queen_pawn-8"}</h2>
        </div>
        <span className={`engine-state state-${stateLabel === "thinking" ? "thinking" : stateLabel === "ready" ? "ready" : stateLabel === "offline" ? "error" : "starting"}`}>{stateLabel}</span>
      </div>

      {!ready && <div className="engine-notice coach-offline">
        <p>{coach.connection === "initializing"
          ? "Queen is loading on the GPU (about 30 s)."
          : coach.connection === "connecting" ? "Connecting to the Queen server…" : `Queen server unavailable. ${coach.message ?? ""}`}</p>
        {coach.connection === "offline" && <p className="coach-hint">Start <code>server/queen-api/run_server.sh</code> on the GPU host, then forward it: <code>ssh -L 18765:127.0.0.1:18765 &lt;gpu-host&gt;</code></p>}
        <button type="button" onClick={actions.reconnect}>Retry</button>
      </div>}

      <div className="coach-modes" role="tablist" aria-label="Coaching mode">
        <button type="button" role="tab" aria-selected={solving} className={solving ? "is-active" : ""} onClick={() => actions.setMode("solve")}>Solve first</button>
        <button type="button" role="tab" aria-selected={!solving} className={!solving ? "is-active" : ""} onClick={() => actions.setMode("explore")}>Explore</button>
      </div>

      <section className="coach-section coach-position" aria-label="Position assessment">
        <div className="coach-section-head">
          <span className="eyebrow">{terminal ? "GAME OVER" : `${sideName(turn).toUpperCase()} TO MOVE`}</span>
          {coach.policy?.lc0_wdl && <small>LC0 expectation {percent(coach.policy.lc0_wdl.expected_score)}</small>}
        </div>
        {coach.policy?.lc0_wdl ? <WdlBar wdl={coach.policy.lc0_wdl} fen={fen} /> : <p className="coach-muted">{coach.policyError ?? (ready ? "Reading the position…" : "Win/draw/loss appears once Queen is connected.")}</p>}
        {revealed && analysis?.evaluation?.text && <p className="coach-eval"><b>{analysis.evaluation.root_pov}</b> {analysis.evaluation.text}</p>}
      </section>

      {coach.lastMove && <section className="coach-section coach-last-move" aria-label="Last move review">
        <div className="coach-section-head">
          <span className="eyebrow">LAST MOVE · {coach.lastMove.san}</span>
          {lastVerdict && <VerdictBadge verdict={lastVerdict} />}
        </div>
        {lastVerdict && <p className="coach-muted">
          {lastNeedsAttention && solving && !coach.lastMoveReview
            ? "This gives up ground. Undo to try another move, or ask Queen what it allows."
            : VERDICTS[lastVerdict].advice}
          {lastDelta !== null && ` (${signedPercent(lastDelta)} pts for ${sideName(turnOf(coach.lastMove.fenBefore))})`}
        </p>}
        {lastNeedsAttention && (!solving || coach.lastMoveReview) && coach.lastMoveBest && (
          <p className="coach-muted">Preferred: <strong>{coach.lastMoveBest.san}</strong>.</p>
        )}
        {coach.lastMoveReview ? <>
          <ReviewBody review={coach.lastMoveReview} isBest={coach.lastMoveBest?.uci === coach.lastMove.uci} onPlayLine={onPlayLine} />
          {coach.lastMoveBestReview && <div className="coach-compare">
            <span className="eyebrow">COMPARE · {coach.lastMoveBestReview.move_san}</span>
            <ReviewBody review={coach.lastMoveBestReview} isBest />
          </div>}
        </> : coach.lastMoveJob
          ? <Waiting startedAt={coach.lastMoveJob.startedAt} label={`Queen is reviewing ${coach.lastMove.san}`} expected="60–80 s" onCancel={actions.cancelReview} />
          : <div className="coach-row-actions">
            {lastNeedsAttention && solving && onUndoLastMove && (
              <button type="button" className="coach-button" onClick={onUndoLastMove}>↺ Undo &amp; retry</button>
            )}
            <button type="button" className="coach-button" onClick={actions.reviewLastMove} disabled={!ready}>
              {lastNeedsAttention && solving ? "Ask Queen why" : `Ask Queen about ${coach.lastMove.san}`}
            </button>
          </div>}
        {coach.lastMoveError && <p className="coach-error">{coach.lastMoveError}</p>}
      </section>}

      {!terminal && solving && coach.hintLevel < 3 && <section className="coach-section coach-solve" aria-label="Find the move">
        <span className="eyebrow">YOUR TURN</span>
        <h3>Find the best move for {sideName(turn)}.</h3>
        <p className="coach-muted">Play it on the board — Queen will check it. Stuck? Take a hint.</p>
        <div className="hint-ladder">
          <button type="button" onClick={() => actions.setHintLevel(1)} disabled={coach.hintLevel >= 1 || !recommended}>1 · Which piece?</button>
          <button type="button" onClick={() => actions.setHintLevel(2)} disabled={coach.hintLevel >= 2 || !candidates.length}>2 · Candidates</button>
          <button type="button" onClick={() => actions.setHintLevel(3)} disabled={!recommended}>Show answer</button>
        </div>
        {coach.hintLevel >= 1 && recommended && <p className="coach-hint">Look at the piece on <strong>{recommended.uci.slice(0, 2)}</strong> (marked on the board).</p>}
      </section>}

      {!terminal && showCandidates && <section className="coach-section coach-candidates" aria-label="Candidate moves">
        <div className="coach-section-head">
          <span className="eyebrow">{revealed ? "CANDIDATE MOVES" : "ONE OF THESE IS BEST"}</span>
          {revealed && unexplained.length > 0 && <button type="button" className="coach-link" onClick={() => actions.explain(unexplained)} disabled={!ready}>Explain top {unexplained.length}</button>}
        </div>
        {listed.length === 0
          ? <p className="coach-muted">{ready ? "Waiting for candidates…" : "Connect Queen to see candidates."}</p>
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

      {!terminal && revealed && <section className="coach-section coach-plan" aria-label="Queen's plan" aria-live="polite">
        <span className="eyebrow">QUEEN'S EXPLANATION</span>
        {analysis ? <>
          <h3>{analysis.best_move_san ?? "—"} <small>{analysis.move_source === "best_move" ? "" : `(${analysis.move_source.replace(/_/g, " ")})`}</small></h3>
          {plan.length > 1 && <>
            <small className="coach-muted">Critical line — click a move to play up to it</small>
            <LineChips sans={analysis.critical_line.san} ucis={analysis.critical_line.uci} startFen={fen} onPlayLine={onPlayLine} label="Critical line" />
          </>}
          <Reasoning text={analysis.analysis} open />
          <small className="coach-muted">{analysis.usage.generated_tokens} tokens · {(analysis.usage.latency_ms / 1000).toFixed(0)} s</small>
        </> : coach.analysisJob
          ? <Waiting startedAt={coach.analysisJob.startedAt} label="Queen is reading the position" expected="45–60 s" onCancel={actions.cancelAnalysis} />
          : <>
            <p className="coach-muted">Queen explains plans, threats and the critical line in words. One explanation takes about a minute of GPU time and is saved for later.</p>
            <button type="button" className="coach-button" onClick={actions.ask} disabled={!ready}>Ask Queen to explain</button>
          </>}
        {coach.analysisError && <p className="coach-error">{coach.analysisError}</p>}
        {insight && insight.motif !== "ENGINE PREFERENCE" && <p className="coach-motif"><b>{insight.motif}</b> {insight.message}</p>}
        <label className="coach-toggle"><input type="checkbox" checked={coach.autoAsk} onChange={(event) => actions.setAutoAsk(event.target.checked)} /> Ask automatically for every position</label>
      </section>}

      <details className="engine-settings coach-settings">
        <summary>Queen server <span>{coach.url.replace(/^https?:\/\//, "")}</span></summary>
        <form className="coach-url" onSubmit={(event) => { event.preventDefault(); actions.setUrl(urlDraft); }}>
          <label>API base URL<input value={urlDraft} onChange={(event) => setUrlDraft(event.target.value)} spellCheck={false} /></label>
          <button type="submit" className="settings-apply">Connect</button>
        </form>
      </details>

      <button
        type="button"
        className="primary-action"
        onClick={onMakeCard}
        disabled={!canMakeCard}
        title={canMakeCard ? "Save this position as a spaced-repetition card" : "Import a PGN, FEN, or image first (and connect Queen) to file training cards"}
      >
        Make training card
      </button>
    </aside>
  );
}
