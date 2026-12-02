import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { QueenAnalysis, QueenConnection, QueenMoveReview, QueenPolicy } from "../types";
import {
  analysisCacheKey, cachedQueenAnalysis, clearPolicyMemo, getQueenUrl, isAbortError, queenAnalyze,
  queenExplainMoves, queenHealth, queenPolicy, reviewCacheKey, setQueenUrl,
} from "./queen";
import { getCachedQueen } from "./storage";
import { mergeCandidates, moverDelta, recommendedMove } from "./teaching";

export type CoachMode = "solve" | "explore";

export interface CoachMove {
  uci: string;
  san: string;
  fenBefore: string;
  historyBefore: string[];
}

export interface CoachJob { startedAt: number }

export interface QueenCoachState {
  url: string;
  connection: QueenConnection;
  modelName: string | null;
  message: string | null;
  mode: CoachMode;
  hintLevel: number;
  autoAsk: boolean;
  policy: QueenPolicy | null;
  policyError: string | null;
  analysis: QueenAnalysis | null;
  analysisJob: CoachJob | null;
  analysisError: string | null;
  /** Explanations of candidate moves in the current position, by UCI. */
  explanations: Record<string, QueenMoveReview>;
  explainJobs: Record<string, CoachJob>;
  explainErrors: Record<string, string>;
  lastMove: CoachMove | null;
  /** Instant LC0 check of the move that led here (mover POV expected-score change). */
  lastMoveDelta: number | null;
  /** LC0's preferred move in the position before the last move. */
  lastMoveBest: { uci: string; san: string } | null;
  lastMoveReview: QueenMoveReview | null;
  lastMoveBestReview: QueenMoveReview | null;
  lastMoveJob: CoachJob | null;
  lastMoveError: string | null;
}

export function assessmentRevealed({ mode, hintLevel, policy }: Pick<QueenCoachState, "mode" | "hintLevel" | "policy">) {
  return mode === "explore" || hintLevel >= 3 || Boolean(policy?.is_terminal);
}

export interface QueenCoachActions {
  ask: () => void;
  cancelAnalysis: () => void;
  explain: (moves: string[]) => void;
  reviewLastMove: () => void;
  reviewMove: (move: CoachMove) => void;
  cancelReview: () => void;
  setMode: (mode: CoachMode) => void;
  setHintLevel: (level: number) => void;
  setAutoAsk: (value: boolean) => void;
  setUrl: (url: string) => void;
  reconnect: () => void;
  clearCache: () => void;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const ANALYZE = "analyze";

export function useQueenCoach(fen: string, history: string[], lastMove: CoachMove | null, active = true): [QueenCoachState, QueenCoachActions] {
  const [url, setUrlState] = useState(getQueenUrl);
  const [connection, setConnection] = useState<QueenConnection>("connecting");
  const [modelName, setModelName] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [mode, setMode] = useState<CoachMode>("solve");
  const [hintLevel, setHintLevel] = useState(0);
  const [autoAsk, setAutoAsk] = useState(false);
  const [policies, setPolicies] = useState<Record<string, QueenPolicy>>({});
  const [policyErrors, setPolicyErrors] = useState<Record<string, string>>({});
  const [analyses, setAnalyses] = useState<Record<string, QueenAnalysis>>({});
  const [reviews, setReviews] = useState<Record<string, QueenMoveReview>>({});
  const [jobs, setJobs] = useState<Record<string, CoachJob>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [healthTick, setHealthTick] = useState(0);
  const controllers = useRef(new Map<string, AbortController>());

  useEffect(() => {
    if (!active) return;
    const running = controllers.current;
    return () => { for (const controller of running.values()) controller.abort(); };
  }, [active]);

  const historyKey = history.join(";");
  const ready = active && connection === "ready";
  const analysisKey = analysisCacheKey(fen, history);

  // ---- connection ----------------------------------------------------------
  useEffect(() => {
    if (!active) return;
    let live = true;
    const probe = () => queenHealth(url).then((health) => {
      if (!live) return;
      setModelName(health.model_name);
      setConnection(health.status === "ok" ? "ready" : "initializing");
      setStatusMessage(health.status === "ok" ? null : "Queen is loading its weights on the GPU…");
    }).catch((error) => {
      if (!live) return;
      setConnection("offline");
      setStatusMessage(message(error));
    });
    void probe();
    const timer = window.setInterval(probe, 10_000);
    return () => { live = false; window.clearInterval(timer); };
  }, [active, url, healthTick]);

  // ---- per-position reset ---------------------------------------------------
  useEffect(() => { setHintLevel(0); }, [fen]);
  useEffect(() => { setHintLevel(0); }, [mode]);

  // ---- fast LC0 policy for this position and the one before the last move ----
  const fenBefore = lastMove?.fenBefore ?? null;
  const historyBeforeKey = lastMove?.historyBefore.join(";") ?? "";
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const wanted: Array<[string, string[]]> = [[fen, history]];
    if (lastMove) wanted.push([lastMove.fenBefore, lastMove.historyBefore]);
    const timer = window.setTimeout(() => {
      for (const [position, prior] of wanted) {
        queenPolicy(position, prior, 8, controller.signal)
          .then((policy) => {
            setPolicies((items) => ({ ...items, [position]: policy }));
            setPolicyErrors((items) => {
              if (!(position in items)) return items;
              const next = { ...items };
              delete next[position];
              return next;
            });
          })
          .catch((error) => {
            if (!controller.signal.aborted) setPolicyErrors((items) => ({ ...items, [position]: message(error) }));
          });
      }
    }, 90);
    return () => { controller.abort(); window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen, historyKey, fenBefore, historyBeforeKey, ready]);

