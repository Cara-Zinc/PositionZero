// Match whole phrases before individual words. The keys are regular expressions
// so inflected terms share the same chess meaning.
const phrases: Record<string, string> = {
  "(?:the position is |an? |the )?(?:equal|balanced)(?: position)?": "局势均衡",
  "(?:has|have) (?:a |an )?slight advantage": "稍占优势",
  "(?:has|have) (?:a |an )?clear advantage": "明显占优",
  "(?:has|have) (?:a |an )?decisive advantage": "占有决定性优势",
  "(?:has|have) (?:a |an )?winning (?:advantage|position)": "已成胜势",
  "is (?:slightly better|slightly ahead)": "稍占优势", "is winning": "已成胜势",
  "is clearly better": "明显占优", "is losing": "已处败势", "is lost": "已成败势",
  "has a (?:large|significant) advantage": "明显占优", "stands better": "占优",
  "is (?:in check|checked)": "正被将军", "is under attack": "正受到攻击",
  "is pinned": "受到牵制", "is trapped": "被困", "is overloaded": "负担过重",
  "is well defended": "有充分保护", "is undefended": "缺乏保护",
  "white to move": "白方走棋", "black to move": "黑方走棋",
  "side to move": "行棋方", "is better than": "优于", "is better": "占优", "is worse": "处于劣势",
  "is slightly worse": "略处下风", "has the advantage": "占优",
  "has (?:the |an? )?advantage": "占优", "has compensation": "有补偿",
  "has (?:a )?forced mate": "可强制将杀", "has a material advantage": "子力占优",
  "can be met (?:by|with)": "可应以", "followed by": "接着走", "in response to": "为了应对",
  "in order to": "以便", "is forced to": "被迫", "is able to": "能够",
  "gives up": "放弃", "takes advantage of": "利用", "gains? control of": "控制",
  "wins? (?:a |the )?tempo": "抢得一先", "gains? (?:a |the )?tempo": "抢得一先",
  "wins? the exchange": "赢得质量", "wins? (?:a |the )?pawn": "赢得一兵",
  "(?:the )?best move is": "最佳着法是", "better than": "优于",
  "lack of": "缺乏", "due to|thanks to": "得益于", "in this position": "在此局面下",
  "in the (?:center|centre)": "在中心", "on the kingside": "在王翼", "on the queenside": "在后翼",
  "for white": "对白方而言", "for black": "对黑方而言",
  "on the other hand": "另一方面", "as a result": "因此", "however": "不过", "therefore": "因此",
  "the idea is to": "意图是", "the threat is": "威胁是", "best move": "最佳着法", "critical line": "关键变化", "candidate moves?": "候选着法",
  "position evaluation|evaluation": "局面评估", "main line": "主变化", analysis: "分析",
  "the player['’]s position": "行棋方的局势", "the player(?: to move)?": "行棋方", "the opponent": "对手",
  "white(?:['’]s)?": "白方", "black(?:['’]s)?": "黑方",
  "castle(?:s)? kingside": "短易位", "castle(?:s)? queenside": "长易位",
  kingside: "王翼", queenside: "后翼", "castling|castles?": "易位",
  "king safety": "王的安全", "bishop pair": "双象", "back rank": "底线",
  "(?:semi|half)[- ]open files?": "半开放线", "open files?": "开放线",
  "long diagonal": "大斜线", "weak squares?": "弱格", "light squares?": "白格", "dark squares?": "黑格",
  "passed pawns?": "通路兵", "isolated pawns?": "孤兵", "doubled pawns?": "叠兵",
  "backward pawns?": "落后兵", "pawn structure": "兵形", "pawn chains?": "兵链",
  "outposts?": "前哨格", "cent(?:er|re)": "中心", "central squares?": "中心格",
  "kings?": "王", "queens?": "后", "rooks?": "车", "bishops?": "象",
  "knights?": "马", "pawns?": "兵", "pieces?": "棋子",
  "discovered attacks?": "闪击", "discovered checks?": "闪将", "double checks?": "双将",
  "forks?": "捉双", "pins?": "牵制", "skewers?": "串击", deflection: "引离",
  decoy: "引入", zwischenzug: "中间着", overloaded: "负担过重的", "trapped pieces?": "被困的棋子",
  "is (?:hanging|en prise)": "无保护，可被吃掉", "hanging|en prise": "无保护的",
  "sacrifices the exchange": "弃质量", "the exchange": "质量", "sacrifices?": "牺牲",
  "exchanges?": "交换", "with tempo": "抢得一先", "tempi|tempo": "先手",
  initiative: "主动权", counterplay: "反击机会", zugzwang: "等着困境",
  "perpetual check": "长将", stalemate: "逼和", checkmate: "将死", "checks?": "将军",
  fianchetto: "侧翼出象", development: "出子", coordination: "子力协调",
  "minor pieces?": "轻子", "major pieces?": "重子", "material balance": "子力平衡",
  "control of the center": "对中心的控制", "space advantage": "空间优势", "refutations?": "反驳手段", "blunders?": "严重失误",
  "mistakes?": "失误", "inaccurac(?:y|ies)": "不精确着法", opening: "开局",
  middlegame: "中局", endgame: "残局", "this move": "这步棋",
  "threatens? to": "威胁要", "threatens?": "威胁", "prepares?(?: to)?": "准备",
  "controls? both squares": "控制这两个格子", "controls? squares": "控制格子", "protects? the king": "保护国王",
  "develops? (?:a|the) pieces?": "出子", "loses? to": "不敌", "maintains? the balance": "维持均势",
  "is strong": "很强", "advances?": "挺进", "a file": "一条纵线", "files?": "纵线",
  "prevents?": "阻止", "defends?|protects?": "保护", "attacks?": "攻击", "controls?": "控制",
  "targets?": "瞄准", "creates?": "制造", "allows?": "允许", "forces?": "迫使",
  "leads? to": "导致", "instead of": "而非", "develops? peacefully": "稳健出子",
  "pressure": "压力", "position": "局面", "material": "子力", "score": "分值",
  "squares?": "格子", "advantage": "优势", "better": "更好", "forcing line": "强制变化",
  "simplif(?:y|ies)": "简化局面", "opens?(?: up)?": "打开", "supports?": "支援",
  "weakens?": "削弱", "improves?": "改善", "maintains?": "保持", "avoids?": "避免",
  "loses?": "失去", "recaptures?": "回吃", "push(?:es)?": "推进", "develops?": "出动", "takes on|captures on": "吃在", "captures?|takes?": "吃掉",
  "with gain of time against": "并抢先攻击",
  "counterattacks?": "反击",
  "wins? material": "赢得子力",
  "puts? pressure on": "向对方施压，目标是", "gains?": "取得", "wins?": "赢得",
  "plays?": "走", "should": "应", "can": "可以", "must": "必须", "will": "将",
  "responds? with": "应以", "moves? to": "走到", after: "随后", if: "如果", then: "则",
  "the move": "着法", "the game": "对局", "a move": "一步棋",
  "his|her|its|their": "其", "it": "这", "also": "也", "both": "同时",
  "is to": "旨在", "is": "是", "has|have": "拥有", "with": "凭借", "against": "针对",
  "on": "在", "and": "并", "but": "但", "because": "因为", "while": "同时",
  "the|an?": "",
};
const patterns = Object.keys(phrases).map(pattern => `(${pattern})`);
const terms = new RegExp(`\\b(?:${patterns.join("|")})\\b`, "gi");
const meanings = Object.values(phrases);
const piece = "(?:king|queen|rook|bishop|knight|pawn)s?";
const subject = `(?:(?:the|a|an) )?(?:(?:white|black)(?:['’]s)? )?(?:(?:isolated|passed|backward|doubled) )?${piece}`;

