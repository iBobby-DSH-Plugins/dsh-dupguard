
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
const manifest = require('../package.json')
assert.strictEqual(manifest.dsh.client, undefined)
assert.strictEqual(manifest.exports['./client'], undefined)
assert.ok(!fs.existsSync(path.join(root, 'lib', 'client.js')))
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
  assert.deepStrictEqual(Object.keys(engine.FORK_DEFAULTS).sort(), ['autoContinueOnStop', 'ignoredChars', 'maxUnitLength', 'monitorToolArguments', 'notifyOnStop', 'stopDecision', 'stripWhitespace', 'thresholdByLength', 'thresholdMode', 'whitespaceRun'])
  assert.strictEqual(engine.DEFAULT_CONFIG.thresholdMode, 'table')
  assert.strictEqual(engine.DEFAULT_CONFIG.stripWhitespace, false)
  assert.deepStrictEqual(engine.DEFAULT_CONFIG.ignoredChars, ['-', '|', '='])
  assert.strictEqual(engine.DEFAULT_CONFIG.monitorToolArguments, true)
  assert.strictEqual(engine.DEFAULT_CONFIG.stopDecision, false)
  assert.strictEqual(engine.DEFAULT_CONFIG.notifyOnStop, false)
  assert.strictEqual(engine.DEFAULT_CONFIG.autoContinueOnStop, true)
  assert.strictEqual(engine.DEFAULT_CONFIG.whitespaceRun, 200)
  assert.strictEqual(engine.DEFAULT_CONFIG.threshold, 10, '未覆盖的字段保持上游默认值')
  ok('默认值 = FORK_DEFAULTS（含关闭弹窗与开启截停自动注入，其余字段仍是上游默认值）')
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
  // 9. 截停后自动注入：双模板格式（仅空格附带 .padStart / .padEnd；控制/零宽字符可见转义）
  {
    const rec = require(path.join(root, 'lib', 'recovery.js'))
    const spacePrompt = rec.buildRecoveryPrompt({ unit: ' ', count: 100, guard: 'repeat' }, { includeExamples: true })
    assert.ok(spacePrompt.startsWith('Stop repeating " "'), '空格命中应以 Stop repeating " " 开头')
    assert.ok(spacePrompt.includes("' '.repeat(n)"), '空格命中应含 repeat(n)')
    assert.ok(spacePrompt.includes('.padStart(width)') && spacePrompt.includes('.padEnd(width)'), '重复空格时应附带 .padStart / .padEnd')
    assert.ok(spacePrompt.includes(rec.TEMPLATE2_MARKER), '首次注入应包含模板 2 标题')
    assert.ok(spacePrompt.includes("const spaces = ' '.repeat(44);") && spacePrompt.includes('label.padEnd(32) + value.padStart(12)'), '模板 2 应包含示例 1')
    assert.ok(spacePrompt.includes("const block = ['line1', 'line2'].map((line) => indent + line).join('\\n');"), '模板 2 应包含示例 2')
    assert.ok(
      spacePrompt.includes('await tools.read({ file_path: p, offset: 120, limit: 15 })') &&
      spacePrompt.includes('r.lines[0]?.text.match') &&
      spacePrompt.includes('...r.lines.slice(1).map((l) => l.text)') &&
      spacePrompt.includes('await tools.edit({ file_path: p, old_string, new_string })'),
      '模板 2 应包含示例 3（read -> 复用缩进拼行 -> edit，避免双重缩进）',
    )

    const multiSpace = rec.buildShortRecoveryPrompt({ unit: '  ', count: 51, guard: 'repeat' })
    assert.ok(multiSpace.includes('.padStart(width)') && multiSpace.includes('.padEnd(width)'), '连续双空格也属于空格重复，应附带 .padStart / .padEnd')

    for (const [label, hit, expectedNeedle] of [
      ['制表符', { unit: '\t', count: 100, guard: 'repeat' }, "'\\t'.repeat(n)"],
      ['换行符', { unit: '\n', count: 100, guard: 'repeat' }, "'\\n'.repeat(n)"],
      ['零宽字符', { unit: ZW, count: 100, guard: 'repeat' }, "'\\u200b'.repeat(n)"],
      ['词语复读', { unit: ' now', count: 26, guard: 'repeat' }, "' now'.repeat(n)"],
      ['不规则游程（末尾制表符）', { unit: '\t', count: 200, guard: 'invisible-run' }, "'\\t'.repeat(n)"],
    ]) {
      const p = rec.buildShortRecoveryPrompt(hit)
      assert.ok(p.includes(expectedNeedle), label + ' 应含 ' + expectedNeedle + '，实际：' + p)
      assert.strictEqual(p.includes('.padStart'), false, label + ' 不得包含 .padStart')
      assert.strictEqual(p.includes('.padEnd'), false, label + ' 不得包含 .padEnd')
      assert.strictEqual(p.includes(ZW), false, label + ' 不得包含未转义的零宽字符')
    }

    const invSpace = rec.buildShortRecoveryPrompt({ unit: ' ', count: 200, guard: 'invisible-run' })
    assert.ok(invSpace.includes('whitespace/invisible characters') && invSpace.includes('.padStart(width)') && invSpace.includes('.padEnd(width)'), '末尾为空格的不规则游程应附带 .padStart / .padEnd')

    const longUnit = 'abcdef'.repeat(10)
    const longPrompt = rec.buildShortRecoveryPrompt({ unit: longUnit, count: 8, guard: 'repeat' })
    assert.ok(longPrompt.includes('...') && longPrompt.includes('unit.repeat(n)'), '超长重复单元应裁剪展示并回落 unit.repeat(n)')
    ok('自动注入模板：空格附带 .padStart/.padEnd，非空格不附带；不可见字符转义；模板 2 含 3 组完整示例')
  }

  // 10. 宿主集成：不弹弹窗 + 截停后自动注入 + 上下文压缩前后模板 2 切换 + 熔断/辅助调用/回退
  {
    const npmPlugin = require(path.join(root, 'lib', 'index.js'))
    const rec = npmPlugin.__recovery
    const sessionId = 'session-fork-auto-inject'
    const steered = []
    const followed = []
    let registeredRoute = null
    const eventListeners = {}
    let useSteer = true
    const hostCtx = {
      get() { return undefined },
      inject(keys, cb) {
        const list = Array.isArray(keys) ? keys : [keys]
        const svc = {
          effect(fn) { const d = typeof fn === 'function' ? fn() : undefined; return () => { if (typeof d === 'function') d() } },
          agents: {
            get: (id) => {
              if (id !== sessionId) return undefined
              return useSteer
                ? { id: sessionId, steer: (msg) => steered.push(msg), followup: (msg) => followed.push(msg) }
                : { id: sessionId, followup: (msg) => followed.push(msg) }
            },
          },
          webServer: {
            register(route) { registeredRoute = route; return () => {} },
          },
        }
        if (list.every((k) => svc[k] !== undefined)) cb(svc)
      },
      on(name, fn) {
        if (!eventListeners[name]) eventListeners[name] = []
        eventListeners[name].push(fn)
        return () => {}
      },
      effect(fn) { const d = typeof fn === 'function' ? fn() : undefined; return () => { if (typeof d === 'function') d() } },
    }
    const emitHostEvent = (name, ...args) => {
      for (const fn of eventListeners[name] || []) fn(...args)
    }
    npmPlugin.apply(hostCtx, {})
    const streamListener = eventListeners['llm/stream'][0]
    assert.ok(typeof streamListener === 'function', '应注册 llm/stream')
    assert.ok(registeredRoute !== null, '应保留宿主日志路由')

    const runStream = async (chunks, opts) => {
      let closed = false
      let idx = 0
      const it = {
        [Symbol.asyncIterator]() { return it },
        next() { return idx < chunks.length ? Promise.resolve({ value: chunks[idx++], done: false }) : Promise.resolve({ value: undefined, done: true }) },
        return() { closed = true; return Promise.resolve({ value: undefined, done: true }) },
      }
      const out = []
      for await (const c of streamListener(Object.assign({ provider: 'openai-codex', model: 'gpt-6.2-sol', sessionId }, opts || {}), () => it)) out.push(c)
      return { out, closed }
    }
    const runClean = () => runStream(blockChunks('text', ['正常回复，没有重复。']))
    const fetchNotices = async () => {
      const req = { method: 'GET', url: '/dsh-dupguard/notifications', headers: { host: '127.0.0.1:3080' }, async *[Symbol.asyncIterator]() {} }
      const res = { status: null, body: '', writeHead(s) { this.status = s }, end(b) { this.body = String(b || '') } }
      await registeredRoute.handler(req, res, { principal: { kind: 'owner' } })
      return JSON.parse(res.body).items
    }

    // 第 1 次重复（空格 ×100）：直接截停、不弹弹窗、注入模板 1 + 模板 2
    const r1 = await runStream(toolChunks('run_code', ['{"code":"a'].concat(dice(SP.repeat(120), 5))))
    assert.strictEqual(r1.closed, true, '第 1 次重复应截停上游')
    assert.deepStrictEqual(await fetchNotices(), [], '自动注入模式下不得入队弹窗通知')
    assert.strictEqual(steered.length, 1, '第 1 次重复应通过 agent.steer 注入 1 条消息')
    assert.strictEqual(followed.length, 0, '支持 steer 时优先使用 steer 而非 followup')
    assert.deepStrictEqual(steered[0].source, { kind: 'dupguard', form: 'instructions' })
    const msg1 = steered[0].content[0].text
    assert.ok(msg1.startsWith('Stop repeating " "'), '第 1 次应含模板 1（空格）')
    assert.ok(msg1.includes('.padStart(width)') && msg1.includes('.padEnd(width)'), '空格重复应含 padStart/padEnd')
    assert.ok(msg1.includes(rec.TEMPLATE2_MARKER), '同一上下文首次重复应附带模板 2 完整示例')

    // 一次正常流完成：清零连续熔断，但不重置模板 2 标记
    await runClean()

    // 第 2 次重复（制表符 ×100，未压缩上下文）：只注模板 1，不注模板 2，且不含 padStart/padEnd
    const r2 = await runStream(toolChunks('run_code', ['{"code":"b'].concat(dice(TAB.repeat(120), 5))))
    assert.strictEqual(r2.closed, true)
    assert.strictEqual(steered.length, 2, '第 2 次重复应再次注入')
    const msg2 = steered[1].content[0].text
    assert.ok(msg2.startsWith('Stop repeating "\\t"'), '第 2 次应含模板 1（制表符）')
    assert.strictEqual(msg2.includes(rec.TEMPLATE2_MARKER), false, '压缩上下文前再次重复不得自动注入模板 2')
    assert.strictEqual(msg2.includes('.padStart'), false, '非空格重复不得含 .padStart')

    // 压缩失败（compaction/end 带 error）：不应重置模板 2
    await runClean()
    emitHostEvent('session/event', { id: sessionId }, { type: 'compaction/end', data: { compactionId: 'c-fail', error: 'summary failed' } })
    await runStream(toolChunks('run_code', ['{"code":"c'].concat(dice(TAB.repeat(120), 5))))
    assert.strictEqual(steered.length, 3)
    assert.strictEqual(steered[2].content[0].text.includes(rec.TEMPLATE2_MARKER), false, '失败的压缩不得触发模板 2 重注')

    // 上下文压缩成功（compaction/end 无 error）：重置后再次触发重复应重新注入模板 2
    emitHostEvent('session/event', { id: sessionId }, { type: 'compaction/end', data: { compactionId: 'c-ok' } })
    await runStream(toolChunks('run_code', ['{"code":"d'].concat(dice(SP.repeat(120), 5))))
    assert.strictEqual(steered.length, 4)
    assert.ok(steered[3].content[0].text.includes(rec.TEMPLATE2_MARKER), '压缩上下文后首次重复应重新注入模板 2')

    // 压缩后同上下文第 2 次重复：再次只注模板 1
    await runClean()
    await runStream(toolChunks('run_code', ['{"code":"e'].concat(dice(SP.repeat(120), 5))))
    assert.strictEqual(steered.length, 5)
    assert.strictEqual(steered[4].content[0].text.includes(rec.TEMPLATE2_MARKER), false, '压缩后再次重复应仅注模板 1')

    // 自定义替换型压缩（user/message surfaceOp.op === 'replace'）：同样重置模板 2
    await runClean()
    emitHostEvent('session/event', { id: sessionId }, { type: 'user/message', surfaceOp: { op: 'replace', startSeq: 1, endSeq: 8 }, data: { id: 'compact-1', role: 'user', content: [] } })
    await runStream(toolChunks('run_code', ['{"code":"f'].concat(dice(TAB.repeat(120), 5))))
    assert.strictEqual(steered.length, 6)
    assert.ok(steered[5].content[0].text.includes(rec.TEMPLATE2_MARKER), 'surface replacement 压缩后应重新注入模板 2')

    // 辅助调用（purpose='compaction'）与已取消轮次（signal.aborted）：仍截停但不注入
    await runClean()
    const auxRes = await runStream(blockChunks('text', ['摘要：'].concat(dice(SP.repeat(120), 5))), { purpose: 'compaction' })
    assert.strictEqual(auxRes.closed, true, '辅助调用出现重复仍应截停')
    assert.strictEqual(steered.length, 6, '辅助调用不得向会话注入纠正消息')
    const abortRes = await runStream(blockChunks('text', ['回答：'].concat(dice(SP.repeat(120), 5))), { signal: { aborted: true } })
    assert.strictEqual(abortRes.closed, true)
    assert.strictEqual(steered.length, 6, '已取消的轮次不得自动注入')

    // 无 steer 时回退 agent.followup
    useSteer = false
    await runStream(toolChunks('run_code', ['{"code":"g'].concat(dice(SP.repeat(120), 5))))
    assert.strictEqual(followed.length, 1, '无 agent.steer 时应回退到 agent.followup')
    assert.deepStrictEqual(followed[0].source, steered[0].source)
    useSteer = true

    // 连续截停熔断：连续 3 次截停注入 3 次，第 4 次跳过；新人工消息或正常流后恢复
    await runClean()
    const beforeBurst = steered.length
    for (let k = 0; k < 4; k++) {
      await runStream(toolChunks('run_code', ['{"code":"burst'].concat(dice(TAB.repeat(120), 5))))
      emitHostEvent('session/event', { id: sessionId }, { type: 'user/message', surfaceOp: 'append', data: steered.at(-1) })
    }
    assert.strictEqual(steered.length - beforeBurst, rec.DEFAULT_MAX_CONSECUTIVE_INJECTS, '连续截停达到上限后应停止自动注入')
    emitHostEvent('session/event', { id: sessionId }, { type: 'user/message', surfaceOp: 'append', data: { id: 'human-1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '继续' }] } })
    await runStream(toolChunks('run_code', ['{"code":"after-human'].concat(dice(TAB.repeat(120), 5))))
    assert.strictEqual(steered.length - beforeBurst, rec.DEFAULT_MAX_CONSECUTIVE_INJECTS + 1, '新人工消息应重置连续熔断')

    // 重启/恢复会话：无内存状态时回查 options.messages 判断是否已含模板 2
    emitHostEvent('session/disposed', { id: sessionId })
    await runStream(toolChunks('run_code', ['{"code":"resumed'].concat(dice(SP.repeat(120), 5))), {
      messages: [{ role: 'user', content: [{ type: 'text', text: rec.RECOVERY_EXAMPLES_TEMPLATE }] }],
    })
    assert.strictEqual(steered[steered.length - 1].content[0].text.includes(rec.TEMPLATE2_MARKER), false, '重启后若当前上下文已有模板 2，不应重复注入')

    // 即使旧配置残留 notifyOnStop=true & stopDecision=true，只要 autoContinueOnStop=true 仍不弹弹窗不进决策
    const staleEvents = {}
    const staleSteered = []
    let staleRoute = null
    let presentation
    const staleCtx = {
      get() { return undefined },
      inject(keys, cb) {
        const list = Array.isArray(keys) ? keys : [keys]
        const svc = {
          effect(fn) { const d = typeof fn === 'function' ? fn() : undefined; return () => { if (typeof d === 'function') d() } },
          agents: { get: (id) => (id === 's-stale' ? { id: 's-stale', steer: (m) => staleSteered.push(m) } : undefined) },
          webServer: { register(route) { staleRoute = route; return () => {} } },
          settings: { configure(value) { presentation = value; return () => {} } },
        }
        if (list.every((k) => svc[k] !== undefined)) cb(svc)
      },
      on(name, fn) { staleEvents[name] = fn; return () => {} },
      effect(fn) { const d = typeof fn === 'function' ? fn() : undefined; return () => { if (typeof d === 'function') d() } },
    }
    npmPlugin.apply(staleCtx, { notifyOnStop: true, stopDecision: true, autoContinueOnStop: true })
    assert.deepStrictEqual(presentation, { auto: false })
    const staleChunks = toolChunks('run_code', ['{"code":"x'].concat(dice(SP.repeat(120), 5)))
    let si = 0
    const sIt = { [Symbol.asyncIterator]() { return sIt }, next() { return si < staleChunks.length ? Promise.resolve({ value: staleChunks[si++], done: false }) : Promise.resolve({ value: undefined, done: true }) }, return() { return Promise.resolve({ value: undefined, done: true }) } }
    for await (const _c of staleEvents['llm/stream']({ provider: 'openai-codex', model: 'm', sessionId: 's-stale' }, () => sIt)) void _c
    assert.strictEqual(staleSteered.length, 1, 'autoContinueOnStop=true 时即使旧配置含 notifyOnStop/stopDecision 仍直接截停并自动注入')
    const sReq = { method: 'GET', url: '/dsh-dupguard/notifications', headers: { host: '127.0.0.1:3080' }, async *[Symbol.asyncIterator]() {} }
    const sRes = { status: null, body: '', writeHead(s) { this.status = s }, end(b) { this.body = String(b || '') } }
    await staleRoute.handler(sReq, sRes, { principal: { kind: 'owner' } })
    assert.deepStrictEqual(JSON.parse(sRes.body).items, [], '旧配置残留 notifyOnStop/stopDecision 时也不得产生弹窗通知')
    ok('宿主自动注入全链路：无弹窗 / steer 注入 / 压缩前后模板 2 切换 / 重启复原 / 辅助调用跳过 / 熔断')
  }

  // 11. 环境变量整体回到上游默认值（子进程里验证，避免污染本进程已加载的模块）
  {
    const script = 'const e = require(' + JSON.stringify(path.join(root, 'lib', 'engine.js')) + ');' +
      'process.stdout.write(JSON.stringify({ mode: e.DEFAULT_CONFIG.thresholdMode, ws: e.DEFAULT_CONFIG.whitespaceRun, strip: e.DEFAULT_CONFIG.stripWhitespace, tool: e.DEFAULT_CONFIG.monitorToolArguments, dec: e.DEFAULT_CONFIG.stopDecision, notify: e.DEFAULT_CONFIG.notifyOnStop, autoInject: e.DEFAULT_CONFIG.autoContinueOnStop, ign: e.DEFAULT_CONFIG.ignoredChars, fork: Object.keys(e.FORK_DEFAULTS).length }))'
    const child = spawnSync(process.execPath, ['-e', script], { env: Object.assign({}, process.env, { DSH_DUPGUARD_UPSTREAM_DEFAULTS: '1' }), encoding: 'utf8' })
    assert.strictEqual(child.status, 0, '子进程应成功退出：' + child.stderr)
    assert.deepStrictEqual(JSON.parse(child.stdout), { mode: 'simple', ws: 0, strip: true, tool: false, dec: true, notify: true, autoInject: false, ign: ['-', '|'], fork: 0 })
    ok('DSH_DUPGUARD_UPSTREAM_DEFAULTS=1：整体回到上游默认值（游程守卫与自动注入均关闭）')
  }
  console.log('\n全部通过：' + passed + ' 项（fork 专属）')
}

main().catch((error) => {
  console.error('测试失败：', error)
  process.exitCode = 1
})