  const policy = policies[fen] ?? null;
  const beforePolicy = lastMove ? policies[lastMove.fenBefore] ?? null : null;
  const beforeAnalysis = lastMove ? analyses[analysisCacheKey(lastMove.fenBefore, lastMove.historyBefore)] ?? null : null;
  const lastMoveBest = useMemo(() => recommendedMove(beforePolicy, beforeAnalysis), [beforePolicy, beforeAnalysis]);

  const currentAnalysis = analyses[analysisKey] ?? null;
  const candidateUcisKey = useMemo(
    () => mergeCandidates(policy, currentAnalysis, 5).map((candidate) => candidate.uci).join(","),
    [policy, currentAnalysis],
  );

  // ---- restore cached Queen work for this position & candidates -------------
  useEffect(() => {
    if (!active) return;
    let live = true;
    void cachedQueenAnalysis(fen, history).then((cached) => {
      if (live && cached) setAnalyses((items) => (items[analysisKey] ? items : { ...items, [analysisKey]: cached }));
    });
    const wantedReviews: string[] = [];
    if (lastMove) {
      wantedReviews.push(reviewCacheKey(lastMove.fenBefore, lastMove.uci, lastMove.historyBefore));
      if (lastMoveBest && lastMoveBest.uci !== lastMove.uci) {
        wantedReviews.push(reviewCacheKey(lastMove.fenBefore, lastMoveBest.uci, lastMove.historyBefore));
      }
    }
    if (candidateUcisKey) {
      for (const uci of candidateUcisKey.split(",")) {
        if (uci) wantedReviews.push(reviewCacheKey(fen, uci, history));
      }
    }
    for (const key of wantedReviews) {
      void getCachedQueen<QueenMoveReview>(key).then((cached) => {
        if (live && cached) setReviews((items) => (items[key] ? items : { ...items, [key]: cached }));
      });
    }
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, analysisKey, fen, historyKey, candidateUcisKey, fenBefore, lastMove?.uci, lastMoveBest?.uci, historyBeforeKey]);

  const startJob = useCallback((keys: string[]): AbortController => {
    const controller = new AbortController();
    const startedAt = Date.now();
    for (const key of keys) controllers.current.set(key, controller);
    setJobs((items) => ({ ...items, ...Object.fromEntries(keys.map((key) => [key, { startedAt }])) }));
    setErrors((items) => {
      const next = { ...items };
      for (const key of keys) delete next[key];
      return next;
    });
    return controller;
  }, []);

  const finishJob = useCallback((keys: string[], error?: unknown) => {
    for (const key of keys) controllers.current.delete(key);
    setJobs((items) => {
      const next = { ...items };
      for (const key of keys) delete next[key];
      return next;
    });
    if (error !== undefined && !isAbortError(error)) {
      setErrors((items) => ({ ...items, ...Object.fromEntries(keys.map((key) => [key, message(error)])) }));
    }
  }, []);

  const runExplain = useCallback((position: string, prior: string[], moves: string[]) => {
    const keys = [...new Set(moves)].map((uci) => reviewCacheKey(position, uci, prior))
      .filter((key) => !controllers.current.has(key));
    if (!keys.length) return;
    const ucis = keys.map((key) => key.split("|")[2]);
    const controller = startJob(keys);
    queenExplainMoves(position, ucis, prior, controller.signal).then((results) => {
      setReviews((items) => ({
        ...items,
        ...Object.fromEntries(results.map((review) => [reviewCacheKey(position, review.move_uci, prior), review])),
      }));
      finishJob(keys);
    }).catch((error) => finishJob(keys, error));
  }, [finishJob, startJob]);

  const ask = useCallback(() => {
    const key = `${ANALYZE}|${analysisKey}`;
    if (controllers.current.has(key) || analyses[analysisKey]) return;
    const controller = startJob([key]);
    const position = fen;
    const prior = history;
    queenAnalyze(position, prior, controller.signal).then((result) => {
      setAnalyses((items) => ({ ...items, [analysisCacheKey(position, prior)]: result }));
      if (result.candidate_explanations?.length) {
        setReviews((items) => ({
          ...items,
          ...Object.fromEntries(
            result.candidate_explanations.map((review) => [reviewCacheKey(position, review.move_uci, prior), review]),
          ),
        }));
      }
      finishJob([key]);
    }).catch((error) => finishJob([key], error));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysisKey, analyses, fen, historyKey, finishJob, startJob]);

