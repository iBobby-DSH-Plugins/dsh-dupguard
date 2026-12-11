
'use strict'

// ============================================================================
// 本 fork 的专属测试：在两个入口（动态 plugin/host.js 与 npm lib/index.js）上验证
//   1. 默认值就是 FORK_DEFAULTS（分段表 / 不忽略空白 / 检测工具参数 / 命中即停）；
//   2. 连续不可见字符游程守卫能兜住**没有周期**的空白洪水，且不碰正常内容；
//   3. 本机历史上出现过的几类洪水与复读都能在几百个字符内被截停；
//   4. 决策卡片模式（stopDecision=true）下，混合空白的洪水也能自动截停（上游会判成「已恢复」）；
//   5. DSH_DUPGUARD_UPSTREAM_DEFAULTS=1 能整体回到上游默认值。
// 上游用例见 tests/detector.test.js 等（它们在 upstream-defaults 环境下运行）。
// 运行：node tests/fork.test.js   （或 npm test）
// ============================================================================

delete process.env.DSH_PROFILE_DIR
delete process.env.DSH_DUPGUARD_UPSTREAM_DEFAULTS
process.env.DSH_DUPGUARD_STOP_LOG = 'off'
const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const root = path.join(__dirname, '..')
const engine = require(path.join(root, 'lib', 'engine.js'))
const { createSettingsApi } = require(path.join(root, 'lib', 'settings.js'))
const hostCode = fs.readFileSync(path.join(root, 'plugin', 'host.js'), 'utf8')

let passed = 0
const ok = (label) => { console.log('  ✓ ' + label); passed++ }

const settingsApi = createSettingsApi(engine, Object.assign({}, engine.DEFAULT_CONFIG))
function buildRuntime(overrides) {
  const runtime = settingsApi.createRuntime()
  settingsApi.applySettingsToRuntime(runtime, Object.assign({}, settingsApi.settingsBase(), overrides || {}))
  return runtime
}

/** 与真实 loader entry ctx 一致的最小桩（见 tests/detector.test.js）。 */
function fakeContext() {
  const listeners = {}
  const ctx = {
    get() { return undefined },
    inject(keys, callback) { callback(ctx) },
    on(name, listener) { listeners[name] = listener; return () => { if (listeners[name] === listener) delete listeners[name] } },
    effect(fn) { const disposer = typeof fn === 'function' ? fn() : undefined; return () => { if (typeof disposer === 'function') disposer() } },
  }
  return { ctx, listeners }
}

/** 经插件的 llm/stream 监听器包装并收集输出；截停 = 上游被关闭且输出以 finish(stop) 收尾。 */
async function collect(listener, chunks, onStop) {
  let closed = false
  let index = 0
  const iterator = {
    [Symbol.asyncIterator]() { return iterator },
    next() { return index < chunks.length ? Promise.resolve({ value: chunks[index++], done: false }) : Promise.resolve({ value: undefined, done: true }) },
    return() { closed = true; return Promise.resolve({ value: undefined, done: true }) },
  }
  const hooks = onStop ? { __testOnStop: onStop } : undefined
  const out = []
  for await (const chunk of listener({ provider: 'test', model: 'test-model' }, () => iterator)) out.push(chunk)
  const last = out[out.length - 1]
  return { out, closed, stopped: closed && last !== undefined && last.type === 'finish' && last.reason.kind === 'stop' }
}

const SP = ' '
const TAB = '\t'
const NL = '\n'
const CR = '\r'
const TICK = String.fromCharCode(96)
const ZW = String.fromCharCode(0x200b)
/** 把「字符 + 段长」序列展开成文本。 */
function runs(spec) { let s = ''; for (const [ch, n] of spec) s += ch.repeat(n); return s }
/** 没有周期的空白噪声：段长与字符都在变，任何不超过 256 的单元都重复不到阈值。 */
function irregularWhitespace(total) {
  const chars = [SP, TAB, NL, SP, CR, SP]
  const lens = [3, 1, 7, 2, 11, 1, 5, 9, 4, 1, 6, 2, 8, 1, 12, 3, 5, 1, 10, 2, 1, 14, 6, 1, 3, 9, 2, 7, 1, 4]
  let s = ''
  let i = 0
  while (s.length < total) { s += chars[i % chars.length].repeat(lens[i % lens.length]); i++ }
  return s.slice(0, total)
}
function dice(text, n) { const out = []; for (let i = 0; i < text.length; i += n) out.push(text.slice(i, i + n)); return out }
function toolChunks(name, pieces) {
  const chunks = [{ type: 'block-start', index: 0, blockType: 'tool-call' }]
  pieces.forEach((piece) => chunks.push({ type: 'tool-call-delta', index: 0, id: 'call_fork', name, argumentsDelta: piece }))
  return chunks.concat([
    { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'call_fork', name, arguments: '' } },
    { type: 'finish', reason: { kind: 'stop' } },
  ])
}
function blockChunks(kind, pieces) {
  const chunks = [{ type: 'block-start', index: 0, blockType: kind }]
  const key = kind === 'text' ? 'text-delta' : 'reasoning-delta'
  for (const piece of pieces) chunks.push({ type: key, index: 0, text: piece })
  return chunks.concat([
    { type: 'block-end', index: 0, block: { type: kind, text: '' } },
    { type: 'finish', reason: { kind: 'stop' } },
  ])
}
const keptArgs = (result) => { const end = result.out.find((chunk) => chunk.type === 'block-end'); return end === undefined ? -1 : end.block.arguments.length }

