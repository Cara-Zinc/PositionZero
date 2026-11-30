import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Chess, type Color, type Square } from "chess.js";
import { AnalysisTimeline } from "./components/AnalysisTimeline";
import { BackgroundMusic } from "./components/BackgroundMusic";
import { BoardStylePicker } from "./components/BoardStylePicker";
import { ChessBoard } from "./components/ChessBoard";
import { ImportDialog } from "./components/ImportDialog";
import { LogoMark } from "./components/LogoMark";
import { QueenCoachPanel } from "./components/QueenCoachPanel";
import { ReviewView } from "./components/ReviewView";
import { applyBoardVariables, useThemeId } from "./lib/appearance";
import { explainLine } from "./lib/coach";
import { clampAnalysisCursor, cursorForStudy, fenAtCursor, movesThroughCursor } from "./lib/analysisHistory";
import { isAbortError, queenPolicy } from "./lib/queen";
import {
  historyAt, lineFromUci, mergeCandidates, principalLine, recommendedMove, severityFromLoss,
} from "./lib/teaching";
import { useQueenCoach, type CoachMove } from "./lib/useQueenCoach";
import { epdKey, findOpening, loadOpeningBook, type OpeningRecord } from "./lib/openings";
import {
  addPlayerAlias, clearAnalysisCache, dueCards, gradeCard, listCards, listPlayerAliases,
  listStudies, nextCardNumber, saveCard, saveStudy,
} from "./lib/storage";
import { resolvePalette, resolveTheme } from "./lib/themes";
import type {
  ImportedGame, ImportedMove, MoveEvaluation, QueenPolicy, ReviewGrade, Study, TrainingCard,
} from "./types";

const START_FEN = new Chess().fen();
const ChessBoard3D = lazy(() => import("./components/ChessBoard3D").then(module => ({ default: module.ChessBoard3D })));

function now(): string { return new Date().toISOString(); }
function pz(number: number): string { return `PZ—${number.toString().padStart(4, "0")}`; }


function makeTransientStudy(): Study {
  const timestamp = now();
  return {
    id: "transient", cardNumber: 0, title: "Unfiled position", sourceType: "manual",
    sourceGameId: null, accountId: null, rootFen: START_FEN, currentFen: START_FEN,
    originalPgn: null, moveTree: [], notes: "", tags: [], createdAt: timestamp, updatedAt: timestamp,
  };
}