  // ---- optional auto-ask: one Queen request per position when exploring -----
  const revealed = mode === "explore" || hintLevel >= 3;
  useEffect(() => {
    if (!autoAsk || !ready || !revealed || analyses[analysisKey]) return;
    const timer = window.setTimeout(ask, 900);
    return () => window.clearTimeout(timer);
  }, [autoAsk, ready, revealed, analysisKey, analyses, ask]);

  /** Queen reviews `move` and, if it was not the recommendation, the recommended move too. */
  const reviewMove = useCallback((move: CoachMove) => {
    const best = recommendedMove(policies[move.fenBefore] ?? null, analyses[analysisCacheKey(move.fenBefore, move.historyBefore)] ?? null);
    const moves = [move.uci];
    if (best && best.uci !== move.uci) moves.push(best.uci);
    runExplain(move.fenBefore, move.historyBefore, moves);
  }, [analyses, policies, runExplain]);

  const reviewLastMove = useCallback(() => { if (lastMove) reviewMove(lastMove); }, [lastMove, reviewMove]);

  const lastKeys = lastMove ? [
    reviewCacheKey(lastMove.fenBefore, lastMove.uci, lastMove.historyBefore),
    lastMoveBest && lastMoveBest.uci !== lastMove.uci
      ? reviewCacheKey(lastMove.fenBefore, lastMoveBest.uci, lastMove.historyBefore)
      : "",
  ] : ["", ""];

  const state = useMemo<QueenCoachState>(() => {
    const explanations: Record<string, QueenMoveReview> = {};
    const explainJobs: Record<string, CoachJob> = {};
    const explainErrors: Record<string, string> = {};
    const prefix = reviewCacheKey(fen, "", history).split("|");
    for (const [key, review] of Object.entries(reviews)) {
      const parts = key.split("|");
      if (parts[1] === prefix[1] && parts[3] === prefix[3]) explanations[parts[2]] = review;
    }
    for (const [key, job] of Object.entries(jobs)) {
      const parts = key.split("|");
      if (parts[0] === "review" && parts[1] === prefix[1] && parts[3] === prefix[3]) explainJobs[parts[2]] = job;
    }
    for (const [key, error] of Object.entries(errors)) {
      const parts = key.split("|");
      if (parts[0] === "review" && parts[1] === prefix[1] && parts[3] === prefix[3]) explainErrors[parts[2]] = error;
    }
    const lastJob = jobs[lastKeys[0]] ?? (lastKeys[1] ? jobs[lastKeys[1]] : undefined) ?? null;
    return {
      url, connection, modelName, message: statusMessage, mode, hintLevel, autoAsk,
      policy,
      policyError: policyErrors[fen] ?? null,
      analysis: analyses[analysisKey] ?? null,
      analysisJob: jobs[`${ANALYZE}|${analysisKey}`] ?? null,
      analysisError: errors[`${ANALYZE}|${analysisKey}`] ?? null,
      explanations, explainJobs, explainErrors,
      lastMove,
      lastMoveDelta: lastMove ? moverDelta(beforePolicy, policy) : null,
      lastMoveBest,
      lastMoveReview: reviews[lastKeys[0]] ?? null,
      lastMoveBestReview: lastKeys[1] ? reviews[lastKeys[1]] ?? null : null,
      lastMoveJob: lastJob,
      lastMoveError: errors[lastKeys[0]] ?? null,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, connection, modelName, statusMessage, mode, hintLevel, autoAsk, policy, policyErrors, fen, historyKey,
    analyses, analysisKey, jobs, errors, reviews, lastMove, beforePolicy, lastMoveBest, lastKeys[0], lastKeys[1]]);

  const actions = useMemo<QueenCoachActions>(() => ({
    ask,
    cancelAnalysis: () => controllers.current.get(`${ANALYZE}|${analysisKey}`)?.abort(),
    explain: (moves) => runExplain(fen, history, moves),
    reviewLastMove,
    reviewMove,
    cancelReview: () => { for (const key of lastKeys) if (key) controllers.current.get(key)?.abort(); },
    setMode,
    setHintLevel,
    setAutoAsk,
    setUrl: (next) => {
      for (const controller of controllers.current.values()) controller.abort();
      controllers.current.clear();
      clearPolicyMemo();
      setUrlState(setQueenUrl(next));
      setConnection("connecting");
      setPolicies({});
      setPolicyErrors({});
      setJobs({});
      setErrors({});
    },
    reconnect: () => { setConnection("connecting"); setHealthTick((tick) => tick + 1); },
    clearCache: () => {
      clearPolicyMemo();
      setPolicies({});
      setPolicyErrors({});
      setAnalyses({});
      setReviews({});
      setErrors({});
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [ask, analysisKey, runExplain, fen, historyKey, reviewLastMove, reviewMove, lastKeys[0], lastKeys[1]]);

  return [state, actions];
}
