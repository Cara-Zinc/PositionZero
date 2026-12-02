import { DEFAULT_TITLE_TAG } from "./lib/studyLabels";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Chess, type Color, type Square } from "chess.js";
import { AnalysisTimeline } from "./components/AnalysisTimeline";
import { ArchiveView } from "./components/ArchiveView";
import { StudyQuickSwitcher } from "./components/StudyQuickSwitcher";
import { setLocale, t, useI18n, localizeKnown } from "./lib/i18n";
import { BackgroundMusic } from "./components/BackgroundMusic";
import { BoardStylePicker } from "./components/BoardStylePicker";
import { ChessBoard } from "./components/ChessBoard";
import { ImportDialog } from "./components/ImportDialog";
import { LogoMark } from "./components/LogoMark";
import { EvalBar } from "./components/EvalBar";
import { readEvalBarVisible, saveEvalBarVisible } from "./lib/evalBar";
import { QueenCoachPanel } from "./components/QueenCoachPanel";
import { ReviewView } from "./components/ReviewView";
import { applyBoardVariables, useThemeId } from "./lib/appearance";
import { explainLine } from "./lib/coach";
import { clampAnalysisCursor, cursorForStudy, fenAtCursor, movesThroughCursor } from "./lib/analysisHistory";
import { isAbortError, queenPolicy } from "./lib/queen";
import {
  historyAt, lineFromUci, mergeCandidates, principalLine, recommendedMove, severityFromLoss, turnOf,
} from "./lib/teaching";
import { assessmentRevealed, useQueenCoach, type CoachMove } from "./lib/useQueenCoach";
import { epdKey, resolveStudyOpening, loadOpeningBook, type OpeningRecord } from "./lib/openings";
import {
  addPlayerAlias, clearAnalysisCache, deleteStudy, dueCards, gradeCard, listCards, listPlayerAliases,
  listStudies, nextCardNumber, saveCard, saveStudy,
} from "./lib/storage";
import { resolvePalette, resolveTheme } from "./lib/themes";
import type {
  ImportedGame, ImportedMove, MoveEvaluation, QueenPolicy, ReviewGrade, Study, TrainingCard,
} from "./types";

const START_FEN = new Chess().fen();
const ChessBoard3D = lazy(() => import("./components/ChessBoard3D").then(module => ({ default: module.ChessBoard3D })));

function now(): string { return new Date().toISOString(); }

function makeTransientStudy(): Study {
  const timestamp = now();
  return {
    id: "transient", cardNumber: 0, title: t("Unfiled position"), sourceType: "manual",
    sourceGameId: null, accountId: null, rootFen: START_FEN, currentFen: START_FEN,
    originalPgn: null, moveTree: [], notes: "", tags: [], createdAt: timestamp, updatedAt: timestamp,
  };
}

