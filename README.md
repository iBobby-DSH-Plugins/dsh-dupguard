# dupguard · DSH 大模型重复输出守卫

[English](README.en.md)

本 fork 默认检测工具调用参数和连续不可见字符，按重复片段长度决定阈值。命中后直接截停，常驻插件会向当前会话注入纠正提示。设置页可调整检测策略和查看最近记录。

## 兼容性

已验证：DSH 0.3.0-rc.1（源码与自动化检查）。尚未完成 Desktop 实测。

## 安装

请使用 DSH 0.3.0-rc.1 和 Node.js `^24.22.3 || >=26.13.1`。以下命令将本 fork 安装到 Web profile。

```sh
dsh plugin --profile web add github:iBobby-DSH-Plugins/dsh-dupguard
```

Desktop 可在插件管理器中添加 Git 仓库 `https://github.com/iBobby-DSH-Plugins/dsh-dupguard.git`。本 fork 与上游使用同一包名和设置命名空间，只安装一份。重启宿主后，在设置页查看「重复输出守卫」和最近记录。

## 本仓库：按本机事故裁剪的 fork

本仓库 fork 自 [zqh260619/dsh-dupguard](https://github.com/zqh260619/dsh-dupguard)（MIT，保留上游署名与许可）。本 fork 由 [iBobby-DSH-Plugins](https://github.com/iBobby-DSH-Plugins/dsh-dupguard) 维护。

### 为什么 fork

本机的模型输出事故几乎全是同一种：GPT 系模型在**工具调用参数**里退化成空白洪水或词语复读，流一直不停。本机 637 份会话、约 11 万个 assistant 块的全量回放里共 28 起真实退化，27 起出自 GPT（空白洪水 9 起、词语 / 标点 / 零宽字符复读 18 起）。上游默认值对这些全部不可见，而且其中 1 起空白洪水没有任何周期，按重复单元检测的思路永远抓不到。

### 与上游的差异

| 项目 | 上游默认 | 本 fork 默认 | 依据 |
| --- | --- | --- | --- |
| 检测工具调用参数 `monitorToolArguments` | 关 | **开** | 事故全部发生在工具参数里 |
| 忽略空白 `stripWhitespace` | 开（空白洪水被洗成空串） | **关** | 空白洪水必须可见 |
| 字符白名单 `ignoredChars` | 连字符、竖线 | **连字符、竖线、等号** | 标题下划线是正常内容里最长的单字符重复（85） |
| 次数策略 `thresholdMode` / `thresholdByLength` | 简单模式，10 次 | **分段表** `1:100, 2:51, 3:34, 4:26, 5:21, 6:18, 7:15, 8:14, 12:12, 32:10, 64:8, 128:6, 256:5` | 1–8 字符的单元统一要约 100 字符的重复量，之后 12 / 10 / 8 / 6 / 5 次；相对正常内容里各类重复的上限留 1.35 倍以上余量 |
| 最大重复单元 `maxUnitLength` | 80 | **256**（分段表末行决定） | 覆盖长片段复读 |
| 阈值决策卡片 `stopDecision` | 开 | **关**（命中即停） | 见下方空白洪水分析 |
| 截停弹窗通知 `notifyOnStop` | 开 | **关**（并移除 `shell.overlay` 浮层） | 不再弹通知卡片，避免打断工作流 |
| 截停自动注入 `autoContinueOnStop` | 无此功能（默认关） | **开** | 截停后自动经 `agent.steer` 向当前会话下一步注入纠正提示（双模板 + 上下文压缩感知） |
| 连续不可见字符游程 `whitespaceRun` | 无此功能 | **200**（0 = 关闭） | 新增的游程守卫；正常内容里连续空白的最长记录是 121 |

全部差异集中在 `lib/engine.js` 顶部的 `FORK_DEFAULTS`；上游默认值仍完整保留在 `DEFAULT_CONFIG` 字面量里。设置环境变量 `DSH_DUPGUARD_UPSTREAM_DEFAULTS=1` 可整体回到上游默认值（游程守卫随之关闭）。

### 新增：连续不可见字符游程守卫

任一块（正文 / 思考 / 工具参数）尾部连续的空格、制表、换行、回车、不换行空格或零宽与格式字符达到 `whitespaceRun`（默认 200）即截停。它专门兜住**没有周期**的空白洪水——空格、制表、换行随机混合时，任何长度的重复单元都凑不够次数。本机有 1 起这样的洪水（62,087 字符、9 分钟），此前任何配置都抓不到。

### 修复：决策卡片模式对空白洪水停不下来

上游的自动截停要求「同一单元在窗口内占比极高」。空白洪水里具体字符会不断变化，于是每个决策阶段都被判成「已恢复」：按上游源码回放，本机一次洪水里开合了 193 个决策阶段，直到流结束都没停。本 fork 在单元全为不可见字符时改看窗口内的不可见字符占比（≥ 90% 才算仍在继续 / 达到强制截停条件）。即便如此，默认仍关闭决策卡片、命中即停——这是最可靠的做法。

### 本机历史事故在新默认值下的截停点

| 事故 | 规模 / 原持续 | 退化开始 | 截停 |
| --- | --- | --- | --- |
| 2026-12-10 DNG 预览（卡了 41 分钟） | 149,002 字符 / 2,472 s | 3.9 s | 5.6 s（退化后 88 字符） |
| 2026-11-26 高通工程线 | 323,732 / 872 s | 21.4 s | 24.6 s（+190 字符） |
| 2026-11-01 skills | 2,661,635 / 895 s | 6.1 s | 6.2 s（+122 字符） |
| 2026-11-15 优化验收 | 3,077,989 / 654 s | 1.3 s | 1.3 s（+118 字符） |
| 2026-12-03 降噪组件 | 52,623 / 1,018 s | 12.0 s | 13.7 s（+99 字符） |
| 2026-12-03 降噪组件·不规则空白 | 62,087 / 549 s | 1.2 s | 2.7 s（+175 字符，游程守卫） |

截停点之前的这段时间基本都花在退化开始前的正常输出上。全量回放（真实引擎，158,542 个块，含 fork 会话里的重复副本）：28 起真实退化截停 26 起；漏掉的 2 起是只有 12–13 次重复、自行恢复的短打滑；其余全部正常块误报 0。

### 新增：无弹窗自动注入恢复流程

命中重复后直接截停（不再弹出浏览器浮层或决策卡片），并由宿主自动向当前会话下一步注入一条纠正消息（优先 `agent.steer`，旧版宿主回退 `agent.followup`；跳过 `compaction` 等带 `purpose` 的辅助调用与已取消轮次，连续截停 3 次触发熔断防死循环）：

- **模板 1（每次截停都注入）**：明确要求停止重复（可见转义控制与零宽字符），并提示在 `run_code` 中用 JS 构造（如 `'\t'.repeat(n)`）；**仅在重复空格时**附带 `.padStart(width)` 与 `.padEnd(width)`。
- **模板 2（同一上下文首次截停附带）**：附带 3 组完整 `run_code` 示例（定长重复与对齐、多行统一缩进、从 `tools.read` 复用原行与缩进）。同一会话在上下文压缩前再次触发重复不再重复注入模板 2；监听 `session/event` 观察到上下文压缩完成（`compaction/end` 或替换型 `surfaceOp`）后重置，下次触发重复重新附带模板 2（宿主重启时回查请求消息列表判断是否仍存在未压缩的模板 2）。

**界面裁剪**：本 fork 移除了会话标题栏（顶部）的「本会话守卫」开关与「会话状态」按钮，也移除了 `shell.overlay` 截停通知浮层与弹窗相关开关；设置页（含最近日志查看）是唯一前端入口。

**同步上游**：上游远端已配置为 `upstream`，`git fetch upstream && git merge upstream/<branch>` 后执行 `npm run build:host` 重新生成 `plugin/host.js`，再跑 `npm test`。

## 配置

常驻插件以 `lib/engine.js` 的 `FORK_DEFAULTS` 为准。通过设置页调整检测参数。下表中的旧通知选项仅描述引擎配置，本 fork 不注册通知浮层或决策卡片。动态入口不含设置页或自动恢复流程。

| 配置项 / Option | 默认 / Default | 说明 / Description |
| --- | --- | --- |
| `threshold` | `10` | 触发阈值，`>=` 语义（简单模式下第 10 次重复出现时截停）。范围 2–1000。**仅简单模式在设置页显示**；`table`/`module` 下只作兜底与回退值 |
| `thresholdMode` | `'table'` | `simple` 固定阈值 / `table` 分段表 / `module` **高级模式（实验性，选中时弹出安全确认）**（设置页下拉）。`simple` 不建表、走原有快路径 |
| `thresholdByLength` | `FORK_DEFAULTS` | `table` 模式的分段表：设置页为**三列表格**（起始只读 / 终止 / 次数，1–16 行；起始首行 1、其后 = 上一行终止 + 1），存储仍为 `"<终止>:<次数>[, …]"`，例 `1:40, 2:30, 8:12`。**末行终止 = 最大检测长度**；旧写法 `*:<次数>` 仍兼容（迁移为末行） |
| `advancedThresholdFile` | `''` | **实验性**：`module` 模式的 JavaScript 文件路径，导出 `repeatCount(length) -> count`（同步）。该文件在宿主进程内执行，选中高级模式时会弹出安全确认；详见「高级用法」 |
| `minUnitLength` | `1` | 最小重复单元长度，范围 1–4096。**表格模式下为派生值**：等于表格起始（固定 1），由插件写回文档、不可手填 |
| `maxUnitLength` | `256` | 最大重复单元长度，范围 1–8192。**表格模式下为派生值**：等于末行「终止」，由插件写回文档、不可手填 |
| `detectionWindow` | 自动 | **派生值（只读）**：由插件计算并写回文档，手填值被忽略；公式见「检测窗口（自动推导）」 |
| `skipCodeBlocks` | `true` | 代码区域分档总开关。**⚠ 设置页已隐藏：`false` ≡ `codeBlockMultiplier: 1`**，请改用倍数表达；老配置里的该键仍按原语义生效，**改动倍数时会自动清除它** |
| `codeBlockMultiplier` | `4` | **代码区域（围栏 / 行内 / 缩进）内统一**的阈值倍数，设置页标签为「代码内阈值倍数」。三档：**≥2** 按「阈值 × 倍数」判定（越大越不易误杀，也越晚兜住失控）；**1** 与区域外同样严格；**0** 完全不检测区域内（且区域两侧不拼接）。范围 0–100 |
| `stripWhitespace` | `false` | 检测前移除空白 / 换行，识别 `x x x`、`x\nx\nx` 这类带分隔符的复读 |
| `ignoredChars` | `['-', '\|', '=']` | 逐字符白名单（Markdown 表格分隔行不计入）。条目必须**是单个字符**（按 Unicode 码点）；多字符 / 空条目运行时丢弃并告警。**设置页与下一个字段共用一个输入框** |
| `ignoredSubstrings` | `[]` | **片段白名单（多字符）**：整段字面量匹配（区分大小写、不支持正则），命中时**先整段剔除**，再走去空白与逐字符规则，长片段优先。每项 ≤ 64 码点、最多 64 项。**代价**：跨增量匹配需每块保留（最长片段 − 1）个字符不参与检测。**设置页与上一个字段共用一个输入框**：填 1 个码点且非空白 ⇒ 自动进 `ignoredChars`，其余（多字符片段、单字符空白）⇒ 自动进 `ignoredSubstrings`；多个条目用空格 / 逗号分隔（`- \|` 加两条，`-\|` 是一个片段） |
| `monitorReasoning` | `true` | 同时检测思考（reasoning）文本；只检测可见输出时置 `false` |
| `monitorReasoningFillers` | `false` | 思维链填充词提醒总开关；默认关闭，开启后只提醒、不截停 |
| `reasoningFillerPatterns` | `hmm, wait, hold on, actually, alternatively, let me` | 仅检测此列表中的字面量；逗号/换行/分号分隔，最多 16 项、每项 64 码点，大小写不敏感；英文按词边界（`wait` 不会命中 `await`）；留空表示不检测 |
| `reasoningFillerThresholdPerK` | `15` | 频率阈值（次/千字符）；复用当前 `detectionWindow`，至少观察 200 字符后判断；达到阈值只弹提醒并建议压缩上下文/新开会话 |
| `monitorToolArguments` | `true` | 同时检测工具调用参数（JSON / base64 里重复字符常见，默认开） |
| `fixStandingMountConflict` | `true` | standing-mount 冲突补丁（默认开启；**在 `0.1.1-rc.1` / `0.1.2-rc.1` 上实测该缺陷存在**，更高版本未逐版本实测；仅代码常量，见「已知限制」） |
| `notifyOnStop` | `false` | 截停时是否弹出全局通知（见下一节）。关掉只是不再弹通知，截停行为不变 |
| `systemNotify` | `false` | 截停或思维链填充词提醒时是否**同时发一条系统通知**（浏览器 Notification → Windows 右下角 / macOS 通知中心）。只在 DSH 页面**不在前台**时弹（标签页在后台、窗口最小化，或窗口失焦）；标题和正文都是固定文案（不含工作区路径、会话名、pattern 与重复内容）；首次打开开关时请求浏览器授权。需要 DSH 网页处于打开状态（后台标签页即可） |
| `persistStopLog` | `true` | 是否把**实际截停**写入 `~/.dsh/dupgard/stops.jsonl`、把**允许继续**写入同目录 `allows.jsonl`、把**填充词提醒**写入同目录 `fillers.jsonl`、把**最新会话密度**写入同目录 `session-density.json`（日志超过 2MB 自动轮转；**仅 npm/常驻版可用**，四个文件共用一个开关）。日志**默认脱敏**（不写重复内容/会话标题/工作区路径/填充词 pattern）；`DSH_DUPGUARD_STOP_LOG_REDACT=0` 才记录完整内容；密度缓存只保存密度与配置的填充词，不受字段脱敏影响。环境变量 `DSH_DUPGUARD_STOP_LOG=off` 是更高优先级的总开关。详见「截停与允许继续记录」 |
| `stopLogFullContent` | `false` | 是否在持久化日志中记录完整重复文本、会话标题、工作区路径、白名单与填充词 pattern；仅排查时开启。环境变量 `DSH_DUPGUARD_STOP_LOG_REDACT` 优先级更高（显式 `1` 强制脱敏，显式 `0` 强制完整）。设置页只读「最近记录」也按当前模式清洗旧完整记录 |
| `stopDecision` | `false` | 阈值决策卡片总开关。开启且通知通道可用时，命中阈值只发通知、**不暂停输出**；由用户选择立即截停/允许继续。关闭 → 沿用「阈值即停」 |
| `pauseDecisionOutput` | `false` | **暂停显示**（可选，仅适用于保留通知通道的上游实现）：命中所在数据块先不显示，等用户决定；模型端计算不会真正暂停。适合本地大块/突发模型 |
| `localNoForcedStop` | `true` | **本地模型默认不强制截停**：provider 命中下一行的本地列表时只弹决策卡片提醒，**不自动截停**；仍可手动「立即截停」。关闭后本地模型也按「阈值 × 倍数」自动停；无通知通道时命中也不截停 |
| `localProviderIds` | `'ollama,llama.cpp,llamacpp,llama-cpp,lmstudio,lm-studio,localai,vllm,sglang,mlx,tabby,koboldcpp,text-generation-webui'` | 逗号/空格分隔的本地 provider id 列表（默认覆盖常见本地推理服务）；用于判断哪些调用算本地、免 API 费用。自定义 provider 需自行加入其 id |
| `decisionTimeoutMs` | `4000` | 最短反应时间（毫秒，1000–15000，步长 500）：自动截停不得早于此时间；默认输出不暂停（开启暂停显示时命中块会等待决定） |
| `stopAtMultiplier` | `2` | 自动截停倍数（2–10）：实际重复达到「阈值 × 倍数」**且**已过最短反应时间才自动截停；重复中途中断则取消本次决策 |
| `continuePrompt` | `'请从中断处继续，不要重复之前的内容。'` | 用户在通知里点「发送继续指令」时注入到该会话的用户消息文本（≤500 码点；留空回落默认） |

## 高级用法

**按长度定次数的语义**：检测对**每个候选周期 p** 分别取 `need(p)` 判定，而一段周期性文本在**其周期的整数倍**上
同样是合法重复。因此**只抬高长度 1 的次数通常无效**（同一段 `aaaa…` 会以 p=2、3… 命中），想真正放宽短串必须把
所有可能命中的小周期一起抬高，例如 `1:40, 2:40, 3:40, *:10`（39 个同字符不触发、40 个触发）；反过来，长单元只需
更少次数即可单独生效（模块返回「长度 ≥ 20 → 3 次」时，20 字符单元重复 3 次即触发决策卡片；无通道时截停）。

**优先级与回退链**：`module` 加载成功 ⇒ 用模块；`module` 失败 ⇒ **基础 `threshold`**（告警一次，不静默回落到分段表）；
`table` 逐项查表 ⇒ 未覆盖用 `*` ⇒ 否则 `threshold`。

**分段表模式**：候选区间完全由表格决定——**最小单元长度固定为 1、最大单元长度 = 末行终止**，两者都是派生值
（写回文档、只在设置页底部诊断行显示）；该分页里唯一可编辑的数值是「代码块内阈值倍数」。需要更多台阶（> 16 行）、
非单调规则或按公式计算（如 `max(3, ceil(200/p))`）时才必须改用模块。

**模块模式（实验性）**：入参是**清洗后**的单元长度（Unicode 码点），返回所需连续重复次数
（整数 2–1000；< 2 或非整数 ⇒ 该长度不判定）；必须同步返回。宿主启动与设置变更时会打印「次数策略」摘要
（模式、覆盖长度数、次数区间、最长跨度），据此确认是否真的生效。

> **设置为实验性功能**：下拉里显示为「高级模式（实验性）」。**从其它模式切到高级模式时会弹出风险确认**
> （与 DSH 的「完全权限」弹窗同一模式）：必须勾选「我已了解风险，并愿意继续」才能点「启用高级模式」；
> 取消则保持原模式、不写入任何设置。已处于高级模式时重复选择不再弹窗，离开后再次进入会重新弹窗。

> ⚠ **安全提示**：模块文件在 **DSH 宿主进程内执行**，拥有与 DSH 相同的权限——可读写文件、发起网络请求或执行
> 任意代码；插件**无法校验文件内容**，请只指向自己完全信任的来源。扩展名不限：`.js` / `.cjs` 最稳妥；
> `.mjs` 依赖运行时的 `require(ESM)` 支持（**Node ≥ 20.19 / ≥ 22.12 已内置**，更早版本回退并告警）；
> **其它扩展名（如 `.txt`）Node 也按 CommonJS 加载**；`.json` 仅作数据、按 JSON 解析因而无法导出函数。
> 保持同步、廉价、无副作用：插件只夹取返回值，加载或调用失败时整体回退基础阈值。

**功能等价关系**（知道后就不必纠结用哪一个）：

| 等价关系 | 说明 |
| --- | --- |
| `skipCodeBlocks: false` ≡ `codeBlockMultiplier: 1` | 两者都表示「块内与块外同样严格」。开关已隐藏，统一用倍数表达（**0** = 不检测块内 / **1** = 关闭分档 / **≥2** = 放宽到「阈值 × 倍数」），且改倍数会自动清除旧键 |
| 单行表格 `N:C` ≡ 简单模式 `threshold: C` + `maxUnitLength: N` | 单行表格的候选区间就是 1..N、次数恒为 C，窗口派生值也相同 |
| 常量模块 `() => C` ≡ 简单模式（阈值 C） | 模块只是把次数表达成函数 |
| 阶梯模块 ≡ 分段表 | 表格最多 16 行且必须连续覆盖；需要更多台阶、非单调规则或按公式计算时才必须用模块 |
| 单字符 `ignoredSubstrings` 条目 ≡ `ignoredChars` 条目 | 对单个非空白字符两者**检出结果相同**（剔除以字符为单位，先剔片段还是先去空白不影响结果），因此**设置页只给一个输入框**：1 码点且非空白自动进字符表，其余自动进片段表；字符表是默认开启的便捷项，片段表额外支持多字符片段 |
| `thresholdByLength` 里的 `*:<次数>` | 仅兼容手改配置：设置页只产生连续覆盖的表格（不会写 `*`） |
| `detectionWindow` 手填值 | 会被派生值覆盖（宿主不读它），设置页已不再提供输入 |

**该用哪个**：一个阈值就够 → **简单模式**；几条阶梯又不想写代码 → **分段表**；按公式 / 非单调 / 长平台期 →
**高级模式（实验性，需通过安全确认）**。

**先用隔离环境验一遍（强烈建议）**：高级模式的模块是在**宿主进程内、以宿主权限**执行的，所以在填进真实 profile 之前
先用仓库自带的沙箱试运行——它在受限子进程里加载模块、复用插件的真实判次代码，并打印每个长度对应的生效次数：

```powershell
npm run sandbox:module -- <你的模块文件>        # 写文件/子进程被拒、死循环被超时掐断、网络不受限（见下）
npm run sandbox:selftest                        # 六个内置样例的预期结论核对（CI 也跑）
```

完整的「三层隔离」做法（沙箱试运行 → 独立 profile + 一次性工作区 → 独立 `DSH_HOME` / WSL）属于本机维护的高级模式说明，不随仓库发布；其中**独立 profile（`advtest`）与一次性工作区已预置好**，用 `powershell -File tools\run-advtest.ps1` 启动
（脚本会清掉从当前 DSH 会话继承的 `DSH_PROFILE_DIR` 等变量——否则插件会读到**别的 profile** 的设置，实测会把模式覆写成 `table`）。
实测生效参数：`模式=module｜覆盖长度 1000 种｜次数区间 3–20｜最长跨度 3000 字符`（正是样例模块的返回值 ⇒ 模块已被真实宿主加载并驱动策略）。

**代码区域判定（围栏 / 行内 / 缩进，三类统一）**：三类区域都用同一个
阈值 `threshold × codeBlockMultiplier`，优先级为 **围栏 > 缩进 > 行内**：

> **代码块里出现"非故障的长重复"（框线、分隔线、ASCII 图）怎么办？** 用 `codeBlockMultiplier`，**不要**往白名单里塞字符——
> 白名单是**全局**的（会让"模型刷符号空转"这类真实故障也漏检），而倍数只作用于代码区域。实测（`npm run audit:false-positives`
> 把真实仓库的源码包进围栏重放检测器）：默认配置在 260 个文件里误杀 2 个（`─` 框线、一段 `a`）；把**任意**符号字符
> （`= * / . # _ ~ + 0 1`）加进白名单**一处都没减少**；而把代码内倍数从 3 提到 **4**（即现在的默认值；代码区内阈值 30→40）就降到了 **0**。

| 区域 | 进入 | 退出 / 边界 |
|---|---|---|
| **围栏代码块** | 行首 ≤3 空格 + 连续 ≥3 个反引号或 `~`（其后为 info string） | 同字符、不短于起始长度的 run 行（其后仅空白）；**未闭合则延续到块结束** |
| **缩进代码块** | 行首缩进 ≥4（制表符按 4 计，`\r` 不计入）**且上一行为空行**，且上一个非空行不是列表项 / 引用起始 | 遇到首个「非空且缩进 <4」的行；块内空行不终止。**列表项之后的缩进与段落续行不算代码**（保守规则，避免误判） |
| **行内代码** | 1–64 个反引号开启（1 个、2 个……最多 64 个都可以） | 必须在**同一行**内由**等长**反引号 run 闭合；换行 / 保留超过 256 字符 / 块结束仍未闭合 ⇒ **开启符按普通文本**，内容照常参与检测 |

- 倍数为 `0` 时三类区域内部都不再判定，且**区域边界会清空检测缓冲**（区域两侧的文本不会被拼成人为重复）——
  这是「代码再长也不误杀」的代价，默认 `4` 会在「阈值 × 4」处兜底；
- 围栏内的反引号/缩进不会另开区域；4 空格缩进的 ```` ``` ```` 也不算围栏（仍留在缩进代码块内）；
- **行尾兼容 CRLF**：`\r` 视为空白（不计入缩进），因此 `\r\n` 文档里的围栏结束行、空行与缩进代码块都按行正确判定；
- 行内区需要**有界保留**（开启符之后最多 256 字符不发射），因此超过 256 字符的单行行内代码会被按普通文本判定
  （已知限制，见下文）；未闭合反引号会在宿主日志告警一次；
- 老配置若显式设过 `skipCodeBlocks: false`，设置页会在倍数行下方提示一次（等价于倍数 1）。

## 检测窗口（自动推导）

`detectionWindow` 由插件按当前参数自动计算，正好等于「最严格的重复跨度」（**公式只在本节出现**）：

```text
required   = max(plainSpan, policySpan)
plainSpan  = max(threshold, threshold × codeBlockMultiplier) × maxUnitLength
policySpan = max over p of ( p × need(p) × 代码块侧倍数 )
value      = clamp(required, 64, 1048576)
```

- 简单模式用 `plainSpan`；策略模式（`table` / `module`）用 `policySpan`——**不叠加基础阈值**（基础阈值只在表未覆盖
  且无 `*` 时才生效，其贡献已计入策略表）；
- 倍数为 `0`（块内完全不检测）时按 1 计；
- 策略模式示例：`1:20,2:15,10:10,20:5,*:3` + 最大单元 1000 + 倍数 0 → **3000**（`*:3 × 1000`），
  而不是 `10 × 1000 = 10000`；
- 结果夹到 **64–1048576**；被夹住时设置页单独显示「⚠ 自动窗口需要 N 字符，已达上限 …」，此时请降低阈值 / 代码块倍数 /
  最大单元长度（或策略跨度）——窗口本身不是可调项；
- 三个派生值是 `detectionWindow`、表格模式下的 `minUnitLength`（= 1）与 `maxUnitLength`（= 末行终止），每次生效都会
  **写回设置文档**，因此配置文件与界面显示的是一致的真实生效值；
- 设置页不提供输入框、也不单独占行（不可编辑的值占位只会让界面变吵），数值并入底部诊断行：`table` 模式显示
  「自动派生：检测窗口 9000 · 最大重复单元长度 1000（末行决定）」，`module` 模式显示宿主写回文档的窗口值。

## 工作原理

1. **拦截**：监听 `llm/stream` 瀑布事件（包裹每次流式模型调用），返回包装后的 `AsyncIterable`；按 `chunk.index`
   分块累积，多块交替输出互不干扰。
2. **清洗 / 白名单**：先按片段白名单整段剔除（长片段优先，跨增量尾巴由块结束时的补投兜住）→ 再去空白（可关）→
   最后逐字符剔除。启用片段表时每块最多保留（最长片段 − 1）个字符不参与检测。
3. **尾串检测**：对清洗后的缓冲做**尾部连续重复检测**——文本以长度 `minUnitLength`..`maxUnitLength` 的单元连续重复
   ≥ `need(p)` 次结尾即触发。复读循环在流式输出中表现为**尾部连续重复**，因此尾部检测即可在复读发生时捕获，
   同时避免全窗口词频统计带来的误报（如正常中文里高频的「的」）。
4. 默认命中即停。守卫先关闭打开的块，再发出停止事件并归还上游迭代器。它保留 Agent 步骤信号，常驻插件可以继续向下一步注入纠正提示。

## 触发示例

代码区外，默认分段表在单字符连续重复 100 次、双字符单元连续重复 51 次时截停。即使没有固定重复单元，连续 200 个不可见字符也会触发游程守卫。默认检测范围包括工具调用参数。

## 截停、允许继续与填充词提醒记录（持久化日志，仅常驻版）

npm/常驻版会写三个 JSONL 文件（截停与允许继续字段/格式相同；填充词提醒使用独立字段）：

- `stops.jsonl`：每一次**实际截停**；
- `allows.jsonl`：用户在决策卡片上点「**允许继续**」的记录（`decision` 为 `allowed`）；
- `fillers.jsonl`：思维链填充词提醒达到阈值的事件（`kind` 为 `filler`）。

默认位置：

| 文件 | Windows | macOS / Linux |
| --- | --- | --- |
| 截停 | `%USERPROFILE%\.dsh\dupgard\stops.jsonl` | `~/.dsh/dupgard/stops.jsonl` |
| 允许继续 | `%USERPROFILE%\.dsh\dupgard\allows.jsonl` | `~/.dsh/dupgard/allows.jsonl` |
| 填充词提醒 | `%USERPROFILE%\.dsh\dupgard\fillers.jsonl` | `~/.dsh/dupgard/fillers.jsonl` |

- 设置了 `DSH_HOME` 时都写到 `$DSH_HOME/dupgard/`；web 与 desktop profile 共用同一份日志。
- `DSH_DUPGUARD_STOP_LOG=<路径>` 可改截停日志位置；允许继续/填充词日志和密度缓存固定写到该文件同目录的 `allows.jsonl` / `fillers.jsonl` / `session-density.json`。`DSH_DUPGUARD_STOP_LOG=off` 同时关闭四个文件（`0` / `false` / `no` 同义）。
- 设置页「通知与日志」分页末尾有「**记录截停/允许继续/填充词日志**」开关（`persistStopLog`，默认开启），**同时控制三个日志文件与密度缓存**；环境变量 `DSH_DUPGUARD_STOP_LOG` 是**更高优先级的总开关**。下方「**记录完整内容（隐私风险）**」（`stopLogFullContent`）控制日志是否写完整文本/pattern；开启前会弹出与高级模式一致的风险确认框（警示、勾选、取消/确认），未开启时最近记录只显示摘要。
- 设置页同一分页内可直接查看 `stops.jsonl`、`allows.jsonl` 与 `fillers.jsonl` 的最近记录（各最多 10 条）；三组默认**收起**，点击标题展开，避免记录过多撑长页面；日志关闭时显示「当前未开启日志记录」，脱敏模式下即使旧记录曾写入完整内容也会隐藏敏感字段。日志行无法解析或文件读取失败时，会显示健康提示；「清空日志」可删除活动日志、`.1` 轮转和同名 `.bak-*` 备份。
- **隐私（默认脱敏）**：日志只写本机（POSIX 上目录/文件按 `0700`/`0600` 创建）；默认不写重复内容、会话标题、工作区路径、白名单内容或填充词 pattern，只保留长度/次数/参数数值。需要排查内容时可在设置页确认开启「记录完整内容（隐私风险）」，或设 `DSH_DUPGUARD_STOP_LOG_REDACT=0`（分享或截图前先清空日志）。`session-density.json` 另行保存配置的填充词与最新密度，不保存回答文本。详见「[隐私、安全与适用范围](#隐私安全与适用范围)」。
- 每个文件超过 **2MB** 自动轮转为 `.1`（各自只保留一份历史，避免无界增长）。
- 每次检测/提醒写入 `schemaVersion: 2` 与 `eventId`；同一次决策的 stop 与 allow 使用同一个 ID，填充词提醒与它的结果记录也使用同一个 ID。用户关闭提醒或提醒被截停/决策取代时，会追加 `filler-outcome` 记录，不原地修改检测记录。
- 与通知开关无关：`notifyOnStop` 关闭时通知不弹，但实际截停仍会记录；「允许继续」记录只在出现决策卡片并成功选择允许时产生；填充词提醒只要开关开启且达到阈值就会写 `fillers.jsonl`，即使通知关闭。写盘失败只静默降级，**绝不影响截停、决策或提醒本身**。
- **动态插件版 `plugin/host.js` 不写日志**：动态 Cordis 代码体不能 `require('fs')`；需要持久化请用 npm/常驻安装。

每行记录的字段（默认脱敏模式下 `unit` / `sessionTitle` / `workspacePath` / `workspaceTitle` / 填充词 `hits` 为 `null`，`params` 不含白名单与高级模块路径）：

| 字段 | 说明 |
| --- | --- |
| `time` | ISO 时间 |
| `version` | 写入该记录的插件版本 |
| `schemaVersion` | 日志结构版本，当前为 `2` |
| `eventId` | 事件关联 ID：同一次决策的 stop/allow 相同；填充词提醒与其结果记录相同；旧记录为 `null` |
| `sessionId` / `sessionTitle` | 会话 id 与标题（标题解析不到时为 `null`） |
| `workspacePath` / `workspaceTitle` | 工作区路径与名称（同上） |
| `provider` / `model` | 本次模型调用 |
| `unit` / `unitLength` / `truncated` | 截停/允许继续的命中单元（>200 字符截断，`truncated` 标记） |
| `count` / `span` / `source` / `code` | 重复次数、跨度、命中通道（text / reasoning / tool-arguments）、是否代码区域 |
| `decision` | 截停来源：`user` / `auto` / `threshold`；`allows.jsonl` 固定为 `allowed` |
| `heldMs` | 从决策卡片出现到用户操作/自动截停的等待毫秒数 |
| `kind` / `hits` / `hitsCount` | `fillers.jsonl` 专用：`kind=filler`，命中 pattern/次数数组（脱敏时为 `null`）与命中数量 |
| `status` / `outcome` | `fillers.jsonl` 专用：检测后状态；用户关闭为 `dismissed`，被截停/决策取代为 `replaced`，结果追加为 `kind=filler-outcome` |
| `windowChars` / `observedChars` | `fillers.jsonl` 专用：检测窗口大小与实际观察长度 |
| `params` | 命中时的检测参数快照（阈值 / 窗口 / 代码倍数 / 白名单 / 填充词阈值等） |

示例（截停 + 允许继续 + 填充词提醒）：

```json
{"time":"2026-10-22T10:20:07.123Z","version":"1.16.5","schemaVersion":2,"eventId":"dupguard-decision-xxx","redacted":true,"sessionId":"session-xxx","provider":"deepseek-official","model":"deepseek-flash","unit":null,"unitLength":2,"count":10,"span":20,"decision":"auto","heldMs":4000,"source":"text","params":{"threshold":10,"minUnitLength":1,"maxUnitLength":80}}
{"time":"2026-10-22T10:20:08.123Z","version":"1.16.5","schemaVersion":2,"eventId":"dupguard-decision-xxx","redacted":true,"sessionId":"session-xxx","provider":"ollama","model":"gemma4:12b","unit":null,"unitLength":14,"count":10,"span":140,"decision":"allowed","heldMs":820,"source":"text","params":{"threshold":10,"minUnitLength":1,"maxUnitLength":80}}
{"time":"2026-10-22T10:20:09.123Z","version":"1.16.5","schemaVersion":2,"eventId":"dupguard-filler-xxx","redacted":true,"kind":"filler","status":"pending","sessionId":"session-xxx","provider":"deepseek-official","model":"deepseek-flash","hits":null,"hitsCount":2,"windowChars":3200,"observedChars":2800,"source":"reasoning","params":{"reasoningFillerThresholdPerK":40}}
{"time":"2026-10-22T10:20:10.123Z","version":"1.16.5","schemaVersion":2,"kind":"filler-outcome","eventId":"dupguard-filler-xxx","sessionId":"session-xxx","action":"dismissed","source":"user","elapsedMs":1200}
```

PowerShell 快速查看最近几条（JSONL 每行一条）：

```powershell
Get-Content "$env:USERPROFILE\.dsh\dupgard\stops.jsonl" -Encoding UTF8 -Tail 5
Get-Content "$env:USERPROFILE\.dsh\dupgard\allows.jsonl" -Encoding UTF8 -Tail 5
Get-Content "$env:USERPROFILE\.dsh\dupgard\fillers.jsonl" -Encoding UTF8 -Tail 5
```

## 设置不生效时的排查

检查设置页底部的 `设置通道：…｜构建 1.16.5｜自动派生：…`，确认通道 ready，修改后核对宿主日志中的 `[dupguard] 生效参数`。如升级后仍加载旧包，请确认只启用一个 dupguard 条目并重启宿主。

## 测试与开发

```bash
npm test        # 先校验动态入口生成物，再跑全部测试套件（detector / decision / client / filler / notify / stop-log）
npm run build:host  # 改完 lib/engine.js 后重新生成 plugin/host.js（npm test 会检查是否过期）
npm run stress  # 四套压力测试（含真实 dsh-llm 端到端），见下
npm run stress:ci  # 其中确定性的三套（不含真实 dsh-llm），CI 的 stress job 跑这个
npm run verify  # 一条命令跑完：npm test + stress + sandbox:selftest + audit:markdown + audit:docs（重构/发布前的统一门禁）
```

**双入口是同一份检测引擎**：检测算法只在 [lib/engine.js](lib/engine.js) 维护；`lib/index.js` 直接 `require` 它，
`plugin/host.js` 由 `tools/build-host.mjs` 把引擎内联进 `tools/host-entry.template.js` 生成（动态 Cordis 代码体不能
`require` 依赖）。`npm test` 的第一步会检查生成物是否过期；CI 的 `test` job 因此同时守住「生成一致」与「双入口行为一致」。

同一套用例分别驱动两个入口（`plugin/host.js` 经 `new Function` 求值、`lib/index.js` 经 `require` 加载），覆盖透传
完整性、各类复读形态、阈值边界、协议闭合、上游 `return()` 调用、reasoning 开关（默认开启）/ 工具参数（上游默认关闭，本 fork 默认开启）、未闭合工具调用块
的闭合、多次调用状态隔离、设置 schema 与热更新等。`client.test.js` 用最小 React 与 DSH 客户端桩驱动设置页组件，
并用 120 组配置对比客户端与宿主的「分段表解析 / 最大单元长度 / 检测窗口」派生结果（跨实现防漂移）。

**CI 覆盖范围**（`.github/workflows/`）：

| 工作流 | 触发 | 跑什么 | 为什么这样分 |
| --- | --- | --- | --- |
| `ci.yml` → `test` | push / PR | `npm test`，**Node 20 / 22 / 24**；Node 22 上追加 `npm run sandbox:selftest`（高级模式沙箱自检） | 插件自身行为与版本兼容性（插件代码支持 Node ≥ 20，不支持 Node 18）；**实际运行 DSH 0.3.0-rc.1 时须 Node 24.22.3 / 26.13.1**；沙箱只在单版本上核对结论即可 |
| `ci.yml` → `stress` | push / PR | `npm run stress:ci`（Node 22） | 并发 / 最坏情况扫描 / 内存 / 分块不变性 / 协议交错 / 设置 churn / 设置页高频交互——考的是**不变量**，单版本足够；本机约 48s |
| `ci.yml` → `docs` | push / PR | `npm run audit:markdown` + `npm run audit:docs`（Node 22，无依赖；fetch-depth 0 读取 tag） | Markdown **渲染**体检 + CHANGELOG 版本/日期/tag/重复段落、README 构建标记、package/最新版本与配置文件名一致性 |
| `publish.yml` | `v*` 标签 / 手动 | `npm test` → **真实 DSH 契约校验** → `npm publish` | 真实契约与**上游 DSH 版本耦合**，不适合日常 CI，故作为**发布前门禁**：固定 DSH 版本（`DSH_GATE_VERSION`，当前 `0.3.0-rc.1`；该版本要求 **Node 24.22.3 / 26.13.1**，工作流使用 Node 24）、安装为 best-effort（registry 抖动不阻塞发布）；装到了就必须过，否则 SKIP 且日志明示 |

> 真实契约套件按上游版本自动选择实现层：`dsh-llm` 提供 `invariant` 时用它，否则用真实 cordis Context 的
> `llm/stream` 瀑布，输出统一交给真实 BlockAssembler；两者都不可用时打印 `SKIP` 并以 0 退出。
> 它按 `$DSH_LLM_DIR` → `$DSH_INSTALL` → `$DSH_HOME/profiles` → 全局 npm → **仓库内 `node_modules`** 的顺序探测，
> 因此 `npm install --no-save @deepseek-ai/dsh@<固定版本>` 之后即可在任意平台（含 CI）真跑。
> 发布流水线在安装成功时设置 `DSH_GATE_REQUIRE_REAL=1`：此时**没有任何真实实现层可用会直接判失败**，
> 避免门禁静默失效。升级固定版本前，先在本地执行一次 `node tests/stress-real-invariant.mjs` 确认上游契约未变。

压力四套（`npm run stress`）：

| 套件 | 覆盖 |
| --- | --- |
| `tests/stress-host-adversarial.js` | 边界 / 周期重叠 / 分块不变性 / 协议交错 / 代码区域（围栏 / 行内 / 缩进）与片段白名单 / 设置 churn / 畸形输入 |
| `tests/stress-host-throughput.js` | 吞吐、最坏情况扫描、命中延迟、内存、200 路并发、参数极值 |
| `tests/stress-client-ui.js` | 设置页 500 条白名单、1000 次混合操作、写应答乱序、churn、挂载泄漏 |
| `tests/stress-real-invariant.mjs` | 真实 DSH 契约校验（invariant 或真实 cordis 瀑布 + 真实 BlockAssembler），8 用例 |

其中 `tests/filler.test.js` 覆盖思维链填充词列表解析、词边界/大小写、频率阈值、窗口复用、只检测 reasoning、默认关闭，以及普通截停优先时不产生填充词提醒。`tests/notify.test.js` 覆盖截停通知的完整链路：队列上限与状态流转、工作区/会话标题解析（含 Windows
路径归一与缺服务降级）、继续指令消息构造（优先复用 DSH 的 `createUserMessage`，缺失时按同形构造）、
HTTP 路由的列表/动作/幂等/跨站拒绝/非法请求，以及「一次真实截停 → 通知入队 → 用户点发送 → 宿主注入」的端到端。

最后一套使用本机安装的 `@deepseek-ai/dsh-llm`（依次探测 `$DSH_LLM_DIR`、`$DSH_INSTALL`、`$DSH_HOME`、全局 npm
安装、**仓库内 `node_modules`**），找不到时打印 SKIP 并跳过，因此可安全地在任意环境运行。

## 项目结构

```text
.
├── plugin/
│   └── host.js                 # 动态插件形式（cordis_define 的 code.host；由 tools/build-host.mjs 生成，勿手改）
├── locale/
│   ├── en.json                 # 插件页显示文案（英文；DSH 要求 en.json 存在才启用本地化）
│   └── zh.json                 # 插件页显示文案（中文，按界面语言自动选择）
├── lib/
│   ├── engine.js               # 检测引擎（单源实现：检测算法只在这里改）
│   ├── index.js                # 入口编排（package.json main：apply / Config / 测试钩子）
│   ├── settings.js             # 设置集成（schema / 读写 / 派生回写 / 旧版设置通道）
│   ├── notify.js               # 截停通知通道（队列 / 元数据 / HTTP 路由 / 继续指令）
│   ├── log-reader.js           # 最近日志只读读取（设置页记录查看器；按当前脱敏模式清洗）
│   ├── stop-log.js             # 截停/允许继续持久化日志（JSONL 追加 / 轮转 / 同一个开关）
│   └── client.js               # 浏览器端设置页（ModuleLoader 格式，dsh.client 入口）
├── tools/
│   ├── build-host.mjs          # 从 lib/engine.js + 模板生成 plugin/host.js（--check 供 npm test 防漂移）
│   ├── audit-docs.mjs          # 文档一致性体检（CHANGELOG 版本/日期/tag/重复段落、README 构建标记）
│   └── host-entry.template.js  # 动态入口模板（生成输入，不进 npm 包）
├── tests/
│   ├── helpers/report.cjs      # 压力套件共用的 ok / bad / metric / summary 报告辅助
│   ├── helpers/host-harness.cjs # 通知 / 日志测试共用的宿主桩（ctx + 上游流 + 文本 chunk）
│   ├── detector.test.js        # 端到端测试：双入口防漂移 + reasoning 开关 + settings/Config 集成
│   ├── decision.test.js        # 阈值决策卡片：引擎状态机 + 宿主集成（输出继续/立即停/允许继续/双条件自动停）
│   ├── client.test.js          # 设置页组件测试：最小 React/DSH 桩 + 派生公式跨实现等价矩阵
│   ├── filler.test.js          # 思维链填充词提醒：列表/词边界/频率/窗口/只提醒不截停
│   ├── notify.test.js          # 截停通知测试：队列/元数据解析/消息构造/HTTP 路由/端到端注入
│   ├── stop-log.test.js        # 截停/允许继续/填充词日志测试：路径/字段/截断/轮转/开关/apply 接线
│   ├── stress-host-adversarial.js  # 压力：边界/协议交错/代码区域（围栏/行内/缩进）与片段白名单/热更新 churn/畸形输入
│   ├── stress-host-throughput.js   # 压力：吞吐/内存/200 路并发/参数极值（METRIC 指标）
│   ├── stress-client-ui.js         # 压力：设置页高频交互、乱序应答、挂载泄漏
│   ├── stress-real-invariant.mjs   # 压力：真实 DSH 契约校验（invariant 或真实 cordis 瀑布 + 真实 BlockAssembler）
│   ├── experiment-cancel.mjs       # 诊断实验（不进 CI）：验证截停不阻塞于底层流取消
│   └── experiment-inspect-patch.mjs # 诊断实验：standing-mount 补丁的多代并存行为
├── screenshots/                # 上游截图（9 张）
├── screenshots.json            # 截图展示顺序（插件市场 / 商店读取）
├── .github/workflows/          # ci.yml（Node 20/22/24 跑 npm test）+ publish.yml（v* 标签发布 npm）
├── cordis.patch.yml            # bundle 补丁层（dsh.bundle.patch：插入宿主行）
├── package.json
├── CHANGELOG.md
├── LICENSE                     # MIT
├── README.en.md                # 英文版 README（与本文件顶部语言切换互链）
└── README.md
```

## 备选安装方式

除「安装」里的一条命令安装外，还有三种备选方式；**同一行只保留一种安装方式**——重复 entry id 会让 loader 抛
`duplicate loader entry id: dupguard`。

```bash
dsh plugin --profile web remove dsh-dupguard   # 卸载（依赖与 bundles 条目一并移除）
```

一条命令安装为何不需要手改 YAML：本包自带 bundle 补丁层（`dsh.bundle.patch` → [cordis.patch.yml](cordis.patch.yml)），
`dsh plugin` 把参数转发给 profile 目录下的 pnpm，安装后自动把声明了 `dsh.bundle` 的依赖加入 `dsh.profile.bundles`，
并插入宿主行 `{ id: dupguard, name: dsh-dupguard }`。

**① `--patch` 挂载本地 / 仓库路径**（不改 profile，适合开发调试）：

```yaml
# dupguard.patch.yml —— 与 profile 的 cordis.patch.yml 同格式（补丁列表）
- insert:
    - id: dupguard
      name: file:///path/to/dupguard/lib/index.js   # Windows 形如 file:///D:/path/to/dupguard/lib/index.js
```

```bash
dsh --profile web --patch ./dupguard.patch.yml
```

`--patch` 是 `dsh` 自身的可重复参数，该覆盖层在 profile 用户层之后应用，因此不必写进任何 profile 文件；
`name` 用 `file:` URL 指向仓库内 [lib/index.js](lib/index.js)（CJS `module.exports = { name, apply }`，零构建，
loader 的 `unwrapExports` 兼容；相对路径以 profile 目录为基准）。

**② 动态插件**（无需安装，进程内生效，功能子集）：把 [plugin/host.js](plugin/host.js) 的全部内容作为 `code.host`
提交给 `cordis_define`，再用 `cordis_run` 激活返回的 `packageId` 即可；随 DSH 进程存在，重启后需重新 define + run。
**功能子集**：无设置页（参数固定取文件顶部 `CONFIG`）；不支持 `module` 模式（`table` 可用，`module` 回退固定阈值并告警）。

**③ 手工补丁层**：在 `<profile>/cordis.patch.yml` 里 `insert` 方式① 的那一行（用户层在 bundle 层之后应用，保存即
热重载）；临时停用则在该文件写 `- id: dupguard` + `disabled: true`（保存即卸载，无需重启）。

## 已知限制

- **思维链填充词提醒只监控当前流的 reasoning，不回扫历史会话**；它只提醒、不截停，默认关闭，不是质量评分。默认频率阈值 15/千字符；检测窗口是自动派生的（通常数千字符），如果想抓局部密集爆发，可把阈值调低（例如 10/千字符）。
- 阈值语义为 `>= threshold`：第 10 次重复出现时即进入**决策卡片**（无通知通道/关闭决策时直接停止）；重复 9 次及以下不触发。
- 停止时若恰有未闭合的工具调用块（顺序输出块的适配器几乎不可能），该块会按已累积参数闭合并可能被执行；
  协议新增 `ContentBlock` 类型时，截停收尾对未知块类型只能按 tool-call 兜底并打印一次性告警
  （DSH 0.2.0 新增的 `tool-addition` / `tool-removal` 不携带增量，检测无法在其打开期间触发，因此不会走到该兜底路径）。
- 停止依赖适配器在流关闭时中止底层请求的语义：**本地取消链路**已用真实适配器验证（`tests/experiment-cancel.mjs`：
  cancel 挂起 3 s 时截停仍约 1 ms 完成）；**远端是否立即停止由服务端行为决定**，自定义适配器请自行确认。
- **代码区域（围栏 / 行内 / 缩进）统一按倍数放宽**：倍数为 `0` 时三类区域内的失控复读都不会被截停，且模型只要用
  反引号或 4 空格缩进「包住」复读即可绕过检测——这是该模式的显式代价；默认 `4` 会在「阈值 × 4」处兜底（详见「高级用法」）。
- **缩进代码块用保守启发式**：需「行首 ≥4 空格 + 前有空行 + 上个非空行不是列表项/引用」，不做完整 CommonMark
  块级解析（引用、嵌套列表、表格列宽等不参与判定）；因此列表项之后的缩进代码样例会被当作普通文本。
- **单行行内代码超过 256 字符**（保留上限）会回退为普通文本判定 ⇒ 这类超长行内代码内的复读将按普通阈值截停；
  换取的是「一个游离反引号不会让后面整段检测失效」。
- **片段白名单的代价**：为跨增量匹配，启用后每块最多保留（最长片段 − 1）个字符不参与检测，即检测最多延迟这么多
  字符；上限 64 项 × 64 字符，逐条字面量替换、不支持正则；片段表为空时不做任何片段扫描（无额外开销）。
- 检测窗口上限 1,048,576 字符：每个增量都要追加并裁剪一次缓冲，成本随窗口线性增长。下面两个数字来自
  `npm run stress`（`tests/stress-host-throughput.js` 的 `perchunk_*` 指标）在本机的一次测量，
  **随机器与 Node 版本变化，只看量级即可**：默认 8192 窗口约 **µs 量级/增量**；窗口填满到上限 1 MiB 时
  约 **0.1 ms 量级/增量**（模型 token 间隔通常是毫秒级，因此默认配置下这部分开销可忽略）。
- 手工写入非法值（如 `minUnitLength > maxUnitLength`）时 DSH 会在注册时拒绝该命名空间，插件捕获后仅打印错误日志
  并整体回落到代码默认值（检测功能不受影响，设置页显示默认值）。

**standing-mount 冲突（DSH 早期版本的缺陷，本插件已内置幂等补丁）**：运行期间编辑已挂载 preset 的 composition
文件后，下一次 resume 会新建一代 standing mount 而旧代永不销毁，`tool-cordis` 重复向进程全局 `cordisInspect`
注册 provider，报 `Host Cordis inspect provider "Service" is already registered`，且必须重启 DSH 才能恢复。插件默认把
`cordisInspect.register` **幂等化**（同 id 共享既有注册），消除该报错；补丁进程内常驻、HMR 重载不叠加。
**该缺陷在 `0.1.1-rc.1` / `0.1.2-rc.1` 上实测存在**（见 CHANGELOG 的对应条目），更高版本是否仍需补丁未逐版本实测；
需要关闭时把 `lib/engine.js` 的 `DEFAULT_CONFIG.fixStandingMountConflict` 改为 `false`（**代码常量，不是设置项**），
再运行 `npm run build:host` 重新生成 `plugin/host.js`。`lib/index.js` 里的 `CONFIG` 只是该默认值的展开副本，单独改它不会生效。
完整机制、实测版本与「运行期间编辑 preset 后重启」的操作纪律见 [CHANGELOG.md](CHANGELOG.md)。

## 隐私、安全与适用范围

通知、日志和会话操作接口仅向宿主认证的所有者开放。共享访问者不能读取或清空日志，也不能代替所有者向会话发送指令。

**隐私**

- **不联网、不采集遥测**：宿主（`lib/index.js`）、动态入口（`plugin/host.js`）与客户端（`lib/client.js`）三个文件都
  没有任何网络调用；客户端与宿主之间走 DSH 自身的设置通道，不经过第三方服务。
- 只**读取**本机文件：`<profile>/cordis.patch.yml`（用于改设置免重启）与高级模式里你指定的模块文件。
  插件只写四个可选文件：**截停日志** `~/.dsh/dupgard/stops.jsonl`、**允许继续日志** `~/.dsh/dupgard/allows.jsonl`、**填充词提醒日志** `~/.dsh/dupgard/fillers.jsonl` 与**最新会话密度缓存** `~/.dsh/dupgard/session-density.json`（默认开启；见下）；设置本身的持久化由 DSH 的设置服务完成。
- 检测只在内存中处理**本次生成**的流式文本（可见输出；`monitorReasoning` 打开时也含 reasoning）；
  若开启日志，才会把**命中片段（≤200 字符）、会话标题、工作区路径/名称**、填充词提醒摘要与命中参数写到本机，**不上传、不与任何外部服务共享**。

**截停/允许继续/填充词提醒日志的隐私边界**

- 内容与 DSH 自身的会话日志同级敏感（会话日志里本来就有完整对话）；区别是本日志是**明文 JSONL**、更容易被直接打开或误发。
- 默认只写本机；Windows 上位于用户 profile 内（继承用户 ACL），POSIX 上目录/文件按 `0700` / `0600` 创建。
- 不需要可在设置页关「记录截停/允许继续/填充词日志」，或设 `DSH_DUPGUARD_STOP_LOG=off`；已产生的日志可在设置页清空（活动文件、轮转与同名备份），也可手动删除 `~/.dsh/dupgard/stops.jsonl` / `allows.jsonl` / `fillers.jsonl` / `session-density.json`。
- 默认**脱敏**：日志不写重复内容、会话标题、工作区路径、白名单内容与填充词 pattern，只保留长度/次数/参数数值；需要完整内容排查时可在设置页通过风险确认框开启「记录完整内容（隐私风险）」，或设 `DSH_DUPGUARD_STOP_LOG_REDACT=0`（分享前先清空）。
- `session-density.json` 是独立的重启回填缓存：每个会话只保留最新一份分项密度与配置的填充词，不保存回答文本、会话标题或工作区；它跟随日志总开关，但不受日志字段脱敏选项影响。
- 截停/允许继续日志还会记录 `schemaVersion`、`eventId`、`decision` 与 `heldMs`；填充词日志会记录 `schemaVersion`、`eventId`、`hits` / `hitsCount` / `windowChars` / `observedChars`，关闭或取代时追加 `filler-outcome`；不写 reasoning 原文。日志查看器会显示无法解析的行数。
- 插件没有遥测、没有网络调用；日志不会被插件读取上传（只有 `tail`/编辑器读它）。

**安全**

- 高级模式（实验性）会在 **DSH 宿主进程内执行**你指定的 JavaScript 文件：该文件拥有与 DSH 相同的权限，
  可读写文件、发起网络请求或执行任意代码；插件**无法校验文件内容**。切入该模式会弹出风险确认弹窗，
  请只指向自己完全信任的来源。

**适用范围与成熟度**

- 适用于 DSH 的 **CLI** 与 **桌面版**；不适用于其它宿主或独立的 Node 程序。
- 单人维护的个人项目：所有能力结论以**仓库内的测试用例与本机实测**为准（见
  [测试与开发](#测试与开发)），未做广泛的环境矩阵；未验证或实验性的部分会在文中明确标注。
- 问题、建议与兼容性报告：[GitHub Issues](https://github.com/iBobby-DSH-Plugins/dsh-dupguard/issues)。

## 许可证

[MIT](LICENSE)
