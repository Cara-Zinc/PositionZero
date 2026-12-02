import type {
  QueenAnalysis, QueenEvaluateResponse, QueenHealth, QueenPolicy,
} from "../types";
import { getCachedQueen, putCachedQueen } from "./storage";

/**
 * Client for the Queen teaching API (`server/queen-api`, default port 18765).
 *
 * Three latency classes:
 *  - `/v1/policy`        LC0 BT5 policy + WDL only, milliseconds → safe on every board change.
 *  - `/v1/analyze`       full Queen explanation, ~45–60 s on one GPU → on demand, cached.
 *  - `/v1/evaluate-move` Queen explains what a move allows, ~60–80 s per batch → on demand, cached.
 */

export const DEFAULT_QUEEN_URL = "http://127.0.0.1:18765";
const URL_KEY = "position-zero.queen-url";

export class QueenError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
    readonly isCancelled = false,
  ) {
    super(message);
    this.name = "QueenError";
  }
}

export function isAbortError(error: unknown): boolean {
  return (error instanceof QueenError && error.isCancelled)
    || (error instanceof DOMException && error.name === "AbortError");
}

export function normalizeQueenUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, "");
  if (!trimmed) return DEFAULT_QUEEN_URL;
  return /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

export function getQueenUrl(): string {
  try {
    return normalizeQueenUrl(localStorage.getItem(URL_KEY) || DEFAULT_QUEEN_URL);
  } catch {
    return DEFAULT_QUEEN_URL;
  }
}

export function setQueenUrl(url: string): string {
  const normalized = normalizeQueenUrl(url);
  try { localStorage.setItem(URL_KEY, normalized); } catch { /* storage unavailable */ }
  return normalized;
}

interface RequestOptions { signal?: AbortSignal; timeoutMs: number; baseUrl?: string }

async function call<T>(path: string, body: unknown, options: RequestOptions): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new QueenError("Queen did not answer in time.")), options.timeoutMs);
  const forwardAbort = () => controller.abort(options.signal?.reason);
  if (options.signal?.aborted) forwardAbort();
  options.signal?.addEventListener("abort", forwardAbort, { once: true });
  try {
    let response: Response;
    try {
      response = await fetch(`${options.baseUrl ?? getQueenUrl()}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: body === undefined ? undefined : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      if (options.signal?.aborted) throw new QueenError("Cancelled.", null, true);
      if (controller.signal.aborted && controller.signal.reason instanceof QueenError) throw controller.signal.reason;
      throw new QueenError(`Cannot reach the Queen server (${error instanceof Error ? error.message : String(error)}).`);
    }
    if (!response.ok) {
      let detail = response.statusText;
      try {
        const payload = await response.json() as { detail?: unknown };
        if (payload.detail) detail = typeof payload.detail === "string" ? payload.detail : JSON.stringify(payload.detail);
      } catch { /* not JSON */ }
      if (response.status === 503) throw new QueenError("Queen is still loading its weights.", 503);
      throw new QueenError(detail || `HTTP ${response.status}`, response.status);
    }
    return await response.json() as T;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", forwardAbort);
  }
}

export function queenHealth(baseUrl?: string, signal?: AbortSignal): Promise<QueenHealth> {
  return call<QueenHealth>("/health", undefined, { timeoutMs: 4_000, baseUrl, signal });
}

const policyMemo = new Map<string, QueenPolicy>();

export function clearPolicyMemo(): void {
  policyMemo.clear();
}

export async function queenPolicy(fen: string, history: string[] = [], topK = 8, signal?: AbortSignal): Promise<QueenPolicy> {
  const key = `${fen}|${history.slice(-7).join(";")}|${topK}`;
  const memo = policyMemo.get(key);
  if (memo) return memo;
  const result = await call<QueenPolicy>("/v1/policy", { fen, history: history.slice(-7), top_k: topK }, { timeoutMs: 15_000, signal });
  if (policyMemo.size > 2_000) policyMemo.clear();
  policyMemo.set(key, result);
  return result;
}

function historyKey(history: string[]): string {
  return history.slice(-7).join(";");
}

export function analysisCacheKey(fen: string, history: string[] = []): string {
  return `analyze|${fen}|${historyKey(history)}`;
}

export function reviewCacheKey(fen: string, moveUci: string, history: string[] = []): string {
  return `review|${fen}|${moveUci}|${historyKey(history)}`;
}

export async function cachedQueenAnalysis(fen: string, history: string[] = []): Promise<QueenAnalysis | null> {
  return getCachedQueen<QueenAnalysis>(analysisCacheKey(fen, history));
}

export async function queenAnalyze(fen: string, history: string[] = [], signal?: AbortSignal): Promise<QueenAnalysis> {
  const key = analysisCacheKey(fen, history);
  const cached = await getCachedQueen<QueenAnalysis>(key);
  if (cached) return cached;
  const result = await call<QueenAnalysis>("/v1/analyze", { fen, history: history.slice(-7), top_k: 8 }, { timeoutMs: 300_000, signal });
  if (result.usage.finish_reason !== "length") void putCachedQueen(key, fen, "analyze", result);
  for (const review of result.candidate_explanations ?? []) {
    if (review.usage.finish_reason !== "length") {
      void putCachedQueen(reviewCacheKey(fen, review.move_uci, history), fen, "review", review);
    }
  }
  return result;
}

/**
 * Asks Queen what each move allows. Already-explained moves come from the cache;
 * the rest are sent in one batch so the GPU can run them concurrently.
 */
export async function queenExplainMoves(
  fen: string, moves: string[], history: string[] = [], signal?: AbortSignal,
): Promise<QueenEvaluateResponse["evaluations"]> {
  const unique = [...new Set(moves)].slice(0, 8);
  const known = await Promise.all(unique.map((uci) => getCachedQueen<QueenEvaluateResponse["evaluations"][number]>(reviewCacheKey(fen, uci, history))));
  const missing = unique.filter((_, index) => !known[index]);
  let fresh: QueenEvaluateResponse["evaluations"] = [];
  if (missing.length) {
    const response = await call<QueenEvaluateResponse>("/v1/evaluate-move", {
      fen, moves: missing, history: history.slice(-7), top_k: 8,
    }, { timeoutMs: 360_000, signal });
    fresh = response.evaluations;
    for (const review of fresh) {
      if (review.usage.finish_reason !== "length") void putCachedQueen(reviewCacheKey(fen, review.move_uci, history), fen, "review", review);
    }
  }
  const byUci = new Map(fresh.map((review) => [review.move_uci, review]));
  return unique.flatMap((uci, index) => {
    const review = known[index] ?? byUci.get(uci);
    return review ? [review] : [];
  });
}
