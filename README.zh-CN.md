# POSITION ZERO

[English](README.md) | [简体中文](README.zh-CN.md)

![Position Zero 黑白漫画海报，双扇窗旁的棋盘和 PZ—0001 编号训练卡](design/position-zero-poster.webp)

POSITION ZERO 是一款面向国际象棋教学与复盘的本地优先训练工具。它可以把 PGN 棋谱、FEN 和棋盘截图整理为编号研究局面，并接入 **Queen（`queen_pawn-8`：LC0 BT5 策略/胜率头 + SmolLM3 局面讲解模型）** HTTP 推理服务，提供引导式解题、候选对比解释、交互式关键变化和主动回忆训练卡。

## 启动现有 App

构建 App 后，在项目根目录运行：

```sh
open "src-tauri/target/release/bundle/macos/POSITION ZERO.app"
```

也可以在 Finder 中前往下面的目录，然后双击 `POSITION ZERO.app`：

```text
src-tauri/target/release/bundle/macos/
```

这是个人本地构建，没有签名和公证。macOS 第一次启动时如果阻止打开：

1. 按住 Control 点击 `POSITION ZERO.app`。
2. 在菜单中选择“打开”。
3. 在确认窗口中再次选择“打开”。

棋谱、截图、研究条目、训练卡与 Queen 解释缓存均保存在本机 SQLite。棋步分析与教学讲解通过右侧 **Queen Coach** 面板连接本地或局域网/SSH 转发的 Queen HTTP 服务（默认 `http://127.0.0.1:18765`）。

## 连接 Queen 教学服务

在 GPU 主机启动 Queen API（详见 [server/queen-api/README.md](server/queen-api/README.md)），若与桌面端不在同一台机器，可通过 SSH 建立本地端口转发：

```sh
ssh -N -L 18765:127.0.0.1:18765 <user>@<gpu-server>
```

启动后右侧 `QUEEN COACH` 会在就绪后显示 `READY`。如果服务部署在其他主机/端口，可在面板底部的 `QUEEN SERVER` 折叠栏中修改 `API base URL` 并点击 `CONNECT`。

## 当前功能

- 通过文件、拖放、剪贴板导入 PGN，支持多局棋谱选择、注释、NAG 和变化分支。
- 导入完整 FEN，并进行局面合法性检查。
- 使用本地 fenshot ONNX/WASM 模型识别数字截图和印刷棋盘图；提交前可以逐格修正棋子，并补全行棋方、王车易位权、吃过路兵和回合信息。
- **双模式教学教练（`Solve first` / `Explore`）**：
  - **`Solve first`（先思考再提示）**：默认隐藏答案与箭头，提供三段式提示阶梯——`1 · Which piece?`（高亮目标棋子所在格）、`2 · Candidates`（不剧透概率排序的候选着法）、`Show answer`（展开完整评估与讲解）。
  - **走法即时判别与不剧透重试**：学生走子后，利用 `/v1/policy`（LC0 BT5 胜率头）毫秒级判别 `Best move` / `Good move` / `Inaccuracy` / `Mistake` / `Blunder`；解题模式下发现失误时提供 **`↺ Undo & retry`** 与 **`Ask Queen why`**，仅在点击询问或进入复盘对比时展开最优应手。
  - **`Explore`（探索对比）**：融合 Queen 推荐着法（`best_move` + `promising_moves`）与 LC0 策略 Top-K，支持单个或批量（`Explain top 3`）调用 `/v1/evaluate-move` 对比各候选着法被对手反击后的后续变化与自然语言解释。
  - **交互式关键变化（Critical Line）**：支持编号着法筹码展示，点击主变化或反驳着法中的任意一步即可在棋盘上推演至该节点。
  - **按需深度讲解与本地缓存**：`/v1/analyze` 与 `/v1/evaluate-move` 的自然语言推理按需触发（也可勾选 `Ask automatically`），结果写入 SQLite `analysis_cache`（带 256 MiB 软上限与 `CLEAR CACHE` 清理入口），避免重复消耗 GPU 时间。
