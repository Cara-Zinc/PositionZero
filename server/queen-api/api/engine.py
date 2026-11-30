"""Async vLLM + LC0 inference service for the Queen chess teaching API."""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import queue
import sys
import threading
import time
import uuid
from pathlib import Path

import chess
import torch
import torch.nn.functional as F

from api.schemas import (
    AnalyzeRequest,
    AnalyzeResponse,
    CandidateMove,
    CriticalLine,
    CriticalLineStep,
    EvaluateMoveRequest,
    EvaluateMoveResponse,
    Lc0CandidateMove,
    Lc0WDL,
    MoveEvaluationResult,
    ParsedEvaluation,
    PolicyRequest,
    PolicyResponse,
    UsageInfo,
)


def _configure_model_env(model_dir: Path) -> None:
    """Set required vLLM/Flamingo environment variables before importing vllm."""
    model_dir_str = str(model_dir.resolve())
    if model_dir_str not in sys.path:
        sys.path.insert(0, model_dir_str)
    existing_py = os.environ.get("PYTHONPATH", "")
    if model_dir_str not in existing_py.split(":"):
        os.environ["PYTHONPATH"] = (
            f"{model_dir_str}:{existing_py}" if existing_py else model_dir_str
        )
    os.environ["VLLM_ENABLE_V1_MULTIPROCESSING"] = "0"
    os.environ["VLLM_USE_FLASHINFER_SAMPLER"] = "0"
    os.environ["VLLM_DISABLE_REQUEST_ID_RANDOMIZATION"] = "1"
    os.environ["VLLM_USE_V2_MODEL_RUNNER"] = "0"
    os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
    os.environ.setdefault("OMP_NUM_THREADS", "1")
    os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")


def _request_seed(base_seed: int, game_id: int, ply: int) -> int:
    digest = hashlib.blake2b(f"{base_seed}|{game_id}|{ply}".encode(), digest_size=8).digest()
    return int.from_bytes(digest, "big") % (2**31 - 1)


def _validate_board(fen: str, history: list[str]) -> tuple[chess.Board, list[str]]:
    try:
        board = chess.Board(fen)
    except ValueError as exc:
        raise ValueError(f"Invalid FEN: {exc}") from exc
    if not board.is_valid():
        raise ValueError(f"Invalid chess position for FEN: {fen}")
    clean_history: list[str] = []
    for item in history[-7:]:
        try:
            hist_board = chess.Board(item)
        except ValueError as exc:
            raise ValueError(f"Invalid history FEN {item!r}: {exc}") from exc
        if not hist_board.is_valid():
            raise ValueError(f"Invalid chess position in history: {item}")
        clean_history.append(hist_board.fen())
    return board, clean_history


def _parse_move_input(board: chess.Board, move_str: str) -> chess.Move:
    raw = move_str.strip()
    if not raw:
        raise ValueError("Empty move string.")
    try:
        move = chess.Move.from_uci(raw)
        if move in board.legal_moves:
            return move
    except ValueError:
        pass
    try:
        return board.parse_san(raw)
    except ValueError as exc:
        raise ValueError(f"Illegal or unparseable move {move_str!r} for FEN {board.fen()}") from exc


def _invert_eval_for_mover(opp_eval: ParsedEvaluation) -> ParsedEvaluation:
    """Convert an opponent-POV evaluation into the mover's POV."""
    winrate = round(1.0 - opp_eval.winrate, 4) if opp_eval.winrate is not None else None
    root_pov = opp_eval.root_pov
    if root_pov:
        if root_pov.startswith("+M"):
            root_pov = "-M" + root_pov[2:]
        elif root_pov.startswith("-M"):
            root_pov = "+M" + root_pov[2:]
        else:
            try:
                val = -float(root_pov)
                if abs(val) < 1e-9:
                    val = 0.0
                root_pov = f"{val:+.2f}"
            except ValueError:
                pass
    return ParsedEvaluation(
        text=opp_eval.text,
        root_pov=root_pov,
        winrate=winrate,
        kind=opp_eval.kind,
    )


