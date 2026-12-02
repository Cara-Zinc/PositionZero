import { expect, it } from "vitest";
import { translateChess } from "./chessTranslate";

it("round-trips an annotated score sheet, including adjacent move numbers", () => {
  const notation = "14. Nf6 14...Qxd5+ O-O!? O-O-O# e8=Q# Bxf7+ Raxd1 R1e2 Qh4xe1# exd5 cxd8=N+ e2e4 e7e8q e4 f7 h8 +0.35 -M3 +M0 1-0 0-1 1/2-1/2";
  expect(translateChess(notation)).toBe(notation);
});

it.each([
  ["White has a slight advantage.", "白方稍占优势。"],
  ["Black has a clear advantage.", "黑方明显占优。"],
  ["Black has a decisive advantage.", "黑方占有决定性优势。"],
  ["The player has a winning advantage.", "行棋方已成胜势。"],
  ["The position is balanced. Equal position.", "局势均衡。局势均衡。"],
  ["Checkmate in 10.", "10 步将杀。"],
  ["The rook on the d-file attacks the isolated pawn on d5.", "d 线上的车攻击 d5 上的孤兵。"],
  ["Score +0.35", "分值 +0.35"],
  ["White's knight on f6 is pinned.", "f6 上的白马受到牵制。"],
  ["7th rank, a1-h8 diagonal, long diagonal", "第 7 横线，a1-h8 斜线，大斜线"],
  ["The white bishop c4 defends the knight on f7.", "c4 上的白象保护 f7 上的马。"],
  ["If Black plays Nf6 instead of Bxf7+, White controls the center.", "如果黑方走 Nf6 而非 Bxf7+，白方控制中心。"],
  ["After 14. Nf6, White is better.", "14. Nf6 后，白方占优。"],
  ["After 14...Nf6, Black has counterplay.", "14...Nf6 后，黑方拥有反击机会。"],
  ["After Black plays 14... O-O-O+, White is losing.", "黑方走 14... O-O-O+ 后，白方已处败势。"],
  ["The bishop on a1-h8 is strong.", "a1-h8 上的象很强。"],
  ["The pawn on a2–a4 advances.", "a2–a4 上的兵挺进。"],
  ["The rook controls a file.", "车控制一条纵线。"],
  ["White opens a file for the rook.", "白方为车打开一条纵线。"],
  ["the a file, a-file, d file, h-file", "a 线，a 线，d 线，h 线"],
  ["Nf6 loses to Qxd5+.", "Nf6 不敌 Qxd5+。"],
  ["Be7 maintains the balance.", "Be7 维持均势。"],
  ["White develops a piece on the kingside.", "白方在王翼出子。"],
  ["White controls both squares.", "白方控制这两个格子。"],
  ["The rook protects the king.", "车保护国王。"],
  ["Nf6 is better than Bc5.", "Nf6 优于 Bc5。"],
  ["After O-O, White threatens to fork the king and rook.", "O-O 后，白方威胁要捉双王和车。"],
  ["Be7 develops peacefully and prepares to castle kingside.", "Be7 稳健出子并准备短易位。"],
  ["White takes on d5 with gain of time against the knight.", "白方在 d5 吃子并抢先攻击马。"],
  ["pin, skewer, deflection, decoy, zwischenzug, discovered check, double check", "牵制，串击，引离，引入，中间着，闪将，双将"],
  ["bishop pair, backward pawn, open file, pawn structure, king safety", "双象，落后兵，开放线，兵形，王的安全"],
  ["space advantage, counterplay, perpetual check, stalemate, zugzwang", "空间优势，反击机会，长将，逼和，等着困境"],
  ["booking spinning ultimate profile attacking pinnedness exchangeable", "booking spinning ultimate profile attacking pinnedness exchangeable"],
  ["\uE0000\uE001 Nf6 \uE001", "\uE0000\uE001 Nf6 \uE001"],
])("translates %s", (source, expected) => expect(translateChess(source)).toBe(expected));
