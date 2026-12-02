# Queen 国际象棋教学 API 服务使用文档

基于 **FastAPI + vLLM 进程内连续批处理（`LLMEngine`） + LC0 BT5 策略/胜率头** 封装的推理服务，专为 **POSITION ZERO** 与国际象棋教学 Agent 设计。默认加载全量 BF16 权重 [`princeton-nlp/queen_pawn-8`](https://huggingface.co/princeton-nlp/queen_pawn-8)（未量化，约 3.78B 参数：SmolLM3-3B + 16 层 Flamingo Cross-Attention + LC0 BT5 编码器）。

---

## 1. 目录结构

```text
server/queen-api/
├── api/
│   ├── __init__.py       # 包标识
│   ├── app.py            # FastAPI 入口与路由 (/health, /v1/policy, /v1/analyze, /v1/evaluate-move)
│   ├── engine.py         # 进程内 vLLM 连续批处理工作线程 + LC0 BT5 前向封装
│   └── schemas.py        # Pydantic v2 请求/响应模型定义
├── run_server.sh         # 一键启动脚本（默认端口 18765）
└── README.md             # 本文档
```

---

## 2. 环境安装与模型下载（Quick Start）

服务端需要 Linux + NVIDIA GPU（支持 BF16，建议空闲显存 **≥ 16 GiB**）。

### 2.1 创建虚拟环境并安装依赖

```bash
cd server/queen-api
uv venv --python 3.11 .venv
source .venv/bin/activate

# 示例：CUDA 12 环境（Driver 550+ 可选 torch 2.9.1+cu126 + vllm 0.16.0；
# 若主机为 CUDA 13 + Driver 580+，也可按 queen_pawn-8/requirements-inference.txt 安装）
uv pip install torch==2.9.1 torchvision==0.24.1 torchaudio==2.9.1 --index-url https://download.pytorch.org/whl/cu126
uv pip install vllm==0.16.0 transformers==4.57.6 python-chess huggingface-hub fastapi uvicorn pydantic
```

> **vLLM 0.16.0 兼容性提示**：`queen_pawn-8` 官方随附的 `models/vllm/flamingo.py` 与 `flamingo_generate.py` 默认针对 `vllm==0.27.1` 编写。若使用 `vllm==0.16.0`，需确保：
> 1. `flamingo.py` 读取 `use_v2_model_runner` 时回退到 `vllm.envs.VLLM_USE_V2_MODEL_RUNNER`；
> 2. `flamingo.py::fill_slot` 在查找 `_ENC_STATES` 时兼容 vLLM 0.16.0 追加的 `-{hex}` 请求 ID 后缀；
> 3. `flamingo_generate.py` 构造 `SamplingParams` 时检查 `flat_logprobs` 字段是否存在。

### 2.2 下载模型权重

```bash
# 默认读取 server/queen-api/queen_pawn-8；也可下载到任意目录后通过 QUEEN_MODEL_DIR 指定
hf download princeton-nlp/queen_pawn-8 --local-dir ./queen_pawn-8
```

---

## 3. 资源占用与并发性能（RTX A6000 48 GiB 实测）

| 指标 | 实测值（`QUEEN_GPU_MEM_UTIL=0.28`） | 说明 |
| :--- | :---: | :--- |
| **模型与 KV Cache 显存** | **~14 – 15 GiB** | vLLM 占用 ~12.6 GiB（模型 6.83 GiB + KV cache 5.81 GiB / 84,544 tokens），LC0 BT5 编码器另占 ~1.0–1.5 GiB |
| **冷启动耗时** | **~25 – 30 秒** | 仅服务启动时执行一次 |
| **策略/胜率评估耗时** | **数百毫秒** | `POST /v1/policy` 仅运行 LC0 BT5 前向 |
| **单请求深度分析耗时** | **~45 – 57 秒** | 生成约 650–700 tokens（`enforce_eager=True`） |
| **3 候选批量评估** | **80.33 秒** | `POST /v1/evaluate-move` 并发评估 3 步棋 |
| **4 路并发分析** | **61.61 秒** | 4 个不同 FEN 同时请求，相比串行（222.84s）加速 **3.62x** |
| **最大支持并发** | **4 – 8 路流畅 / 上限 12** | `QUEEN_MAX_NUM_SEQS=16`、`QUEEN_MAX_CONCURRENCY=12` |

> **显存预留提示**：LC0 编码器独立加载在 PyTorch CUDA 上，不计入 vLLM 的 `gpu_memory_utilization` 池。启动前请先用 `nvidia-smi` 选择空闲显存 **≥ 16 GiB** 的 GPU。

---

## 4. 启动、后台托管与关闭

### 4.1 前台启动
```bash
# 使用空闲 GPU（例如 GPU 0）启动，默认仅监听本机回环 127.0.0.1:18765（推荐搭配 SSH 隧道使用）
CUDA_VISIBLE_DEVICES=0 ./run_server.sh
```

### 4.2 后台启动与查看日志
```bash
# 方式 1：nohup 后台运行
CUDA_VISIBLE_DEVICES=0 nohup ./run_server.sh > server.log 2>&1 &

# 查看启动日志，看到 Uvicorn running on http://127.0.0.1:18765 即就绪
tail -f server.log

# 方式 2：tmux 会话托管
tmux new -s queen-api "CUDA_VISIBLE_DEVICES=0 ./run_server.sh"
```

### 4.3 停止服务（释放显存）
```bash
pkill -f "python -m api.app"
```

### 4.4 环境变量配置说明

| 环境变量 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `CUDA_VISIBLE_DEVICES` | `0` | 绑定的 GPU 卡号（仅支持单卡，多卡请启多实例做端口转发） |
| `QUEEN_HOST` | `127.0.0.1` | 监听地址（默认仅监听本机回环以防局域网滥用；需直连局域网时显式设为 `0.0.0.0`） |
| `QUEEN_PORT` | `18765` | 监听端口 |
| `QUEEN_MODEL_DIR` | `./queen_pawn-8` | 模型权重目录（默认相对 `server/queen-api/queen_pawn-8`） |
| `QUEEN_GPU_MEM_UTIL` | `0.28` | vLLM 显存占比（48G 卡上 `0.28` ≈ 13.4 GiB；24G 卡可设为 `0.55`） |
| `QUEEN_MAX_NUM_SEQS` | `16` | vLLM 最大调度并发槽位数 |
| `QUEEN_MAX_MODEL_LEN` | `2304` | 最大上下文长度（64 字符 prompt + 最大 2048 生成） |
| `QUEEN_MAX_CONCURRENCY` | `12` | FastAPI 信号量限制的最大同时推理请求数 |
| `QUEEN_CORS_ORIGINS` | Tauri / 本地 Vite 来源 | 允许跨域访问的来源列表（默认放行 `tauri://localhost`、`http(s)://tauri.localhost`、`localhost:1421`、`localhost:5173`；可按需设为逗号分隔列表或 `*`） |
| `PYTHON_BIN` | `.venv/bin/python` | 可选，指定 Python 解释器路径 |

> **代理注意**：如果服务器设置了 `http_proxy` / `https_proxy`，本机调试 `127.0.0.1:18765` 时：
> - `curl` 请加上 `--noproxy '*'`（或确保 `NO_PROXY` 包含 `127.0.0.1,localhost`）；
> - Python `httpx` 请传 `trust_env=False`，避免本地请求被转发到代理端口。

### 4.5 从本机桌面客户端连接（SSH 端口转发）

若客户端（例如 macOS 上的 POSITION ZERO）与 GPU 服务器不在同一台机器，可通过 SSH 隧道把远端 `18765` 端口映射到本地：

```bash
ssh -N -L 18765:127.0.0.1:18765 <user>@<gpu-server>
```

映射成功后，客户端保持默认地址 `http://127.0.0.1:18765` 即可直接访问。

---

## 5. 接口说明

服务启动后可访问交互式 Swagger 文档：`http://<服务器IP>:18765/docs`

### 5.1 健康检查：`GET /health`

```bash
curl --noproxy '*' -sS http://127.0.0.1:18765/health
```

响应示例：
```json
{
  "status": "ok",
  "model_name": "queen_pawn-8",
  "model_dir": "/path/to/queen_pawn-8",
  "active_requests": 0,
  "max_concurrency": 12,
  "max_num_seqs": 16,
  "gpu_memory_utilization": 0.28
}
```

---

### 5.2 快速策略与胜率评估：`POST /v1/policy`

仅运行 **LC0 BT5 策略网络与 WDL 胜率头**，不触发大语言模型文本生成，适合桌面端每次走子/切换节点时毫秒级刷新候选着法、胜率条与整局错着初筛（Scan game）。

#### 请求字段（`PolicyRequest`）

| 字段 | 类型 | 默认值 | 说明 |
| :--- | :--- | :---: | :--- |
| `fen` | `string` | **必填** | 当前局面 FEN |
| `history` | `string[]` | `[]` | 按时间顺序排列的历史 FEN 列表（不含当前局面，最多取最近 7 步） |
| `top_k` | `int` (`0..64`) | `8` | 返回 LC0 BT5 策略网络排序前 K 个合法着法及概率 |

#### 调用示例
```bash
curl --noproxy '*' -sS http://127.0.0.1:18765/v1/policy \
  -H "Content-Type: application/json" \
  -d '{
    "fen": "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3",
    "top_k": 5
  }'
```

#### 响应字段（`PolicyResponse`）
* `fen` / `side_to_move`（`"white"` / `"black"`）
* `is_terminal` / `outcome`（终局结果如 `"1-0"` / `"1/2-1/2"`）
* `lc0_wdl`（胜/和/负概率及期望得分 `expected_score`）
* `lc0_top_moves`（Top-K 合法着法：`uci`、`san`、`prob`、`logit`）
* `latency_ms`（编码与策略头耗时，通常数百毫秒内）

---

### 5.3 局面深度分析：`POST /v1/analyze`

单次请求可同时获得：**Queen 结构化分析 + 最优着法 + 最多 3 个原生候选着法（`promising_moves`） + 合法关键主变化（`critical_line`） + LC0 BT5 策略 Top-K 与 WDL 胜率**；还支持通过 `candidate_moves` 或 `explain_top_k` 让 Queen 并发解释多个候选着法。

#### 请求字段（`AnalyzeRequest`）

| 字段 | 类型 | 默认值 | 说明 |
| :--- | :--- | :---: | :--- |
| `fen` | `string` | **必填** | 当前局面 FEN |
| `history` | `string[]` | `[]` | 按时间顺序排列的历史 FEN 列表（不含当前局面，最多取最近 7 步） |
| `top_k` | `int` (`0..20`) | `5` | 返回 LC0 BT5 策略网络排序前 K 个合法着法及概率（毫秒级耗时） |
| `candidate_moves` | `string[] \| null` | `null` | 可选，最多 8 个指定候选着法（UCI 或 SAN）；传入后会并发调用 Queen 逐一推演解释，结果填入 `candidate_explanations` |
| `explain_top_k` | `int` (`0..6`) | `0` | 若未传 `candidate_moves`，自动取 LC0 前 `explain_top_k` 个着法并发调用 Queen 解释 |
| `prompt` | `string \| null` | `null` | 自定义提示词（留空使用模型默认的评测提示词） |
| `temperature` | `float` (`0..2`) | `0.6` | 采样温度（`0.0` 为贪心解码） |
| `top_p` | `float` | `0.95` | Nucleus sampling |
| `top_k_sampling` | `int` | `20` | Token 采样 Top-K（`temperature=0` 时自动忽略） |
| `max_tokens` | `int` (`64..4096`) | `2048` | 最大生成 token 数（建议 `>= 1536`，避免末尾结构化标签被截断） |
| `seed` / `game_id` | `int` / `int` | `20260823` / `0` | 用于生成可复现的请求随机种子 |

#### 调用示例
```bash
curl --noproxy '*' -sS http://127.0.0.1:18765/v1/analyze \
  -H "Content-Type: application/json" \
  -d '{
    "fen": "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3",
    "top_k": 5
  }'
```

#### 核心响应字段（`AnalyzeResponse`）

| 字段 | 说明 |
| :--- | :--- |
| `side_to_move` | 当前行棋方：`"white"` 或 `"black"` |
| `best_move_uci` / `best_move_san` | Queen 推荐的最优合法着法（如 `"f8e7"` / `"Be7"`） |
| `move_source` | 着法来源：`"best_move"` / `"critical_line"` / `"promising_or_analysis"` / `"random_legal_fallback"` |
| `promising_moves` | Queen 原生提取的最多 3 个候选着法（含 `uci`、`san`、`source`、`lc0_prob`） |
| `lc0_top_moves` | LC0 BT5 给出的 Top-K 合法着法（含 `uci`、`san`、`prob`、`logit`） |
| `lc0_wdl` | LC0 BT5 局面胜/和/负概率及期望得分 `expected_score = win + 0.5 * draw` |
| `critical_line` | 主变化：`uci[]`、`san[]`、`steps[]`（每步含 `ply`/`fen`/`uci`/`san`）、`full_line_legal` |
| `evaluation` | Queen 评估：`text`（英文描述）、`root_pov`（行棋方视角分值，如 `"-0.16"` / `"+M3"`）、`winrate`（0～1） |
| `analysis` | 解码为标准棋盘坐标与棋子名称（`white bishop c4` 等）的完整分析文本 |
| `raw_text` | 模型原始 POV token 输出 |
| `candidate_explanations` | 当传入 `candidate_moves` 或 `explain_top_k > 0` 时返回，结构同 `MoveEvaluationResult` |
| `usage` | `generated_tokens`、`finish_reason`、`latency_ms` |

---

### 5.4 走法评估与批量候选解释：`POST /v1/evaluate-move`

专为以下两类教学场景设计：
1. **点评学生走法**：传入单个 `move`，推演走后局面并由 Queen 给出对手最强反击、胜率变化与错因分析。
2. **多候选并发解释**：传入最多 8 个 `moves`（UCI 或 SAN），后端自动并发调用 Queen 对每个着法生成对手反制、后续主变化与优劣对比。

#### 请求字段（`EvaluateMoveRequest`）

| 字段 | 类型 | 默认值 | 说明 |
| :--- | :--- | :---: | :--- |
| `fen` | `string` | **必填** | 走子前的根局面 FEN |
| `move` | `string \| null` | `null` | 单个待评估着法（UCI 或 SAN，与 `moves` 至少传一个） |
| `moves` | `string[] \| null` | `null` | 批量待评估着法（最多 8 个，UCI 或 SAN） |
| `history` | `string[]` | `[]` | 根局面之前的历史 FEN 列表 |
| `include_root_analysis` | `bool` | `false` | 是否同时并发分析根局面本身（开启后填入 `root_analysis`） |
| `top_k` | `int` (`0..20`) | `5` | 根局面的 LC0 Top-K 候选数量 |
| 其余采样参数 | — | 同 `/v1/analyze` | `prompt`、`temperature`、`top_p`、`top_k_sampling`、`max_tokens`、`seed`、`game_id` |

#### 调用示例（批量评估 3 个候选着法）
```bash
curl --noproxy '*' -sS http://127.0.0.1:18765/v1/evaluate-move \
  -H "Content-Type: application/json" \
  -d '{
    "fen": "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3",
    "moves": ["f8c5", "g8f6", "d7d5"],
    "top_k": 5
  }'
```

#### 核心响应字段（`EvaluateMoveResponse` / `MoveEvaluationResult`）

* 外层返回根局面的 `lc0_wdl`、`lc0_top_moves`、可选的 `root_analysis`，以及 `evaluations` 列表（若仅评估 1 步棋，同时提供快捷字段 `evaluation`）。
* 每个 `MoveEvaluationResult` 包含：
  * `move_uci` / `move_san` / `after_fen` / `is_terminal` / `outcome`
  * `lc0_expected_score_before` / `lc0_expected_score_after` / **`lc0_score_delta`**（**行棋方视角**得分变化，例如 `d7d5` 为 `-0.292`，可作为判别漏着的直观量化指标）
  * `opponent_best_move_uci` / `opponent_best_move_san` / `opponent_promising_moves` / `opponent_critical_line`（对手最强应手与反驳变化）
  * `mover_pov_evaluation`：**`root_pov` 与 `winrate` 已反转为行棋方视角**（注意其中的 `text` 字段仍为走后局面原始评估句，主语 `"the player"` 指对手；如需行棋方完整视角可结合 `lc0_score_delta` 与 `root_pov` 转述）
  * `opponent_evaluation`：走后局面下对手视角的原始评估
  * `analysis`：Queen 对走后局面与对手反击手段的完整自然语言分析

---

## 6. Python 异步调用示例（教学 Agent 对接模板）

```python
import asyncio
import httpx

API_BASE = "http://127.0.0.1:18765"

async def teach_position():
    # trust_env=False 确保本机调用不走 HTTP_PROXY
    async with httpx.AsyncClient(base_url=API_BASE, trust_env=False, timeout=180.0) as client:
        fen = "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3"

        resp = await client.post(
            "/v1/evaluate-move",
            json={
                "fen": fen,
                "moves": ["Bc5", "Nf6", "d5"],
                "include_root_analysis": True,
                "top_k": 5,
            },
        )
        resp.raise_for_status()
        data = resp.json()

        print("根局面推荐:", data["root_analysis"]["best_move_san"])
        for item in data["evaluations"]:
            print(
                f"候选 {item['move_san']}: 得分变化={item['lc0_score_delta']:+.4f}, "
                f"行棋方评估={item['mover_pov_evaluation']['root_pov']}, "
                f"对手最优反击={item['opponent_best_move_san']}"
            )

asyncio.run(teach_position())
```

---

## 7. 常见错误码与注意事项

* **HTTP `400`**：FEN 非法、棋局格式不合法或传入着法在当前局面不合法（如 `e1e8`），响应 `detail` 中会给出具体原因。
* **HTTP `422`**：请求参数超出范围（如 `moves` 超过 8 个、`top_k > 20`、`max_tokens < 64`）。
* **HTTP `503`**：服务尚在冷启动加载权重中，请轮询 `GET /health` 至 `status == "ok"` 后再发请求。
* **运行约束**（已在代码中自动锁定，请勿随意改动）：
  * `workers=1`：Flamingo 16 层跨注意力状态通过进程内全局字典传入，必须单进程运行。
  * `enable_prefix_caching=False`：所有请求文本 prompt 相同，开启前缀缓存会导致不同棋盘特征互相污染。
  * `enforce_eager=True`：每步 decode 需通过 forward pre-hook 动态路由跨注意力槽位，必须禁用 CUDA Graph。