async function runSuite(label, plugin) {
  const { ctx, listeners } = fakeContext()
  plugin.apply(ctx)
  const listener = listeners['llm/stream']
  assert.strictEqual(typeof listener, 'function', label + '：应注册 llm/stream 监听器')
  // 动态入口不导出 __notify 钩子；它内联的是同一份 lib/engine.js（tools/build-host.mjs --check 保证一致），
  // 引擎级用例（7、8）对两个入口都用引擎导出的 createStreamGuard，走监听器的用例（1–6）才是各入口自己的路径。
  const guard = plugin.__notify !== undefined ? plugin.__notify.createStreamGuard : engine.createStreamGuard

  // 1. 没有周期的空白洪水（工具参数）→ 游程守卫截停
  {
    const flood = irregularWhitespace(320)
    assert.strictEqual(engine.isWhitespaceUnit(flood), true, '构造的洪水应全为不可见字符')
    const res = await collect(listener, toolChunks('run_code', ['{"code":"x=1;'].concat(dice(flood, 8))))
    assert.strictEqual(res.stopped, true, label + '：不规则空白洪水应被截停')
    const kept = keptArgs(res)
    assert.ok(kept >= 12 + 200 && kept < 12 + 200 + 8, '应在游程刚过 200 的那个增量末尾截停（按增量边界判定），实际保留 ' + kept)
  }
  // 2. 正文与思考通道同样生效
  {
    const flood = dice(irregularWhitespace(260), 7)
    assert.strictEqual((await collect(listener, blockChunks('text', ['说明：'].concat(flood)))).stopped, true, label + '：正文里的空白洪水应被截停')
    assert.strictEqual((await collect(listener, blockChunks('reasoning', flood))).stopped, true, label + '：思考里的空白洪水应被截停')
  }
  // 3. 零宽字符洪水（JS 的 \s 不包含 U+200B）：单独刷屏与「零宽 + 空格」交替都截停
  {
    assert.strictEqual(engine.isInvisible(ZW), true, 'U+200B 应计入不可见字符')
    assert.strictEqual((await collect(listener, blockChunks('text', dice('前言' + ZW.repeat(260), 9)))).stopped, true, label + '：零宽字符刷屏应被截停')
    assert.strictEqual((await collect(listener, toolChunks('run_code', ['{"description":"a'].concat(dice((ZW + SP).repeat(130), 11))))).stopped, true, label + '：零宽 + 空格交替应被截停')
  }
  // 4. 正常内容不截停：取本机正常内容里各类重复的最长记录，再略放宽
  {
    const legitTool = '{"code":"set -e\\n' +
      ('printf "' + SP.repeat(74) + 'a\\"\\n').repeat(6) +
      ('echo "' + '='.repeat(96) + '\\"\\n').repeat(3) +
      ('echo "' + '-'.repeat(96) + '\\"\\n').repeat(3) +
      Array.from({ length: 14 }, (_, i) => 'row' + i + ' ' + '0, '.repeat(12)).join('\\n') + '"}'
    assert.strictEqual((await collect(listener, toolChunks('bash', dice(legitTool, 5)))).stopped, false, label + '：合法脚本（缩进 / 等号 / 连字符 / 数值行）不应被截停')
    const legitText = TICK.repeat(3) + 'text\\n' + ('-' + SP.repeat(60) + '+\\n').repeat(9) + '=====\\n'.repeat(12) + TICK.repeat(3) + '\\n| a | b |\\n|---|---|\\n|---|---|\\n完成。'
    assert.strictEqual((await collect(listener, blockChunks('text', dice(legitText, 6)))).stopped, false, label + '：合法正文（缩进 / 分隔线 / 表格）不应被截停')
    const hexDump = Array.from({ length: 12 }, (_, i) => '00 00 00 00 00 00 00 00 00 00 00 00 00 00 0' + (i % 10) + '\\n').join('')
    assert.strictEqual((await collect(listener, blockChunks('reasoning', dice('解析字节：\\n' + hexDump, 5)))).stopped, false, label + '：十六进制转储的思考不应被截停')
    assert.strictEqual((await collect(listener, toolChunks('edit', ['{"old_string":"a', SP.repeat(60), TAB.repeat(61), '","new_string":"b"}']))).stopped, false, label + '：121 个连续空白不应被截停')
  }
  // 5. 本机历史上出现过的洪水形态（取自会话日志）：都在几百个字符内截停
  {
    const cases = [
      ['「121 空格 + 制表」循环', (runs([[SP, 121], [TAB, 1], [SP, 120], [TAB, 1], [SP, 9], [TAB, 1]])).repeat(40)],
      ['「64 空格 + 63 空格 + 两个制表」循环', runs([[SP, 64], [SP, 63], [TAB, 2]]).repeat(40)],
      ['「回车空格 ×40 + 12 空格」', (CR + SP).repeat(40) + SP.repeat(12) + (CR + SP).repeat(80)],
      ['「换行 + 179 空格 + 59 换行」', NL + SP.repeat(179) + NL.repeat(59) + SP.repeat(247)],
      ['纯空格 200', SP.repeat(200)],
    ]
    for (const [name, flood] of cases) {
      const res = await collect(listener, toolChunks('run_code', dice('{"description":"读取文件",', 12).concat(dice(flood, 4))))
      assert.strictEqual(res.stopped, true, label + '：' + name + ' 应被截停')
      const kept = keptArgs(res)
      assert.ok(kept <= 24 + 320, label + '：' + name + ' 应在约 320 个字符的洪水内截停，实际保留 ' + kept)
    }
  }
  // 6. 工具参数里的词语 / 标点复读；短打滑（自行恢复）不截停
  {
    const salads = [['now now now', ' now', 60], ['I/O I/O', ' I/O', 60], ['字母表', ' z a b c d e f g h i j k l m n o p q r s t u v w x y', 8], ['说明 规范 指南 手册', '说明 规范 指南 手册 ', 40], ['反引号分号', TICK + ';' + TICK + ';' + TICK + ';', 40]]
    for (const [name, unit, total] of salads) {
      const res = await collect(listener, toolChunks('run_code', dice('{"description":"' + unit.repeat(total) + '"}', 4)))
      assert.strictEqual(res.stopped, true, label + '：' + name + ' 复读应被截停')
    }
    assert.strictEqual((await collect(listener, toolChunks('run_code', dice('{"description":"a' + ' now'.repeat(13) + '","timeoutMs":1000}', 4)))).stopped, false, label + '：13 次短打滑不应被截停')
  }
  // 7. 关闭游程守卫（whitespaceRun=0）后，不规则空白洪水不再被截停
  {
    assert.strictEqual(typeof guard, 'function', label + '：应导出 createStreamGuard 测试钩子')
    const runtime = buildRuntime({ whitespaceRun: 0 })
    const chunks = toolChunks('run_code', dice('{"code":"', 1).concat(dice(irregularWhitespace(320), 160)))
    let seen = 0
    for await (const chunk of guard({ provider: 'test', model: 'm' }, runtime, {})((async function* () { for (const c of chunks) yield c })())) seen++
    assert.strictEqual(seen, chunks.length, label + '：whitespaceRun=0 时不应截停')
  }
  // 8. 决策卡片模式：混合空白的洪水也能自动截停（上游逻辑会把它判成「已恢复」）
  {
    const runtime = buildRuntime({ stopDecision: true, decisionTimeoutMs: 1000, localNoForcedStop: false })
    const chunks = toolChunks('run_code', dice(runs([[SP, 64], [SP, 63], [TAB, 2]]).repeat(60), 8))
    const realNow = Date.now
    let clock = 1700000000000
    Date.now = () => (clock += 60)
    let stages = 0
    let stop = null
    try {
      for await (const chunk of guard({ provider: 'test', model: 'm' }, runtime, {
        onThreshold: () => { stages += 1 },
        onStop: (hit, meta) => { stop = { decision: meta.decision, whitespace: hit.whitespace, guard: hit.guard } },
      })((async function* () { for (const c of chunks) yield c })())) { /* 收尾 chunk 由守卫自己补 */ }
    } finally { Date.now = realNow }
    assert.ok(stop !== null, label + '：决策卡片模式下混合空白洪水应自动截停')
    assert.strictEqual(stop.decision, 'auto', label + '：应是自动截停')
    assert.strictEqual(stop.whitespace, true, label + '：命中应标记为空白单元')
    assert.strictEqual(stages, 1, label + '：只应开一个决策阶段（不应反复判「已恢复」），实际 ' + stages)
  }
  ok(label + '：不规则空白洪水 / 正文与思考 / 零宽洪水 / 正常内容放行 / 历史洪水形态 / 复读与短打滑 / 守卫开关 / 决策卡片自动截停')
}

