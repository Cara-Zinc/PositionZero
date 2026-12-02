"""Pydantic request and response schemas for the Queen teaching API."""
from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, model_validator


class CandidateMove(BaseModel):
    uci: str
    san: str
    source: str
    lc0_prob: float | None = None


class Lc0CandidateMove(BaseModel):
    uci: str
    san: str
    prob: float
    logit: float


class Lc0WDL(BaseModel):
    win: float
    draw: float
    loss: float
    expected_score: float


class CriticalLineStep(BaseModel):
    ply: int
    fen: str
    uci: str
    san: str


class CriticalLine(BaseModel):
    uci: list[str]
    san: list[str]
    steps: list[CriticalLineStep]
    full_line_legal: bool
    illegal_at: dict[str, Any] | None = None
    terminal: bool = False


class ParsedEvaluation(BaseModel):
    text: str | None = None
    root_pov: str | None = None
    winrate: float | None = None
    kind: str | None = None


class UsageInfo(BaseModel):
    generated_tokens: int
    finish_reason: str | None
    latency_ms: int


class AnalyzeRequest(BaseModel):
    fen: str = Field(..., description="FEN of the chess position to analyze.")
    history: list[str] = Field(
        default_factory=list,
        description="Chronological prior FENs (excluding current FEN; up to last 7 used).",
    )
    top_k: int = Field(
        default=5,
        ge=0,
        le=20,
        description="Number of LC0 BT5 top legal candidate moves to include.",
    )
    candidate_moves: list[str] | None = Field(
        default=None,
        max_length=8,
        description="Optional explicit candidate moves (UCI or SAN) to explain concurrently with Queen.",
    )
    explain_top_k: int = Field(
        default=0,
        ge=0,
        le=6,
        description="If candidate_moves is omitted, concurrently explain this many top LC0 candidates.",
    )
    prompt: str | None = None
    temperature: float = Field(default=0.6, ge=0.0, le=2.0)
    top_p: float = Field(default=0.95, gt=0.0, le=1.0)
    top_k_sampling: int = Field(default=20, ge=-1)
    max_tokens: int = Field(default=2048, ge=64, le=4096)
    seed: int = 20260823
    game_id: int = 0


class MoveEvaluationResult(BaseModel):
    move_uci: str
    move_san: str
    after_fen: str
    is_terminal: bool
    outcome: str | None = None
    lc0_expected_score_before: float | None = None
    lc0_expected_score_after: float | None = None
    lc0_score_delta: float | None = None
    opponent_best_move_uci: str | None = None
    opponent_best_move_san: str | None = None
    opponent_promising_moves: list[CandidateMove] = Field(default_factory=list)
    opponent_critical_line: CriticalLine | None = None
    opponent_evaluation: ParsedEvaluation | None = None
    mover_pov_evaluation: ParsedEvaluation | None = None
    analysis: str
    raw_text: str
    usage: UsageInfo


class AnalyzeResponse(BaseModel):
    fen: str
    side_to_move: Literal["white", "black"]
    best_move_uci: str | None
    best_move_san: str | None
    move_source: str
    promising_moves: list[CandidateMove]
    lc0_top_moves: list[Lc0CandidateMove]
    lc0_wdl: Lc0WDL | None
    critical_line: CriticalLine
    evaluation: ParsedEvaluation
    analysis: str
    raw_text: str
    candidate_explanations: list[MoveEvaluationResult] = Field(default_factory=list)
    usage: UsageInfo


class EvaluateMoveRequest(BaseModel):
    fen: str = Field(..., description="Root position FEN before the move(s) are played.")
    move: str | None = Field(
        default=None,
        description="Single move (UCI or SAN) to evaluate.",
    )
    moves: list[str] | None = Field(
        default=None,
        max_length=8,
        description="Batch of candidate moves (UCI or SAN, e.g. from Stockfish/LC0) to evaluate concurrently.",
    )
    history: list[str] = Field(
        default_factory=list,
        description="Chronological prior FENs (excluding current FEN).",
    )
    include_root_analysis: bool = Field(
        default=False,
        description="Also run full Queen analysis on the root position in parallel.",
    )
    top_k: int = Field(
        default=5,
        ge=0,
        le=20,
        description="Number of LC0 top moves on the root position.",
    )
    prompt: str | None = None
    temperature: float = Field(default=0.6, ge=0.0, le=2.0)
    top_p: float = Field(default=0.95, gt=0.0, le=1.0)
    top_k_sampling: int = Field(default=20, ge=-1)
    max_tokens: int = Field(default=2048, ge=64, le=4096)
    seed: int = 20260823
    game_id: int = 0

    @model_validator(mode="after")
    def _check_moves_present(self) -> "EvaluateMoveRequest":
        if not self.move and not self.moves:
            raise ValueError("Either 'move' or 'moves' must be provided.")
        total = (1 if self.move else 0) + (len(self.moves) if self.moves else 0)
        if total > 8:
            raise ValueError("At most 8 moves can be evaluated per request.")
        return self


class EvaluateMoveResponse(BaseModel):
    fen: str
    side_to_move: Literal["white", "black"]
    lc0_wdl: Lc0WDL | None
    lc0_top_moves: list[Lc0CandidateMove] = Field(default_factory=list)
    root_analysis: AnalyzeResponse | None = None
    evaluations: list[MoveEvaluationResult]
    evaluation: MoveEvaluationResult | None = None


class PolicyRequest(BaseModel):
    fen: str = Field(..., description="FEN of the position.")
    history: list[str] = Field(
        default_factory=list,
        description="Chronological prior FENs (excluding current FEN; up to last 7 used).",
    )
    top_k: int = Field(default=8, ge=0, le=64, description="Number of LC0 top legal moves.")


class PolicyResponse(BaseModel):
    """LC0 BT5 policy + WDL only (no LLM generation, milliseconds)."""

    fen: str
    side_to_move: Literal["white", "black"]
    is_terminal: bool
    outcome: str | None = None
    lc0_wdl: Lc0WDL | None
    lc0_top_moves: list[Lc0CandidateMove] = Field(default_factory=list)
    latency_ms: int


class HealthResponse(BaseModel):
    status: Literal["ok", "initializing"]
    model_name: str
    model_dir: str
    active_requests: int
    max_concurrency: int
    max_num_seqs: int
    gpu_memory_utilization: float