class QueenAsyncService:
    """Thread-safe async wrapper around Queen's AsyncLLM and LC0 BT5 encoder."""

    def __init__(
        self,
        model_dir: str | Path,
        *,
        gpu_memory_utilization: float = 0.28,
        max_num_seqs: int = 16,
        max_model_len: int = 2304,
        max_concurrency: int = 12,
        seed: int = 20260823,
    ) -> None:
        self.model_dir = Path(model_dir).resolve()
        self.model_name = self.model_dir.name
        self.gpu_memory_utilization = gpu_memory_utilization
        self.max_num_seqs = max_num_seqs
        self.max_model_len = max_model_len
        self.max_concurrency = max_concurrency
        self.active_requests = 0

        _configure_model_env(self.model_dir)

        from models.vllm.flamingo_generate import ChessFlamingoGenerator
        from utils import analysis, eval_policy
        from utils.lc0_planes import encode_fen_batch
        from utils.translate_helpers import Translator
        from utils.utils import turn_tensor

        self._analysis = analysis
        self._eval_policy = eval_policy
        self._encode_fen_batch = encode_fen_batch
        self._Translator = Translator
        self._turn_tensor = turn_tensor

        settings_path = self.model_dir / "inference_config.json"
        self.settings = json.loads(settings_path.read_text()) if settings_path.exists() else {}
        self.default_prompt = self.settings.get(
            "prompt", "Analyze the position carefully and find the best move for player."
        )
        self.move_policy = self.settings.get("move_policy", "structured")

        self.generator = ChessFlamingoGenerator(
            self.model_dir,
            self.model_dir / "lc0",
            dtype="bfloat16",
            gpu_memory_utilization=gpu_memory_utilization,
            max_model_len=max_model_len,
            max_num_seqs=max_num_seqs,
            seed=seed,
            enforce_eager=True,
            async_engine=False,
            use_v1_vllm=True,
        )
        self._encoder_lock = threading.Lock()
        self._sem = asyncio.Semaphore(max_concurrency)
        self._pending: queue.Queue = queue.Queue()
        self._abort_queue: queue.Queue[str] = queue.Queue()
        self._futures: dict[str, tuple[asyncio.AbstractEventLoop, asyncio.Future]] = {}
        self._stop_event = threading.Event()
        self._worker = threading.Thread(
            target=self._engine_loop, name="queen-vllm-loop", daemon=True
        )
        self._worker.start()

    def close(self) -> None:
        self._stop_event.set()
        if self._worker.is_alive():
            self._worker.join(timeout=5.0)

    def _fail_pending_item(self, req_id: str, loop: asyncio.AbstractEventLoop, fut: asyncio.Future, exc: Exception) -> None:
        self.generator.fl.drop_encoder_states([req_id])
        self._futures.pop(req_id, None)
        if not fut.done():
            loop.call_soon_threadsafe(fut.set_exception, exc)

    def _drain_aborts(self, engine: object) -> set[str]:
        aborted: set[str] = set()
        while True:
            try:
                aborted.add(self._abort_queue.get_nowait())
            except queue.Empty:
                break
        for req_id, (_, fut) in list(self._futures.items()):
            if fut.cancelled():
                aborted.add(req_id)
        active_aborts = [req_id for req_id in aborted if req_id in self._futures]
        if active_aborts:
            try:
                engine.abort_request(active_aborts)
            except Exception:
                pass
            self.generator.fl.drop_encoder_states(active_aborts)
            for req_id in active_aborts:
                self._futures.pop(req_id, None)
        return aborted

    def _engine_loop(self) -> None:
        from vllm import TokensPrompt

        engine = self.generator.llm.llm_engine
        while not self._stop_event.is_set():
            aborted = self._drain_aborts(engine)
            batch = []
            if not engine.has_unfinished_requests():
                try:
                    batch.append(self._pending.get(timeout=0.05))
                except queue.Empty:
                    continue
            while True:
                try:
                    batch.append(self._pending.get_nowait())
                except queue.Empty:
                    break

            aborted |= self._drain_aborts(engine)

            for req_id, prompt_ids, sampling, enc_state, loop, fut in batch:
                if fut.cancelled() or req_id in aborted:
                    continue
                try:
                    self.generator.fl.set_encoder_states(req_id, enc_state)
                    self._futures[req_id] = (loop, fut)
                    engine.add_request(
                        req_id,
                        TokensPrompt(prompt_token_ids=prompt_ids),
                        sampling,
                    )
                except Exception as exc:
                    self._fail_pending_item(req_id, loop, fut, exc)

            self._drain_aborts(engine)
            if not engine.has_unfinished_requests():
                continue

            try:
                step_outputs = engine.step()
            except Exception as exc:
                active_ids = list(self._futures.keys())
                if active_ids:
                    try:
                        engine.abort_request(active_ids)
                    except Exception:
                        pass
                for req_id, (loop, fut) in list(self._futures.items()):
                    self._fail_pending_item(req_id, loop, fut, exc)
                continue

            for out in step_outputs:
                if out.finished:
                    req_id = out.request_id
                    self.generator.fl.drop_encoder_states([req_id])
                    entry = self._futures.pop(req_id, None)
                    if entry is not None:
                        loop, fut = entry
                        if not fut.done():
                            loop.call_soon_threadsafe(fut.set_result, out)

        active_ids = list(self._futures.keys())
        if active_ids:
            try:
                engine.abort_request(active_ids)
            except Exception:
                pass
        for req_id, (loop, fut) in list(self._futures.items()):
            self._fail_pending_item(req_id, loop, fut, RuntimeError("Queen service stopped"))

        while not self._pending.empty():
            try:
                req_id, _, _, _, loop, fut = self._pending.get_nowait()
                self._fail_pending_item(req_id, loop, fut, RuntimeError("Queen service stopped"))
            except queue.Empty:
                break

    @torch.no_grad()
    def _encode_and_lc0_sync(
        self, fen: str, history: list[str], top_k: int
    ) -> tuple[torch.Tensor, Lc0WDL | None, list[Lc0CandidateMove], dict[str, float]]:
        """Run LC0 BT5 once to get 16-layer hidden states, WDL, and legal policy probabilities."""
        encoder = self.generator.encoder
        device = self.generator.device
        amp = self.generator.amp

        planes = self._encode_fen_batch([fen], [history]).to(device)
        captured: list[torch.Tensor] = []
        orig_forward_encoder = encoder._forward_encoder

        def _capture_hook(x: torch.Tensor, layer: object) -> torch.Tensor:
            if not captured:
                captured.append(x)
            out = orig_forward_encoder(x, layer)
            captured.append(out)
            return out

        encoder._forward_encoder = _capture_hook
        try:
            lc0_out = encoder(input_planes=planes, return_dict=True)
        finally:
            del encoder._forward_encoder

        hidden = torch.stack(captured, dim=1).to(amp)
        if not self.generator.pov:
            black_idx = torch.tensor([sq ^ 56 for sq in range(64)], device=device)
            if self._turn_tensor([fen])[0]:
                hidden[0] = hidden[0, :, black_idx, :]
        enc_state = hidden[0]

        wdl_probs = F.softmax(lc0_out.wdl_logits[0].float(), dim=-1).tolist()
        w, d, l = float(wdl_probs[0]), float(wdl_probs[1]), float(wdl_probs[2])
        wdl = Lc0WDL(
            win=round(w, 4),
            draw=round(d, 4),
            loss=round(l, 4),
            expected_score=round(w + 0.5 * d, 4),
        )

        board = chess.Board(fen)
        lc0_top: list[Lc0CandidateMove] = []
        prob_map: dict[str, float] = {}
        if not board.is_game_over(claim_draw=False):
            legal_ucis, policy_indices = encoder.legal_moves_and_policy_indices(fen)
            if legal_ucis:
                legal_logits = lc0_out.policy_logits[0, policy_indices].float()
                legal_probs = F.softmax(legal_logits, dim=-1)
                ranked = sorted(
                    zip(legal_ucis, legal_probs.tolist(), legal_logits.tolist()),
                    key=lambda item: item[1],
                    reverse=True,
                )
                prob_map = {uci: float(prob) for uci, prob, _ in ranked}
                if top_k > 0:
                    for uci, prob, logit in ranked[:top_k]:
                        move = chess.Move.from_uci(uci)
                        lc0_top.append(
                            Lc0CandidateMove(
                                uci=uci,
                                san=board.san(move),
                                prob=round(float(prob), 4),
                                logit=round(float(logit), 4),
                            )
                        )
        return enc_state, wdl, lc0_top, prob_map

    def _encode_and_lc0_locked(
        self, fen: str, history: list[str], top_k: int
    ) -> tuple[torch.Tensor, Lc0WDL | None, list[Lc0CandidateMove], dict[str, float]]:
        with self._encoder_lock:
            return self._encode_and_lc0_sync(fen, history, top_k)

    async def _encode_and_lc0(
        self, fen: str, history: list[str], top_k: int
    ) -> tuple[torch.Tensor, Lc0WDL | None, list[Lc0CandidateMove], dict[str, float]]:
        return await asyncio.to_thread(self._encode_and_lc0_locked, fen, history, top_k)

    async def _generate_one(
        self,
        enc_state: torch.Tensor,
        prompt: str,
        *,
        temperature: float,
        top_k_sampling: int,
        top_p: float,
        max_tokens: int,
        request_seed: int,
    ) -> tuple[str, list[int], str | None]:
        from vllm import SamplingParams

        prompt_ids = self.generator._prompt_ids(prompt)
        sp_kw = dict(
            temperature=temperature,
            top_k=(top_k_sampling if temperature > 0 else -1),
            top_p=(top_p if temperature > 0 else 1.0),
            max_tokens=max_tokens,
            stop_token_ids=[self.generator.im_end],
            seed=request_seed,
            repetition_penalty=1.0,
        )
        if "flat_logprobs" in getattr(SamplingParams, "__struct_fields__", ()):
            sp_kw["flat_logprobs"] = False
        sampling = SamplingParams(**sp_kw)

        # IMPORTANT: No '-' in req_id so vLLM 0.16.0's `-{hex}` suffix strips cleanly.
        req_id = f"q{uuid.uuid4().hex[:12]}"
        loop = asyncio.get_running_loop()
        fut = loop.create_future()
        async with self._sem:
            self.active_requests += 1
            queued = False
            try:
                self._pending.put((req_id, prompt_ids, sampling, enc_state, loop, fut))
                queued = True
                final_out = await fut
            except asyncio.CancelledError:
                if queued:
                    self._abort_queue.put(req_id)
                raise
            finally:
                self.active_requests -= 1

        if final_out is None or not final_out.outputs:
            raise RuntimeError("vLLM AsyncLLM produced no output.")
        completion = final_out.outputs[0]
        ids = list(completion.token_ids)
        if ids and ids[-1] == self.generator.im_end:
            ids = ids[:-1]
        raw_text = self.generator.tok.decode(ids, skip_special_tokens=False)
        return raw_text, ids, completion.finish_reason

    def _build_critical_line(self, parsed: dict) -> CriticalLine:
        steps: list[CriticalLineStep] = []
        uci_list: list[str] = []
        san_list: list[str] = []
        for item in parsed["legal_steps"]:
            step_board = chess.Board(item["fen"])
            move = chess.Move.from_uci(item["uci"])
            san = step_board.san(move)
            uci_list.append(item["uci"])
            san_list.append(san)
            steps.append(
                CriticalLineStep(
                    ply=item["ply"],
                    fen=item["fen"],
                    uci=item["uci"],
                    san=san,
                )
            )
        illegal_at = parsed["illegal_at"]
        return CriticalLine(
            uci=uci_list,
            san=san_list,
            steps=steps,
            full_line_legal=(illegal_at is None and (parsed["parsed_move_count"] > 0 or parsed["terminal"])),
            illegal_at=illegal_at,
            terminal=bool(parsed["terminal"]),
        )

    def _parse_queen_output(
        self,
        board: chess.Board,
        raw_text: str,
        request_seed: int,
        prob_map: dict[str, float],
    ) -> dict:
        fen = board.fen()
        translator = self._Translator(board.turn)
        decoded_text = translator.decode_absolute(raw_text)
        best, move_source, critical_raw = self._eval_policy.choose_move(
            fen, raw_text, request_seed, self.move_policy
        )
        legal_best = best if best is not None and best in board.legal_moves else None
        best_uci = legal_best.uci() if legal_best else None
        best_san = board.san(legal_best) if legal_best else None

        candidates = self._analysis.legal_root_candidates(fen, raw_text)
        promising_moves: list[CandidateMove] = []
        for idx, cand in enumerate(candidates):
            cand_uci = cand.uci()
            src = (
                "best_move"
                if (best_uci == cand_uci and move_source == "best_move")
                else ("promising_move" if idx > 0 or move_source != "best_move" else move_source)
            )
            promising_moves.append(
                CandidateMove(
                    uci=cand_uci,
                    san=board.san(cand),
                    source=src,
                    lc0_prob=(round(prob_map[cand_uci], 4) if cand_uci in prob_map else None),
                )
            )

        fields = self._analysis.field_map(raw_text)
        eval_text = translator.decode_absolute(fields["EVALUATION"]) if "EVALUATION" in fields else None
        parsed_eval, _ = self._analysis.parse_model_evaluation(raw_text, board.turn)
        evaluation = ParsedEvaluation(
            text=eval_text,
            root_pov=(parsed_eval["root_pov"] if parsed_eval else None),
            winrate=(round(float(parsed_eval["winrate"]), 4) if parsed_eval else None),
            kind=(parsed_eval["kind"] if parsed_eval else None),
        )
        return {
            "best_move_uci": best_uci,
            "best_move_san": best_san,
            "move_source": move_source,
            "promising_moves": promising_moves,
            "critical_line": self._build_critical_line(critical_raw),
            "evaluation": evaluation,
            "analysis": decoded_text,
        }

    async def _analyze_position_core(
        self,
        board: chess.Board,
        history: list[str],
        *,
        top_k: int,
        prompt: str,
        temperature: float,
        top_k_sampling: int,
        top_p: float,
        max_tokens: int,
        seed: int,
        game_id: int,
    ) -> AnalyzeResponse:
        t0 = time.perf_counter()
        fen = board.fen()
        side = "white" if board.turn == chess.WHITE else "black"

        if board.is_game_over(claim_draw=False):
            term_text = self._analysis.terminal_analysis(board)
            term_eval = self._analysis.terminal_evaluation(board)
            return AnalyzeResponse(
                fen=fen,
                side_to_move=side,
                best_move_uci=None,
                best_move_san=None,
                move_source="no_legal_moves",
                promising_moves=[],
                lc0_top_moves=[],
                lc0_wdl=None,
                critical_line=CriticalLine(
                    uci=[],
                    san=[],
                    steps=[],
                    full_line_legal=True,
                    illegal_at=None,
                    terminal=True,
                ),
                evaluation=ParsedEvaluation(
                    text=term_text,
                    root_pov=term_eval["root_pov"],
                    winrate=term_eval["winrate"],
                    kind=term_eval["kind"],
                ),
                analysis=term_text,
                raw_text=term_text,
                usage=UsageInfo(
                    generated_tokens=0,
                    finish_reason="terminal",
                    latency_ms=int((time.perf_counter() - t0) * 1000),
                ),
            )

        enc_state, wdl, lc0_top, prob_map = await self._encode_and_lc0(fen, history, top_k)
        req_seed = _request_seed(seed, game_id, board.ply())
        raw_text, ids, finish_reason = await self._generate_one(
            enc_state,
            prompt,
            temperature=temperature,
            top_k_sampling=top_k_sampling,
            top_p=top_p,
            max_tokens=max_tokens,
            request_seed=req_seed,
        )
        parsed = self._parse_queen_output(board, raw_text, req_seed, prob_map)
        return AnalyzeResponse(
            fen=fen,
            side_to_move=side,
            best_move_uci=parsed["best_move_uci"],
            best_move_san=parsed["best_move_san"],
            move_source=parsed["move_source"],
            promising_moves=parsed["promising_moves"],
            lc0_top_moves=lc0_top,
            lc0_wdl=wdl,
            critical_line=parsed["critical_line"],
            evaluation=parsed["evaluation"],
            analysis=parsed["analysis"],
            raw_text=raw_text,
            usage=UsageInfo(
                generated_tokens=len(ids),
                finish_reason=finish_reason,
                latency_ms=int((time.perf_counter() - t0) * 1000),
            ),
        )

    async def _evaluate_single_move(
        self,
        root_board: chess.Board,
        history: list[str],
        move: chess.Move,
        lc0_before: float | None,
        *,
        prompt: str,
        temperature: float,
        top_k_sampling: int,
        top_p: float,
        max_tokens: int,
        seed: int,
        game_id: int,
    ) -> MoveEvaluationResult:
        t0 = time.perf_counter()
        move_uci = move.uci()
        move_san = root_board.san(move)

        after_board = root_board.copy(stack=False)
        after_board.push(move)
        after_fen = after_board.fen()
        after_history = (history + [root_board.fen()])[-7:]

        if after_board.is_game_over(claim_draw=False):
            outcome = after_board.outcome(claim_draw=False)
            outcome_str = outcome.result() if outcome else None
            if after_board.is_checkmate():
                score_after = 1.0
                mover_eval = ParsedEvaluation(
                    text="Checkmate delivered by the mover.",
                    root_pov="+M0",
                    winrate=1.0,
                    kind="mate",
                )
                opp_eval = ParsedEvaluation(
                    text="Checkmated.",
                    root_pov="-M0",
                    winrate=0.0,
                    kind="mate",
                )
            else:
                score_after = 0.5
                mover_eval = ParsedEvaluation(
                    text="Position is drawn.",
                    root_pov="+0.00",
                    winrate=0.5,
                    kind="pawn",
                )
                opp_eval = mover_eval
            delta = (
                round(score_after - lc0_before, 4) if lc0_before is not None else None
            )
            term_text = self._analysis.terminal_analysis(after_board)
            return MoveEvaluationResult(
                move_uci=move_uci,
                move_san=move_san,
                after_fen=after_fen,
                is_terminal=True,
                outcome=outcome_str,
                lc0_expected_score_before=lc0_before,
                lc0_expected_score_after=score_after,
                lc0_score_delta=delta,
                opponent_best_move_uci=None,
                opponent_best_move_san=None,
                opponent_promising_moves=[],
                opponent_critical_line=CriticalLine(
                    uci=[],
                    san=[],
                    steps=[],
                    full_line_legal=True,
                    illegal_at=None,
                    terminal=True,
                ),
                opponent_evaluation=opp_eval,
                mover_pov_evaluation=mover_eval,
                analysis=term_text,
                raw_text=term_text,
                usage=UsageInfo(
                    generated_tokens=0,
                    finish_reason="terminal",
                    latency_ms=int((time.perf_counter() - t0) * 1000),
                ),
            )

        enc_state, opp_wdl, _, opp_prob_map = await self._encode_and_lc0(
            after_fen, after_history, top_k=0
        )
        req_seed = _request_seed(seed, game_id, after_board.ply())
        raw_text, ids, finish_reason = await self._generate_one(
            enc_state,
            prompt,
            temperature=temperature,
            top_k_sampling=top_k_sampling,
            top_p=top_p,
            max_tokens=max_tokens,
            request_seed=req_seed,
        )
        parsed = self._parse_queen_output(after_board, raw_text, req_seed, opp_prob_map)
        score_after = (
            round(1.0 - opp_wdl.expected_score, 4) if opp_wdl is not None else None
        )
        delta = (
            round(score_after - lc0_before, 4)
            if (score_after is not None and lc0_before is not None)
            else None
        )
        opp_eval: ParsedEvaluation = parsed["evaluation"]
        mover_eval = _invert_eval_for_mover(opp_eval)

        return MoveEvaluationResult(
            move_uci=move_uci,
            move_san=move_san,
            after_fen=after_fen,
            is_terminal=False,
            outcome=None,
            lc0_expected_score_before=lc0_before,
            lc0_expected_score_after=score_after,
            lc0_score_delta=delta,
            opponent_best_move_uci=parsed["best_move_uci"],
            opponent_best_move_san=parsed["best_move_san"],
            opponent_promising_moves=parsed["promising_moves"],
            opponent_critical_line=parsed["critical_line"],
            opponent_evaluation=opp_eval,
            mover_pov_evaluation=mover_eval,
            analysis=parsed["analysis"],
            raw_text=raw_text,
            usage=UsageInfo(
                generated_tokens=len(ids),
                finish_reason=finish_reason,
                latency_ms=int((time.perf_counter() - t0) * 1000),
            ),
        )

    async def analyze(self, req: AnalyzeRequest) -> AnalyzeResponse:
        board, history = _validate_board(req.fen, req.history)
        prompt = req.prompt if req.prompt is not None else self.default_prompt

        explicit_moves: list[chess.Move] = []
        if req.candidate_moves:
            seen: set[str] = set()
            for m_str in req.candidate_moves:
                mv = _parse_move_input(board, m_str)
                if mv.uci() not in seen:
                    seen.add(mv.uci())
                    explicit_moves.append(mv)

        effective_top_k = max(req.top_k, req.explain_top_k)
        root_res = await self._analyze_position_core(
            board,
            history,
            top_k=effective_top_k,
            prompt=prompt,
            temperature=req.temperature,
            top_k_sampling=req.top_k_sampling,
            top_p=req.top_p,
            max_tokens=req.max_tokens,
            seed=req.seed,
            game_id=req.game_id,
        )

        target_moves = explicit_moves
        if not target_moves and req.explain_top_k > 0 and not board.is_game_over(claim_draw=False):
            target_moves = [
                chess.Move.from_uci(c.uci) for c in root_res.lc0_top_moves[: req.explain_top_k]
            ]

        if req.top_k < len(root_res.lc0_top_moves):
            root_res.lc0_top_moves = root_res.lc0_top_moves[: req.top_k]

        if target_moves:
            lc0_before = root_res.lc0_wdl.expected_score if root_res.lc0_wdl else None
            explanations = await asyncio.gather(
                *[
                    self._evaluate_single_move(
                        board,
                        history,
                        mv,
                        lc0_before,
                        prompt=prompt,
                        temperature=req.temperature,
                        top_k_sampling=req.top_k_sampling,
                        top_p=req.top_p,
                        max_tokens=req.max_tokens,
                        seed=req.seed,
                        game_id=req.game_id,
                    )
                    for mv in target_moves
                ]
            )
            root_res.candidate_explanations = list(explanations)

        return root_res

    async def policy(self, req: PolicyRequest) -> PolicyResponse:
        """Fast path: LC0 BT5 WDL + policy Top-K without any Queen text generation."""
        t0 = time.perf_counter()
        board, history = _validate_board(req.fen, req.history)
        _, wdl, lc0_top, _ = await self._encode_and_lc0(board.fen(), history, req.top_k)
        terminal = board.is_game_over(claim_draw=False)
        return PolicyResponse(
            fen=board.fen(),
            side_to_move="white" if board.turn == chess.WHITE else "black",
            is_terminal=terminal,
            outcome=(board.result(claim_draw=False) if terminal else None),
            lc0_wdl=wdl,
            lc0_top_moves=lc0_top,
            latency_ms=int((time.perf_counter() - t0) * 1000),
        )

    async def evaluate_move(self, req: EvaluateMoveRequest) -> EvaluateMoveResponse:
        board, history = _validate_board(req.fen, req.history)
        if board.is_game_over(claim_draw=False):
            raise ValueError(f"Position is already terminal: {board.fen()}")

        raw_moves: list[str] = []
        if req.move:
            raw_moves.append(req.move)
        if req.moves:
            raw_moves.extend(req.moves)

        parsed_moves: list[chess.Move] = []
        seen: set[str] = set()
        for m_str in raw_moves:
            mv = _parse_move_input(board, m_str)
            if mv.uci() not in seen:
                seen.add(mv.uci())
                parsed_moves.append(mv)

        prompt = req.prompt if req.prompt is not None else self.default_prompt
        _, root_wdl, lc0_top, _ = await self._encode_and_lc0(
            board.fen(), history, req.top_k
        )
        lc0_before = root_wdl.expected_score if root_wdl else None

        move_tasks = [
            self._evaluate_single_move(
                board,
                history,
                mv,
                lc0_before,
                prompt=prompt,
                temperature=req.temperature,
                top_k_sampling=req.top_k_sampling,
                top_p=req.top_p,
                max_tokens=req.max_tokens,
                seed=req.seed,
                game_id=req.game_id,
            )
            for mv in parsed_moves
        ]

        root_res: AnalyzeResponse | None = None
        if req.include_root_analysis:
            root_task = self._analyze_position_core(
                board,
                history,
                top_k=req.top_k,
                prompt=prompt,
                temperature=req.temperature,
                top_k_sampling=req.top_k_sampling,
                top_p=req.top_p,
                max_tokens=req.max_tokens,
                seed=req.seed,
                game_id=req.game_id,
            )
            results = await asyncio.gather(root_task, *move_tasks)
            root_res = results[0]
            eval_results = list(results[1:])
        else:
            eval_results = list(await asyncio.gather(*move_tasks))

        side = "white" if board.turn == chess.WHITE else "black"
        return EvaluateMoveResponse(
            fen=board.fen(),
            side_to_move=side,
            lc0_wdl=root_wdl,
            lc0_top_moves=lc0_top,
            root_analysis=root_res,
            evaluations=eval_results,
            evaluation=(eval_results[0] if len(eval_results) == 1 else None),
        )