async function main() {
  console.log('dupguard fork 专属测试')
  assert.deepStrictEqual(Object.keys(engine.FORK_DEFAULTS).sort(), ['ignoredChars', 'maxUnitLength', 'monitorToolArguments', 'stopDecision', 'stripWhitespace', 'thresholdByLength', 'thresholdMode', 'whitespaceRun'])
  assert.strictEqual(engine.DEFAULT_CONFIG.thresholdMode, 'table')
  assert.strictEqual(engine.DEFAULT_CONFIG.stripWhitespace, false)
  assert.deepStrictEqual(engine.DEFAULT_CONFIG.ignoredChars, ['-', '|', '='])
  assert.strictEqual(engine.DEFAULT_CONFIG.monitorToolArguments, true)
  assert.strictEqual(engine.DEFAULT_CONFIG.stopDecision, false)
  assert.strictEqual(engine.DEFAULT_CONFIG.whitespaceRun, 200)
  assert.strictEqual(engine.DEFAULT_CONFIG.threshold, 10, '未覆盖的字段保持上游默认值')
  ok('默认值 = FORK_DEFAULTS（其余字段仍是上游默认值）')
  {
    const runtime = buildRuntime()
    assert.strictEqual(runtime.maxUnitLength, 256, '分段表末行决定最大单元长度')
    assert.strictEqual(runtime.detectionWindow, 5120, '派生检测窗口 256 × 5 × 代码倍数 4')
    const counts = runtime.thresholdPolicy.counts
    assert.deepStrictEqual([1, 2, 3, 4, 5, 6, 7, 8, 12, 13, 32, 33, 64, 65, 128, 129, 256].map((p) => counts[p]), [100, 51, 34, 26, 21, 18, 15, 14, 12, 10, 10, 8, 8, 6, 6, 5, 5])
    assert.strictEqual(runtime.whitespaceRun, 200)
    ok('分段表解析：1–8 字符约 100 字符重复量，之后 12 / 10 / 8 / 6 / 5 次；最大单元 256、窗口 5120')
  }
  const entries = [
    { label: 'dynamic (plugin/host.js)', load: () => new Function(hostCode)() },
    { label: 'npm (lib/index.js)', load: () => require(path.join(root, 'lib', 'index.js')) },
  ]
  for (const entry of entries) {
    console.log('· ' + entry.label)
    await runSuite(entry.label, entry.load())
  }
  // 9. 环境变量整体回到上游默认值（子进程里验证，避免污染本进程已加载的模块）
  {
    const script = 'const e = require(' + JSON.stringify(path.join(root, 'lib', 'engine.js')) + ');' +
      'process.stdout.write(JSON.stringify({ mode: e.DEFAULT_CONFIG.thresholdMode, ws: e.DEFAULT_CONFIG.whitespaceRun, strip: e.DEFAULT_CONFIG.stripWhitespace, tool: e.DEFAULT_CONFIG.monitorToolArguments, dec: e.DEFAULT_CONFIG.stopDecision, ign: e.DEFAULT_CONFIG.ignoredChars, fork: Object.keys(e.FORK_DEFAULTS).length }))'
    const child = spawnSync(process.execPath, ['-e', script], { env: Object.assign({}, process.env, { DSH_DUPGUARD_UPSTREAM_DEFAULTS: '1' }), encoding: 'utf8' })
    assert.strictEqual(child.status, 0, '子进程应成功退出：' + child.stderr)
    assert.deepStrictEqual(JSON.parse(child.stdout), { mode: 'simple', ws: 0, strip: true, tool: false, dec: true, ign: ['-', '|'], fork: 0 })
    ok('DSH_DUPGUARD_UPSTREAM_DEFAULTS=1：整体回到上游默认值（游程守卫关闭）')
  }
  console.log('\n全部通过：' + passed + ' 项（fork 专属）')
}

main().catch((error) => {
  console.error('测试失败：', error)
  process.exitCode = 1
})
