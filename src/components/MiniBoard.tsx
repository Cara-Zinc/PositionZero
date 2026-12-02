const names: Record<string, string> = { k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn" };

function squares(fen: string) {
  const placement = fen?.split(" ")[0] ?? "";
  const ranks = placement.split("/");
  if (ranks.length !== 8 || ranks.some(rank => !/^[prnbqk1-8]+$/i.test(rank))) return ".".repeat(64);
  const expanded = ranks.map(rank => rank.replace(/[1-8]/g, n => ".".repeat(Number(n))));
  return expanded.every(rank => rank.length === 8) ? expanded.join("") : ".".repeat(64);
}

export function MiniBoard({ fen }: { fen: string }) {
  return <span className="mini-board" aria-hidden="true">{[...squares(fen)].map((piece, index) =>
    <span key={index} className={(Math.floor(index / 8) + index) % 2 ? "dark" : ""}>
      {piece !== "." && <img alt="" draggable={false} loading="lazy"
        src={`/pieces/clker/${piece === piece.toUpperCase() ? "white" : "black"}-${names[piece.toLowerCase()]}.svg`} />}
    </span>)}</span>;
}