export default function App() {
  const [studies, setStudies] = useState<Study[]>([]);
  const [current, setCurrent] = useState<Study>(makeTransientStudy);
  const [orientation, setOrientation] = useState<Color>("w");
  const [boardMode, setBoardMode] = useState<"2d" | "3d">("2d");
  const [inverted, setInverted] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [pendingGames, setPendingGames] = useState<ImportedGame[]>([]);
  const [setupGame, setSetupGame] = useState<ImportedGame | null>(null);
  const [selectedPly, setSelectedPly] = useState(0);
  const [evaluations, setEvaluations] = useState<Record<number, MoveEvaluation>>({});
  const [scanProgress, setScanProgress] = useState<number | null>(null);
  const [cards, setCards] = useState<TrainingCard[]>([]);
  const [reviewCards, setReviewCards] = useState<TrainingCard[] | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [opening, setOpening] = useState<OpeningRecord | null>(null);
  const themeId = useThemeId();
  const appRef = useRef<HTMLDivElement>(null);
  const saveTimer = useRef<number | null>(null);
  const currentIdRef = useRef(current.id);
  const scanControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    currentIdRef.current = current.id;
    scanControllerRef.current?.abort();
    scanControllerRef.current = null;
    setScanProgress(null);
    setEvaluations({});
  }, [current.id]);

  const currentGame = useMemo<ImportedGame | null>(() => current.originalPgn ? {
    id: current.sourceGameId || current.id,
    title: current.title,
    headers: {},
    originalPgn: current.originalPgn,
    startFen: current.rootFen,
    moves: current.moveTree,
  } : null, [current]);
  const cursor = clampAnalysisCursor(selectedPly, current.moveTree.length);
  const history = useMemo(
    () => historyAt(current.rootFen, current.moveTree, cursor),
    [current.rootFen, current.moveTree, cursor],
  );
  const lastMove = useMemo<CoachMove | null>(() => {
    const move = cursor > 0 ? current.moveTree[cursor - 1] : undefined;
    if (!move || move.fenAfter !== current.currentFen) return null;
    return {
      uci: move.uci, san: move.san, fenBefore: move.fenBefore,
      historyBefore: historyAt(current.rootFen, current.moveTree, cursor - 1),
    };
  }, [current.rootFen, current.moveTree, current.currentFen, cursor]);
  const [coach, coachActions] = useQueenCoach(current.currentFen, history, lastMove);
  const revealed = coach.mode === "explore" || coach.hintLevel >= 3;
  const recommended = recommendedMove(coach.policy, coach.analysis);
  const plan = principalLine(coach.analysis);
  const planKey = plan.join(" ");
  const insight = useMemo(() => {
    if (!revealed || !recommended) return null;
    return explainLine(current.currentFen, lineFromUci(planKey ? planKey.split(" ") : [recommended.uci]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealed, current.currentFen, recommended?.uci, planKey]);
  // Solve mode keeps the board clean until the student asks: hint 1 marks the
  // piece, hint 2 draws the candidate set, the answer adds Queen's line.
  const arrows = useMemo(() => {
    if (!revealed && coach.hintLevel < 2) return [];
    return mergeCandidates(coach.policy, coach.analysis, 3).slice(0, 3)
      .map((candidate) => ({ from: candidate.uci.slice(0, 2), to: candidate.uci.slice(2, 4) }));
  }, [revealed, coach.hintLevel, coach.policy, coach.analysis]);
  const evidenceSquares = useMemo(() => {
    if (revealed) return insight?.evidenceSquares ?? [];
    return coach.hintLevel >= 1 && recommended ? [recommended.uci.slice(0, 2)] : [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealed, insight, coach.hintLevel, recommended?.uci]);
  const suggestions = useMemo(() => Object.values(evaluations)
    .filter((evaluation) => evaluation.severity !== "info")
    .sort((a, b) => b.loss - a.loss)
    .slice(0, 3), [evaluations]);

  // Day palette on the document: every board in the app, including the review
  // and screenshot dialogs, inherits the chosen skin from these variables.
  useEffect(() => {
    applyBoardVariables(resolvePalette(resolveTheme(themeId), false), document.documentElement);
  }, [themeId]);

  // The shell re-declares the same skin for a dark room, so night mode dims the
  // board without changing which skin is selected.
  useEffect(() => {
    if (appRef.current) applyBoardVariables(resolvePalette(resolveTheme(themeId), inverted), appRef.current);
  }, [themeId, inverted]);

  useEffect(() => {
    Promise.all([listStudies(), listCards()]).then(([loadedStudies, loadedCards]) => {
      setStudies(loadedStudies);
      setCards(loadedCards);
      if (loadedStudies[0]) {
        setCurrent(loadedStudies[0]);
        setSelectedPly(cursorForStudy(loadedStudies[0]));
      }
    });
  }, []);

  useEffect(() => {
    let live = true;
    findOpening(current.currentFen).then((record) => { if (live) setOpening(record); }).catch(() => setOpening(null));
    return () => { live = false; };
  }, [current.currentFen]);

  function persist(next: Study): void {
    setCurrent(next);
    if (next.id === "transient") return;
    setStudies((items) => [next, ...items.filter((item) => item.id !== next.id)]);
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void saveStudy(next), 180);
  }

  /** Plays `ucis` from the current cursor, replacing any later plies. */
  function applyMoves(ucis: string[]): ImportedMove[] {
    const chess = new Chess(current.currentFen);
    const branch = movesThroughCursor(current.moveTree, cursor);
    const played: ImportedMove[] = [];
    for (const uci of ucis) {
      const fenBefore = chess.fen();
      let move: ReturnType<Chess["move"]>;
      try {
        move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || "q" });
      } catch {
        break;
      }
      if (!move) break;
      played.push({
        ply: branch.length + played.length + 1,
        color: move.color,
        san: move.san,
        uci: `${move.from}${move.to}${move.promotion || ""}`,
        fenBefore,
        fenAfter: chess.fen(),
        comments: [], nags: [],
      });
    }
    if (!played.length) return played;
    persist({ ...current, currentFen: chess.fen(), moveTree: [...branch, ...played], updatedAt: now() });
    setSelectedPly(branch.length + played.length);
    setEvaluations({});
    return played;
  }

  /** A move the student makes on the board. If auto-ask is enabled in Explore mode, Queen also reviews it in full. */
  function movePiece(from: Square, to: Square): boolean {
    const piece = new Chess(current.currentFen).get(from);
    const promotes = piece?.type === "p" && (to[1] === "8" || to[1] === "1");
    const [move] = applyMoves([`${from}${to}${promotes ? "q" : ""}`]);
    if (!move) return false;
    if (coach.autoAsk && coach.mode === "explore" && coach.connection === "ready") {
      coachActions.reviewMove({ uci: move.uci, san: move.san, fenBefore: move.fenBefore, historyBefore: history });
    }
    return true;
  }

  async function prepareGame(game: ImportedGame): Promise<void> {
    const aliases = (await listPlayerAliases()).map((alias) => alias.toLowerCase());
    const whiteMatch = aliases.includes((game.headers.White || "").toLowerCase());
    const blackMatch = aliases.includes((game.headers.Black || "").toLowerCase());
    if (whiteMatch !== blackMatch) {
      await createStudyFromGame(game, whiteMatch ? "w" : "b");
    } else {
      setSetupGame(game);
      setPendingGames([]);
    }
  }

  async function createStudyFromGame(game: ImportedGame, player: Color | "both"): Promise<void> {
    const cardNumber = await nextCardNumber();
    const timestamp = now();
    const study: Study = {
      id: crypto.randomUUID(), cardNumber, title: game.title, sourceType: "pgn",
      sourceGameId: game.id, accountId: null, rootFen: game.startFen, currentFen: game.startFen,
      originalPgn: game.originalPgn, moveTree: game.moves, notes: "", tags: [`player:${player}`],
      createdAt: timestamp, updatedAt: timestamp,
    };
    if (player !== "both") {
      await addPlayerAlias(player === "w" ? game.headers.White || "" : game.headers.Black || "");
    }
    await saveStudy(study);
    setStudies((items) => [study, ...items]);
    setCurrent(study);
    setSelectedPly(0);
    setPendingGames([]);
    setSetupGame(null);
    setImportOpen(false);
  }

  async function createStudyFromPosition(fen: string, sourceType: "fen" | "vision"): Promise<void> {
    const cardNumber = await nextCardNumber();
    const timestamp = now();
    const study: Study = {
      id: crypto.randomUUID(), cardNumber, title: sourceType === "vision" ? "Recognized position" : "Imported position",
      sourceType, sourceGameId: null, accountId: null, rootFen: fen, currentFen: fen,
      originalPgn: null, moveTree: [], notes: "", tags: [], createdAt: timestamp, updatedAt: timestamp,
    };
    await saveStudy(study);
    setStudies((items) => [study, ...items]);
    setCurrent(study);
    setSelectedPly(0);
    setImportOpen(false);
  }

  function choosePly(cursor: number): void {
    const nextCursor = clampAnalysisCursor(cursor, current.moveTree.length);
    setSelectedPly(nextCursor);
    persist({
      ...current,
      currentFen: fenAtCursor(current.rootFen, current.moveTree, nextCursor),
      updatedAt: now(),
    });
  }

  /**
   * Whole-game scan with Queen's LC0 BT5 value head (milliseconds per position):
   * flags moves whose expected score dropped. Queen explains a flagged move on demand.
   */
  async function scanGame(): Promise<void> {
    if (!currentGame || scanProgress !== null) return;
    const studyId = current.id;
    const controller = new AbortController();
    scanControllerRef.current?.abort();
    scanControllerRef.current = controller;
    setEvaluations({});
    setScanProgress(0);
    const positions = [currentGame.startFen, ...currentGame.moves.map((move) => move.fenAfter)];
    const book: Record<string, OpeningRecord> = await loadOpeningBook().catch(() => ({}));
    if (controller.signal.aborted || currentIdRef.current !== studyId) return;
    const firstNonBook = positions.findIndex((fen) => !book[epdKey(fen)]);
    const analysisStart = Math.max(0, firstNonBook < 0 ? positions.length - 1 : firstNonBook - 1);
    const results: Array<QueenPolicy | null> = Array(positions.length).fill(null);
    let done = 0;
    let failure: unknown = null;
    const queue = positions.map((_, index) => index).filter((index) => index >= analysisStart);
    const total = Math.max(1, queue.length);
    const worker = async () => {
      for (let index = queue.shift(); index !== undefined; index = queue.shift()) {
        if (controller.signal.aborted) return;
        try {
          results[index] = await queenPolicy(
            positions[index],
            positions.slice(Math.max(0, index - 7), index),
            8,
            controller.signal,
          );
        } catch (error) {
          if (!isAbortError(error)) failure = error;
        }
        done += 1;
        if (!controller.signal.aborted && currentIdRef.current === studyId) {
          setScanProgress(Math.min(1, done / total));
        }
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    if (controller.signal.aborted || currentIdRef.current !== studyId) return;
    const next: Record<number, MoveEvaluation> = {};
    const playerTag = current.tags.find((tag) => tag.startsWith("player:")) || "player:both";
    currentGame.moves.forEach((move, index) => {
      if (playerTag !== "player:both" && playerTag !== `player:${move.color}`) return;
      const before = results[index];
      const after = results[index + 1];
      if (!before?.lc0_wdl || !after) return;
      const expectationBefore = before.lc0_wdl.expected_score;
      const mated = after.is_terminal && after.outcome !== "1/2-1/2";
      const expectationAfter = after.is_terminal
        ? (mated ? 1 : 0.5)
        : after.lc0_wdl ? 1 - after.lc0_wdl.expected_score : expectationBefore;
      const loss = Math.max(0, expectationBefore - expectationAfter);
      next[move.ply] = {
        ply: move.ply,
        expectationBefore,
        expectationAfter,
        loss,
        severity: severityFromLoss(loss),
        bestMove: before.lc0_top_moves[0]?.uci ?? null,
        bestMoveSan: before.lc0_top_moves[0]?.san ?? null,
      };
    });
    if (scanControllerRef.current === controller) scanControllerRef.current = null;
    setEvaluations(next);
    setScanProgress(null);
    if (failure && !Object.keys(next).length) window.alert(`Scan failed: ${failure instanceof Error ? failure.message : String(failure)}`);
  }

  async function makeCard(): Promise<void> {
    if (!recommended || current.id === "transient") return;
    const accepted = new Set([recommended.uci]);
    for (const move of coach.analysis?.promising_moves ?? []) {
      if ((move.lc0_prob ?? 0) >= 0.2) accepted.add(move.uci);
    }
    const timestamp = now();
    const card: TrainingCard = {
      id: crypto.randomUUID(), studyId: current.id, promptFen: current.currentFen,
      acceptedMoves: [...accepted],
      forcingLine: (plan.length ? plan : [recommended.uci]).slice(0, 4),
      motifTags: [insight?.motif ?? (coach.analysis ? "QUEEN PLAN" : "LC0 POLICY")],
      dueAt: timestamp, intervalDays: 0, lapses: 0, createdAt: timestamp, updatedAt: timestamp,
    };
    await saveCard(card);
    setCards((items) => [card, ...items]);
  }

  async function beginReview(): Promise<void> {
    setReviewCards(await dueCards());
  }

  async function applyGrade(card: TrainingCard, grade: ReviewGrade): Promise<void> {
    const updated = await gradeCard(card, grade);
    setCards((items) => items.map((item) => item.id === card.id ? updated : item));
  }

  function exportPgn(): void {
    if (!current.originalPgn) return;
    const blob = new Blob([current.originalPgn], { type: "application/x-chess-pgn" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${current.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "study"}.pgn`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  if (reviewCards) return <ReviewView cards={reviewCards} studies={studies} inverted={inverted} onGrade={applyGrade} onExit={() => setReviewCards(null)} />;

  return <div className={inverted ? "app is-inverted" : "app"} ref={appRef}>
    <header className="app-header">
      <button type="button" className="mobile-index" onClick={() => setSidebarOpen((open) => !open)}>INDEX</button>
      <div className="brand"><LogoMark size={30} /><span>POSITION</span><strong>ZERO</strong></div>
      <nav aria-label="Application actions">
        <BackgroundMusic />
        <button type="button" onClick={() => setImportOpen(true)}>Import</button>
        <button type="button" onClick={beginReview}>Review <span className="count">{cards.filter((card) => new Date(card.dueAt) <= new Date()).length}</span></button>
        <button type="button" onClick={() => setOrientation((value) => value === "w" ? "b" : "w")}>Flip</button>
        <BoardStylePicker inverted={inverted} />
        <button type="button" onClick={() => setInverted((value) => !value)} aria-label="Toggle night mode" title="Toggle night mode">◐</button>
      </nav>
    </header>

    <div className="workspace">
      <aside className={`study-index ${sidebarOpen ? "is-open" : ""}`}>
        <div className="index-heading"><span className="eyebrow">POSITION FILE</span><strong>{studies.length.toString().padStart(2, "0")}</strong></div>
        <div className="study-list">
          {studies.length === 0 && <div className="empty-index">No filed positions.<br />Import material to begin.</div>}
          {studies.map((study) => <button type="button" key={study.id} className={study.id === current.id ? "study-card is-active" : "study-card"} onClick={() => { setCurrent(study); setSelectedPly(cursorForStudy(study)); setSidebarOpen(false); }}>
            <span className="card-number">{pz(study.cardNumber)}</span>
            <strong>{study.title}</strong>
            <small>{study.sourceType} · {study.tags[0] || "unclassified"}</small>
          </button>)}
        </div>
        <div className="index-footer"><button type="button" className="new-position" onClick={() => setImportOpen(true)}>＋ New material</button><button type="button" onClick={() => { coachActions.clearCache(); void clearAnalysisCache(); }}>Clear cache</button></div>
      </aside>

      <main className={`laboratory${boardMode === "3d" ? " has-3d-board" : ""}`}>
        <section className={`board-column${boardMode === "3d" ? " is-3d" : ""}`}>
          <div className="position-heading">
            <div><span className="card-stamp">{current.id === "transient" ? "PZ—ZERO" : pz(current.cardNumber)}</span><h1>{current.title}</h1>{opening && <small className="opening-name">{opening.eco} / {opening.name}</small>}</div>
            <div className="position-actions">
              {currentGame && <button type="button" onClick={scanGame} disabled={scanProgress !== null || coach.connection !== "ready"} title="Flag mistakes with Queen's LC0 value head">{scanProgress === null ? "Scan game" : `${Math.round(scanProgress * 100)}%`}</button>}
              {current.originalPgn && <button type="button" onClick={exportPgn}>Export PGN</button>}
            </div>
          </div>
          <div className="board-view-controls" role="group" aria-label="棋盘显示方式">
            <button type="button" aria-pressed={boardMode === "2d"} onClick={() => setBoardMode("2d")}>2D 棋盘</button>
            <button type="button" aria-pressed={boardMode === "3d"} onClick={() => setBoardMode("3d")}>3D 黑白</button>
            {boardMode === "3d" && <span>经典套装 · 本地模型</span>}
          </div>
          {boardMode === "3d" ? <Suspense fallback={<div className="board-3d-loading" role="status">正在准备 3D 棋盘…</div>}>
            <ChessBoard3D fen={current.currentFen} orientation={orientation} onMove={movePiece} arrows={arrows} evidenceSquares={evidenceSquares} onFallback={() => setBoardMode("2d")} />
          </Suspense> : <ChessBoard fen={current.currentFen} orientation={orientation} onMove={movePiece} arrows={arrows} evidenceSquares={evidenceSquares} />}
          <div className="board-turn" role="status">
            <strong>{new Chess(current.currentFen).turn() === "w" ? "WHITE TO MOVE" : "BLACK TO MOVE"}</strong>
            <span>{boardMode === "3d" ? "Click to move · Drag to orbit · Scroll to zoom" : "Click a piece, then a marked square — or drag it."}</span>
          </div>
          <AnalysisTimeline moves={current.moveTree} cursor={selectedPly} evaluations={evaluations} onNavigate={choosePly} />
          <div className="fen-strip"><span>FEN</span><code>{current.currentFen}</code><button type="button" onClick={() => navigator.clipboard.writeText(current.currentFen)}>Copy</button></div>
          {suggestions.length > 0 && <div className="card-suggestions">
            <span className="eyebrow">CARD CANDIDATES</span>
            {suggestions.map((candidate) => <button type="button" key={candidate.ply} onClick={() => {
              // Open the position right after the move so the coach reviews it.
              const moveIndex = current.moveTree.findIndex((move) => move.ply === candidate.ply);
              choosePly(moveIndex >= 0 ? moveIndex + 1 : candidate.ply);
            }}>
              <strong>PLY {candidate.ply}</strong><span>{candidate.severity} · −{Math.round(candidate.loss * 100)}% expectation{candidate.bestMoveSan ? ` · better ${candidate.bestMoveSan}` : ""}</span><i>Review →</i>
            </button>)}
          </div>}
          <label className="study-notes"><span className="eyebrow">YOUR NOTE</span><textarea value={current.notes} onChange={(event) => persist({ ...current, notes: event.target.value, updatedAt: now() })} placeholder="What pattern should you recognize next time?" /></label>
        </section>

        <QueenCoachPanel
          fen={current.currentFen}
          coach={coach}
          actions={coachActions}
          insight={insight}
          onPlayMove={(uci) => void applyMoves([uci])}
          onPlayLine={(ucis) => void applyMoves(ucis)}
          onUndoLastMove={cursor > 0 ? () => choosePly(cursor - 1) : undefined}
          onMakeCard={makeCard}
          canMakeCard={Boolean(recommended && current.id !== "transient")}
        />
      </main>
    </div>

    {importOpen && <ImportDialog onClose={() => setImportOpen(false)} onGames={(games) => games.length === 1 ? void prepareGame(games[0]) : setPendingGames(games)} onPosition={createStudyFromPosition} />}
    {pendingGames.length > 1 && <div className="modal-backdrop"><section className="game-picker" role="dialog" aria-modal="true"><span className="eyebrow">MULTI-GAME PGN</span><h2>Choose a game</h2>{pendingGames.map((game) => <button type="button" key={game.id} onClick={() => prepareGame(game)}><strong>{game.title}</strong><span>{game.headers.Date || "Unknown date"} · {game.headers.Result || "*"}</span></button>)}</section></div>}
    {setupGame && <div className="modal-backdrop"><section className="side-picker" role="dialog" aria-modal="true">
      <span className="eyebrow">PLAYER IDENTITY</span><h2>Which moves are yours?</h2><p>This name will be remembered for later PGN imports.</p>
      <button type="button" onClick={() => createStudyFromGame(setupGame, "w")}><span>White</span><strong>{setupGame.headers.White || "White"}</strong></button>
      <button type="button" onClick={() => createStudyFromGame(setupGame, "b")}><span>Black</span><strong>{setupGame.headers.Black || "Black"}</strong></button>
      <button type="button" onClick={() => createStudyFromGame(setupGame, "both")}><span>Both sides</span><strong>Analyze every move</strong></button>
    </section></div>}
  </div>;
}
