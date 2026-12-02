import type { Study } from "../types";

export interface OpeningRecord { eco: string; name: string }

let bookPromise: Promise<Record<string, OpeningRecord>> | null = null;

export function epdKey(fen: string): string {
  return fen.split(" ").slice(0, 4).join(" ");
}

export async function loadOpeningBook(): Promise<Record<string, OpeningRecord>> {
  bookPromise ??= fetch("/data/openings.json").then((response) => {
    if (!response.ok) throw new Error("Offline opening index is unavailable.");
    return response.json() as Promise<Record<string, OpeningRecord>>;
  }).catch(error => {
    bookPromise = null;
    throw error;
  });
  return bookPromise;
}

export async function findOpening(fen: string): Promise<OpeningRecord | null> {
  const book = await loadOpeningBook();
  return book[epdKey(fen)] ?? null;
}

export function resolveStudyOpening(study: Study, book: Record<string, OpeningRecord>, maxPly?: number): OpeningRecord | null {
  const positions = [study.rootFen, ...study.moveTree.slice(0, maxPly).map(move => move.fenAfter)];
  if (maxPly === undefined && !positions.includes(study.currentFen)) positions.push(study.currentFen);
  for (const fen of positions.reverse()) {
    if (!fen) continue;
    const record = book[epdKey(fen)];
    if (record) return record;
  }
  const pgn = study.originalPgn ?? "";
  const eco = pgn.match(/\[ECO\s+"([^"]+)"\]/i)?.[1] ?? "";
  const name = pgn.match(/\[Opening\s+"([^"]+)"\]/i)?.[1];
  const variation = pgn.match(/\[Variation\s+"([^"]+)"\]/i)?.[1];
  return eco || name ? { eco, name: [name, variation].filter(Boolean).join(", ") } : null;
}