// Keep a PGN move number and its SAN together when reordering a clause.
const moveNumber = /\d+\.(?:\.\.)?(?![\d.])/.source;
const move = /(?:O-O(?:-O)?|0-0(?:-0)?|[a-h][1-8][a-h][1-8][qrbn]?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|(?:[a-h]x)?[a-h][1-8](?:=[QRBN])?)[+#?!]*/.source;
const scoreOrResult = /1\/2-1\/2|1-0|0-1|[+-](?:M\d+|\d+(?:\.\d+)?)/.source;
const notation = new RegExp(`(?<!\\w)(?:(?:${scoreOrResult}|(?:${moveNumber}[ \\t]*)?${move})(?!\\w)|${moveNumber})`, "g");

export function translateChess(text: string): string {
  // Choose a delimiter absent from the input, even if pasted text contains PUA.
  let marker = "\uE000";
  while (text.includes(marker)) marker += "\uE000";
  const saved: string[] = [];
  const protect = (value: string) => marker + (saved.push(value) - 1) + "\uE001";
  const token = marker + "\\d+\uE001";
  const restore = (match: string) => saved[Number(match.slice(marker.length, -1))];
  let result = text
    .replace(/\b([a-h][1-8][-–][a-h][1-8])( diagonal)?\b/gi, (_, range, diagonal) => protect(diagonal ? range + " 斜线" : range))
    .replace(/\b(?:([a-h])-file|([b-h]) file|the (a) file)\b/gi, (_, hyphenated, named, a) => protect((hyphenated ?? named ?? a).toLowerCase() + " 线"))
    .replace(/\b([1-8])(?:st|nd|rd|th) rank\b/gi, (_, rank) => protect("第 " + rank + " 横线"))
    .replace(/\b(?:checkmate|mate) in (\d+)\b/gi, (_, moves) => protect(moves + " 步将杀"))
    .replace(notation, protect)
    .replace(new RegExp(`\\b(${subject}) (?:on (?:the )?)?(${token})`, "gi"), (match, man, location) =>
      /^(?:[a-h][1-8](?:[-–][a-h][1-8])?|.*线)$/.test(restore(location)) ? `${location} 上的 ${man}` : match)
    .replace(new RegExp(`\\bopens? a file for (${subject})\\b`, "gi"), "为 $1 打开一条纵线")
    .replace(/\b(develops? (?:a|the) pieces?) (on the (?:king|queen)side)\b/gi, "$2 $1")
    .replace(new RegExp(`\\b(${piece}) and ((?:the )?${piece})\\b`, "gi"), "$1 和 $2")
    .replace(new RegExp(`\\bafter ((?:(?:white|black) plays )?${token})`, "gi"), "$1 后")
    .replace(new RegExp(`\\b(?:takes|captures) on (${token})`, "gi"), "在 $1 吃子")
    .replace(/\bafter (castling|development)\b/gi, "$1 后")
    .replace(/\b(white|black)['’]s\b/gi, "$1 的")
    .replace(terms, (...args) => {
      const index = args.findIndex((value, i) => i > 0 && value !== undefined);
      return meanings[index - 1];
    });
  result = result.replace(/(白|黑)方(?:\s+的)?\s+(王|后|车|象|马|兵)(?!翼)/g, "$1$2")
    .replace(/[^\S\n]+/g, " ").replace(/ *([,;:]) */g, (_, mark: string) => ({ ",": "，", ";": "；", ":": "：" })[mark]!)
    .replace(/\.(?=\s|$)\s*/g, "。").replace(/\?\s*/g, "？").replace(/!\s*/g, "！");
  return result.trim().replace(new RegExp(token, "g"), restore)
    .replace(/(?<=[\u3400-\u9fff]) +(?=[\u3400-\u9fff])/g, "")
    .replace(/ +(?=[。，；：？！])/g, "");
}