- **整局快速错着筛查（Scan game）**：利用 `/v1/policy` 从首次偏离理论的位置开始并发扫描整局胜率变化，标出漏着后可一键跳至对应节点让 Queen 解释。
- 使用本地 Lichess CC0 开局数据标注 ECO 和开局名称。
- 生成 `PZ—####` 编号研究卡，保存个人笔记、导出 PGN，并按行棋方自动翻转棋盘、按 Again、Hard、Good 进行间隔复习。
- 棋盘皮肤可换装：`mono` 黑白斜线、`auction` 羊皮纸/牛血红/黄铜、`court` 瓷白/青瓷、`noir` 炭灰/骨白/黄铜；每套都有白天与夜间配色，选择会保留。设计说明见 `design/board-skins.md`。
- `Auction oxblood`（猩红）搭配新版红黑艺术棋子：持剑死神黑王、丰饶角黑后、舟形车、麦穗与锁链兵。12 枚透明 PNG 随应用本地打包，不联网加载；其他主题保留原标准棋子。
- 棋盘上方可切换 `2D 棋盘` / `3D 黑白`：经典 CC0 六种模型、黑白材质与阴影、本地 GLB 加载；点击走子、拖动旋转、滚轮缩放、重置视角。与当前 FEN、分析轨道、翻转和教学线索共用状态。

## 开发模式启动

环境要求：

- macOS / Linux / 支持 Tauri 2 的桌面环境（`.app` 打包在 Apple Silicon Mac 上执行）
- Rust 工具链
- 当前维护版本的 Node.js 与 npm
- 运行中的 Queen API 服务（仅联调在线推理时需要）

第一次安装与启动：

```sh
npm install
npm test
npm run build
npm run tauri dev
```

重新构建桌面应用（在 macOS 上执行）：

```sh
npm run tauri build
```

运行单元测试：

```sh
npm test
cargo test --manifest-path src-tauri/Cargo.toml
```

## 本地数据

SQLite 数据库文件名为 `position-zero.db`，位于 Tauri 的应用数据目录。Queen 解释缓存默认采用 256 MiB 软上限，也可以在应用左侧位置索引底部点击 `CLEAR CACHE` 清空。

## 运行时资源

- `public/models/chess-tiles-v2.onnx`：本地截图识别模型。
- `public/models/chess-classic/Chess.glb`：pjhanzlik 发布的 CC0 经典 3D 棋子，来源与校验信息见 `third_party/chess-classic/README.md`。
- `public/ort/*.wasm`：ONNX Runtime Web 的本地 WASM 文件。
- `public/data/openings.json`：由仓库内 CC0 TSV 数据生成的开局库。
- 背景音乐为可选功能。若需要，可在本地构建前将自备的 MP3 放到 `public/audio/bach-cello-suite-no-1-prelude-dark.mp3` 和 `public/audio/focus-40hz.mp3`。

向其他设备分发应用前，请先阅读 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 常见问题

### 右侧面板显示 `OFFLINE`

请确认 GPU 主机已启动 Queen API（默认仅监听 `127.0.0.1:18765`），或本机已通过 `ssh -N -L 18765:127.0.0.1:18765 <user>@<gpu-server>` 映射端口，然后点击提示中的 `RETRY`。如需直连远端主机，可在服务端显式设置 `QUEEN_HOST=0.0.0.0` 并在 `QUEEN SERVER` 折叠栏填入地址；注意 macOS 打包版 `.app` 受 App Transport Security（ATS）约束，非 `127.0.0.1`/`localhost` 地址建议使用 HTTPS 或保持 SSH 隧道转发。

### 提示 `Queen is loading on the GPU`

Queen 服务正在加载约 8.4 GiB 权重至显存（通常约 25–30 秒），前端会每 10 秒自动重试健康检查，等待状态变为 `READY` 即可。

### Image Import 报错 `no available backend found`

请使用最新构建的 `.app`，或在开发模式中使用 `npm run tauri dev`。不要直接用浏览器打开 `dist/index.html`；截图识别依赖 Tauri/Vite 提供的本地 ONNX Runtime WASM 模块。

### 是否可以直接连接 chess.com？

v1 不连接 chess.com 账户，也不会将任何本地棋谱上传至第三方平台。请从 chess.com 导出 PGN，再通过文件、拖放或剪贴板导入。