export default function App() {
  const { locale } = useI18n();
  const [view, setView] = useState<"archive" | "study">("archive");
  const [busyIds, setBusyIds] = useState<string[]>([]);
  const [studies, setStudies] = useState<Study[]>([]);
  const [current, setCurrent] = useState<Study>(makeTransientStudy);
  const [orientation, setOrientation] = useState<Color>("w");
  const [evalBarVisible, setEvalBarVisible] = useState(readEvalBarVisible);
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
  const [book, setBook] = useState<Record<string, OpeningRecord>>({});
  const openings = useMemo(() => new Map(studies.map(study => [study.id, resolveStudyOpening(study, book)])), [studies, book]);
  const opening = useMemo(() => resolveStudyOpening(current, book, selectedPly) ?? openings.get(current.id), [current, book, selectedPly, openings]);
  const themeId = useThemeId();
  const pendingSaveRef = useRef<{ study: Study; timer: number } | null>(null);
  const writes = useRef(Promise.resolve());
  const currentIdRef = useRef(current.id);
  const scanControllerRef = useRef<AbortController | null>(null);

  const studying = view === "study" && !reviewCards;

  useEffect(() => {
    currentIdRef.current = current.id;
    scanControllerRef.current?.abort();
    scanControllerRef.current = null;
    setScanProgress(null);
    return () => scanControllerRef.current?.abort();
  }, [current.id, studying]);

  useEffect(() => { setEvaluations({}); }, [current.id]);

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
  const [coach, coachActions] = useQueenCoach(current.currentFen, history, lastMove, studying);
  const revealed = assessmentRevealed(coach);
  const recommended = recommendedMove(coach.policy, coach.analysis);
  const plan = principalLine(coach.analysis);
  const planKey = plan.join(" ");
  const insight = useMemo(() => {
    if (!revealed || !recommended) return null;
    return explainLine(current.currentFen, lineFromUci(planKey ? planKey.split(" ") : [recommended.uci]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealed, current.currentFen, recommended?.uci, planKey, locale]);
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

  useEffect(() => {
    applyBoardVariables(resolvePalette(resolveTheme(themeId), inverted), document.documentElement);
  }, [themeId, inverted]);

  useEffect(() => {
    let live = true;
    Promise.all([listStudies(), listCards()]).then(([loadedStudies, loadedCards]) => {
      if (!live) return;
      setStudies(loadedStudies);
      setCards(loadedCards);
    });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    let live = true;
    loadOpeningBook().then(result => { if (live) setBook(result); }).catch(() => {});
    return () => { live = false; };
  }, [view]);

  // SQLite writes may still be in flight when a timer is cancelled.
  const enqueue = useCallback((write: () => Promise<void>) => {
    const result = writes.current.then(write);
    writes.current = result.catch(() => {});
    return result;
  }, []);

  const flushPendingSave = useCallback(() => {
    const pending = pendingSaveRef.current;
    if (!pending) return;
    window.clearTimeout(pending.timer);
    pendingSaveRef.current = null;
    void enqueue(() => saveStudy(pending.study)).catch(() => window.alert(t("Could not update the archive. Try again.")));
  }, [enqueue]);

  useEffect(() => flushPendingSave, [flushPendingSave]);

  function cancelPendingSave(id: string) {
    const pending = pendingSaveRef.current;
    if (pending?.study.id !== id) return;
    window.clearTimeout(pending.timer);
    pendingSaveRef.current = null;
  }

  function openStudy(study: Study) {
    flushPendingSave();
    setCurrent(study);
    setSelectedPly(cursorForStudy(study));
    setView("study");
  }

  function persist(next: Study): void {
    setCurrent(next);
    if (next.id === "transient") return;
    if (pendingSaveRef.current?.study.id !== next.id) flushPendingSave();
    cancelPendingSave(next.id);
    setStudies(items => [next, ...items.filter(item => item.id !== next.id)]);
    pendingSaveRef.current = { study: next, timer: window.setTimeout(flushPendingSave, 180) };
  }

  async function manageArchive(id: string, change: () => Promise<void>) {
    cancelPendingSave(id);
    setBusyIds(ids => [...ids, id]);
    try {
      await enqueue(change);
    } finally {
      setBusyIds(ids => ids.filter(value => value !== id));
    }
  }

  async function renameStudy(id: string, title: string) {
    const study = studies.find(item => item.id === id);
    if (!study || !title.trim()) return;
    const updated = { ...study, title: title.trim(), tags: study.tags.filter(tag => tag !== DEFAULT_TITLE_TAG), updatedAt: now() };
    await manageArchive(id, () => saveStudy(updated));
    setStudies(items => [updated, ...items.filter(item => item.id !== id)]);
    setCurrent(item => item.id === id ? updated : item);
  }

  async function removeStudy(id: string) {
    await manageArchive(id, () => deleteStudy(id));
    setStudies(items => items.filter(item => item.id !== id));
    setCards(items => items.filter(item => item.studyId !== id));
    if (currentIdRef.current === id) {
      setCurrent(makeTransientStudy());
      setSelectedPly(0);
    }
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
    await enqueue(() => saveStudy(study));
    setStudies((items) => [study, ...items]);
    openStudy(study);
    setSelectedPly(0);
    setPendingGames([]);
    setSetupGame(null);
    setImportOpen(false);
  }

  async function createStudyFromPosition(fen: string, sourceType: "fen" | "vision"): Promise<void> {
    const cardNumber = await nextCardNumber();
    const timestamp = now();
    const study: Study = {
      id: crypto.randomUUID(), cardNumber, title: t(sourceType === "vision" ? "Recognized position" : "Imported position"),
      sourceType, sourceGameId: null, accountId: null, rootFen: fen, currentFen: fen,
      originalPgn: null, moveTree: [], notes: "", tags: [DEFAULT_TITLE_TAG], createdAt: timestamp, updatedAt: timestamp,
    };
    await enqueue(() => saveStudy(study));
    setStudies((items) => [study, ...items]);
    openStudy(study);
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
    if (failure && !Object.keys(next).length) window.alert(t("Scan failed. Check the Queen connection and try again."));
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
    await enqueue(async () => {
      await saveCard(card);
      setCards(items => [card, ...items]);
    });
  }

  async function beginReview(): Promise<void> {
    await writes.current;
    setReviewCards(await dueCards());
  }

  async function applyGrade(card: TrainingCard, grade: ReviewGrade): Promise<void> {
    await enqueue(async () => {
      const updated = await gradeCard(card, grade);
      setCards(items => items.map(item => item.id === card.id ? updated : item));
    });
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

  if (reviewCards) return <ReviewView returnTo={view} cards={reviewCards} studies={studies} inverted={inverted} onGrade={applyGrade} onExit={() => setReviewCards(null)} />;

  return <div className={inverted ? "app is-inverted" : "app"}>
    <header className="app-header">
      {view === "archive" ? <div className="brand"><LogoMark size={30} /><span>POSITION</span><strong>ZERO</strong></div>
        : <div className="workspace-nav">
          <button onClick={() => { flushPendingSave(); setView("archive"); }}>{t("← Archive")}</button>
          <StudyQuickSwitcher current={current} studies={studies.filter(study => !busyIds.includes(study.id))} onSelect={openStudy} />
        </div>}
      <nav aria-label={t("Application actions")}>
        <BackgroundMusic />
        {view === "study" && <button onClick={() => setImportOpen(true)}>{t("Import")}</button>}
        <button onClick={beginReview}>{t("Review")} <span className="count">{cards.filter(card => Date.parse(card.dueAt) <= Date.now()).length}</span></button>
        <BoardStylePicker inverted={inverted} />
        <button onClick={() => setInverted(!inverted)} aria-label={t("Toggle night mode")} title={t("Toggle night mode")}>◐</button>
        <button onClick={() => setLocale(locale === "en" ? "zh" : "en")} lang={locale === "zh" ? "en" : "zh-CN"}>{locale === "zh" ? "English" : "中文"}</button>
      </nav>
    </header>

    {view === "archive" ? <ArchiveView busyIds={busyIds} studies={studies} openings={openings} cards={cards} onOpen={openStudy}
      onFree={() => openStudy(makeTransientStudy())} onImport={() => setImportOpen(true)}
      onClear={() => { coachActions.clearCache(); void clearAnalysisCache(); }} onRename={renameStudy} onRemove={removeStudy} />
    : <main className={`laboratory${boardMode === "3d" ? " has-3d-board" : ""}`}>
        <section className={`board-column${boardMode === "3d" ? " is-3d" : ""}`}>
          <div className="context-bar">
            <span className="opening-name" title={opening?.name}>{opening ? [opening.eco, opening.name].filter(Boolean).join(" / ") : t("Unclassified opening")}</span>
            {currentGame && <button onClick={scanGame} disabled={scanProgress !== null || coach.connection !== "ready"}>{scanProgress === null ? t("Scan game") : `${Math.round(scanProgress * 100)}%`}</button>}
            {current.originalPgn && <button onClick={exportPgn}>{t("Export PGN")}</button>}
            <button type="button" aria-pressed={evalBarVisible} onClick={() => {
              setEvalBarVisible(!evalBarVisible);
              saveEvalBarVisible(!evalBarVisible);
            }}>{t("Eval bar")}</button>
            <button onClick={() => setOrientation(value => value === "w" ? "b" : "w")}>{t("Flip")}</button>
            <div className="board-view-controls" role="group" aria-label={t("Board view")}>
              <button aria-pressed={boardMode === "2d"} onClick={() => setBoardMode("2d")}>2D</button>
              <button aria-pressed={boardMode === "3d"} onClick={() => setBoardMode("3d")}>3D</button>
            </div>
          </div>
          <div className="board-stage">
            {evalBarVisible && <EvalBar fen={current.currentFen} orientation={orientation} analysis={coach.analysis} policy={coach.policy} revealed={revealed} />}
            {boardMode === "3d" ? <Suspense fallback={<div className="board-3d-loading" role="status">{t("Preparing 3D board…")}</div>}>
              <ChessBoard3D fen={current.currentFen} orientation={orientation} onMove={movePiece} arrows={arrows} evidenceSquares={evidenceSquares} onFallback={() => setBoardMode("2d")} />
            </Suspense> : <ChessBoard key={current.id} lastMove={lastMove && { from: lastMove.uci.slice(0, 2), to: lastMove.uci.slice(2, 4) }} fen={current.currentFen} orientation={orientation} onMove={movePiece} arrows={arrows} evidenceSquares={evidenceSquares} />}
          </div>
          <div className="board-turn" role="status">
            <strong>{t(turnOf(current.currentFen) === "w" ? "WHITE TO MOVE" : "BLACK TO MOVE")}</strong>
            {boardMode === "2d" && <span>{t("Click a piece, then a marked square — or drag it.")}</span>}
          </div>
          <AnalysisTimeline moves={current.moveTree} cursor={selectedPly} evaluations={evaluations} onNavigate={choosePly} />
          <div className="fen-strip"><span>{t("FEN")}</span><code>{current.currentFen}</code><button type="button" onClick={() => navigator.clipboard.writeText(current.currentFen)}>{t("Copy")}</button></div>
          {suggestions.length > 0 && <div className="card-suggestions">
            <span className="eyebrow">{t("CARD CANDIDATES")}</span>
            {suggestions.map((candidate) => <button type="button" key={candidate.ply} onClick={() => {
              // Open the position right after the move so the coach reviews it.
              const moveIndex = current.moveTree.findIndex((move) => move.ply === candidate.ply);
              choosePly(moveIndex >= 0 ? moveIndex + 1 : candidate.ply);
            }}>
              <strong>{t("PLY")} {candidate.ply}</strong><span>{localizeKnown(candidate.severity)} · −{Math.round(candidate.loss * 100)}% {t("expectation")}{candidate.bestMoveSan ? ` · ${t("Better move")} ${candidate.bestMoveSan}` : ""}</span><i>{t("Review →")}</i>
            </button>)}
          </div>}
          <label className="study-notes"><span className="eyebrow">{t("YOUR NOTE")}</span><textarea value={current.notes} onChange={(event) => persist({ ...current, notes: event.target.value, updatedAt: now() })} placeholder={t("What pattern should you recognize next time?")} /></label>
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
      </main>}

    {importOpen && <ImportDialog onClose={() => setImportOpen(false)} onGames={(games) => games.length === 1 ? void prepareGame(games[0]) : setPendingGames(games)} onPosition={createStudyFromPosition} />}
    {pendingGames.length > 1 && <div className="modal-backdrop"><section className="game-picker" role="dialog" aria-modal="true"><span className="eyebrow">{t("MULTI-GAME PGN")}</span><h2>{t("Choose a game")}</h2>{pendingGames.map((game) => <button type="button" key={game.id} onClick={() => prepareGame(game)}><strong>{game.title}</strong><span>{game.headers.Date || t("Unknown date")} · {game.headers.Result || "*"}</span></button>)}</section></div>}
    {setupGame && <div className="modal-backdrop"><section className="side-picker" role="dialog" aria-modal="true">
      <span className="eyebrow">{t("PLAYER IDENTITY")}</span><h2>{t("Which moves are yours?")}</h2><p>{t("This name will be remembered for later PGN imports.")}</p>
      <button type="button" onClick={() => createStudyFromGame(setupGame, "w")}><span>{t("White")}</span><strong>{setupGame.headers.White || t("White")}</strong></button>
      <button type="button" onClick={() => createStudyFromGame(setupGame, "b")}><span>{t("Black")}</span><strong>{setupGame.headers.Black || t("Black")}</strong></button>
      <button type="button" onClick={() => createStudyFromGame(setupGame, "both")}><span>{t("Both sides")}</span><strong>{t("Analyze every move")}</strong></button>
    </section></div>}
  </div>;
}
