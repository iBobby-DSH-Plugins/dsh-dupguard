# AGENTS.md — dsh-dupguard（本机 fork）

## 目标

把上游 [dupguard](https://github.com/zqh260619/dsh-dupguard) 裁剪成针对本机事故的输出守卫：GPT 系模型在工具调用参数里的空白洪水与复读，在退化开始后的几百个字符内截停，正常内容零误报。共同开发与交付合同见父目录的 [plugin-development.md](../docs/plugin-development.md)，本文件只记录本项目的边界。

## 不包含

- 不新增上游之外的界面与通知功能；不以上游包名发布到 npm。
- 不恢复会话标题栏（顶部）的守卫开关与会话状态按钮，也不再注册浏览器端截停通知浮层（`shell.overlay`）：设置页是唯一前端入口；命中重复后直接截停并自动向当前会话下一步注入纠正提示。
- 不整体迁移到父目录的 TypeScript / pnpm 合同：保留上游的 JS 源码布局与 npm 锁文件，以便持续合并上游（迁移范围由任务确定）。新增运行逻辑沿用上游「只在 lib/*.js 改」的单源约定。
- 不修复与本 fork 无关的上游问题，例如 `tests/detector.test.js` 的高级模块用例在本机对未改动的上游同样失败。

## 约束

- 支持并验证的宿主：DSH 0.2.2-rc.1（隔离 DSH_HOME 里的 headless 端到端）。日常使用的 Desktop 0.2.2-rc.5 尚未实测，改动后的结论按实际验证范围表述。
- 检测逻辑只改 `lib/engine.js`；改完执行 `npm run build:host` 重新生成 `plugin/host.js`（`npm test` 会校验两者一致）。
- fork 默认值只放在 `FORK_DEFAULTS`，上游默认值保持原样。上游用例在 `DSH_DUPGUARD_UPSTREAM_DEFAULTS=1` 下运行，fork 行为由 `tests/fork.test.js` 覆盖；两端默认值镜像（`lib/client.js` 的 `DEFAULTS`、`tests/client.test.js`）必须同步。
- 阈值的依据是本机会话日志的全量回放（README「本仓库」一节）。调整阈值前用真实引擎重新回放，保持对正常内容上限 1.35 倍以上的余量，并同时更新 README 的数据。
- 包名、设置命名空间（`dupguard`）、通知路由与数据目录（`~/.dsh/dupgard/`）与上游相同，因此不能与上游同时安装。
- 端到端验证只用隔离的 `DSH_HOME`，不得把插件装进日常 profile；提交、推送、发布与市场索引按用户授权执行。

## 入口导航

- `lib/engine.js`：检测引擎（分段表策略、代码区域、不可见字符游程守卫、决策阶段）
- `lib/recovery.js`：截停后自动注入的双模板（短指令 + 完整 `run_code` 示例）、上下文压缩感知追踪与 `agent.steer` / `followup` 投递
- `lib/index.js`：npm 入口与编排；`lib/settings.js`：设置 schema 与归一化；`lib/client.js`：设置页（不再注册弹窗浮层）
- `tests/fork.test.js`：fork 专属用例；`tests/` 其余为上游套件；`tools/e2e-mock-repetition.mjs`：真实宿主端到端
- `README.md`「本仓库」一节：与上游的差异、回放数据、安装与同步上游