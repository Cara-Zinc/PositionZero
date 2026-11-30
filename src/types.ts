export type Color = "w" | "b";
export type Severity = "info" | "inaccuracy" | "mistake" | "blunder";
export type EngineProfileName = "quick" | "scan" | "deep";

export interface EngineSettings {
  threads: number;
  hashMb: number;
  multiPv: number;
  depth: number;
}

export interface Wdl {
  win: number;
  draw: number;
  loss: number;
}

export interface AnalysisRequest {
  fen: string;
  profile: EngineProfileName;
  multiPv: number;
  timeLimitMs: number;
  threads?: number;
  hashMb?: number;
  depth?: number;
}

export interface AnalysisLine {
  rank: number;
  scoreCp: number | null;
  mateIn: number | null;
  wdl: Wdl | null;
  depth: number;
  selDepth: number;
  nodes: number;
  nps: number;
  hashFull: number;
  pvUci: string[];
}

export interface EngineStatus {
  state: "stopped" | "starting" | "ready" | "thinking" | "error";
  engineName: string | null;
  currentJobId: string | null;
  message: string | null;
}

export interface EngineInfoEvent {
  jobId: string;
  line: AnalysisLine;
}

export interface EngineCompleteEvent {
  jobId: string;
  bestMove: string | null;
  lines: AnalysisLine[];
}

export interface CoachInsight {
  motif: string;
  severity: Severity;
  confidence: number;
  evidenceSquares: string[];
  evidencePlies: string[];
  message: string;
}

export interface ImportedMove {
  ply: number;
  color: Color;
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
  comments: string[];
  nags: number[];
}

export interface ImportedGame {
  id: string;
  title: string;
  headers: Record<string, string>;
  originalPgn: string;
  startFen: string;
  moves: ImportedMove[];
}

export interface MoveEvaluation {
  ply: number;
  expectationBefore: number;
  expectationAfter: number;
  loss: number;
  severity: Severity;
  bestMove: string | null;
  bestMoveSan?: string | null;
  lines?: AnalysisLine[];
}

/* ---------- Queen teaching API (see server/queen-api/README.md) ---------- */

export type QueenConnection = "connecting" | "offline" | "initializing" | "ready";

export interface QueenHealth {
  status: "ok" | "initializing";
  model_name: string;
  model_dir: string;
  active_requests: number;
  max_concurrency: number;
  max_num_seqs: number;
  gpu_memory_utilization: number;
}

export interface QueenWdl { win: number; draw: number; loss: number; expected_score: number }
export interface QueenLc0Move { uci: string; san: string; prob: number; logit: number }
export interface QueenCandidate { uci: string; san: string; source: string; lc0_prob: number | null }
export interface QueenLineStep { ply: number; fen: string; uci: string; san: string }

export interface QueenCriticalLine {
  uci: string[];
  san: string[];
  steps: QueenLineStep[];
  full_line_legal: boolean;
  terminal?: boolean;
}

export interface QueenEvaluation {
  text: string | null;
  root_pov: string | null;
  winrate: number | null;
  kind?: string | null;
}

export interface QueenUsage { generated_tokens: number; finish_reason: string | null; latency_ms: number }

export interface QueenPolicy {
  fen: string;
  side_to_move: "white" | "black";
  is_terminal: boolean;
  outcome: string | null;
  lc0_wdl: QueenWdl | null;
  lc0_top_moves: QueenLc0Move[];
  latency_ms: number;
}

export interface QueenMoveReview {
  move_uci: string;
  move_san: string;
  after_fen: string;
  is_terminal: boolean;
  outcome: string | null;
  lc0_expected_score_before: number | null;
  lc0_expected_score_after: number | null;
  lc0_score_delta: number | null;
  opponent_best_move_uci: string | null;
  opponent_best_move_san: string | null;
  opponent_promising_moves: QueenCandidate[];
  opponent_critical_line: QueenCriticalLine | null;
  opponent_evaluation: QueenEvaluation | null;
  mover_pov_evaluation: QueenEvaluation | null;
  analysis: string;
  raw_text: string;
  usage: QueenUsage;
}

export interface QueenAnalysis {
  fen: string;
  side_to_move: "white" | "black";
  best_move_uci: string | null;
  best_move_san: string | null;
  move_source: string;
  promising_moves: QueenCandidate[];
  lc0_top_moves: QueenLc0Move[];
  lc0_wdl: QueenWdl | null;
  critical_line: QueenCriticalLine;
  evaluation: QueenEvaluation;
  analysis: string;
  raw_text: string;
  candidate_explanations: QueenMoveReview[];
  usage: QueenUsage;
}

export interface QueenEvaluateResponse {
  fen: string;
  side_to_move: "white" | "black";
  lc0_wdl: QueenWdl | null;
  lc0_top_moves: QueenLc0Move[];
  root_analysis: QueenAnalysis | null;
  evaluations: QueenMoveReview[];
  evaluation: QueenMoveReview | null;
}

export interface Study {
  id: string;
  cardNumber: number;
  title: string;
  sourceType: "pgn" | "fen" | "vision" | "manual";
  sourceGameId: string | null;
  accountId: string | null;
  rootFen: string;
  currentFen: string;
  originalPgn: string | null;
  moveTree: ImportedMove[];
  notes: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export type ReviewGrade = "again" | "hard" | "good";

export interface TrainingCard {
  id: string;
  studyId: string;
  promptFen: string;
  acceptedMoves: string[];
  forcingLine: string[];
  motifTags: string[];
  dueAt: string;
  intervalDays: number;
  lapses: number;
  createdAt: string;
  updatedAt: string;
}

export interface VisionPosition {
  placement: string;
  reliable: boolean;
  confidences: number[];
  orientation: "white" | "black";
}

export interface GameSourceProvider {
  readonly id: string;
  importText(text: string): Promise<ImportedGame[]>;
}
