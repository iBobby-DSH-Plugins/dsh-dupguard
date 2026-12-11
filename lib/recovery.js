'use strict'

// ============================================================================
// dupguard 截停后自动注入纠正提示（双模板 + 上下文压缩感知）
//
// 流程：
//   1. 检测到重复 → 立即截停流（不弹浮层通知）；
//   2. 自动向当前会话的下一步（优先 agent.steer，兼容回退 agent.followup）注入用户消息：
//      - 模板 1（短指令）：每次截停都注入，点名重复单元并给出 JS 构造方式
//        （仅在重复空格时附带 .padStart(width) / .padEnd(width)）；
//      - 模板 2（完整示例）：同一上下文内首次触发截停时一并注入；上下文压缩前
//        再次截停不再重复附带，压缩后再触发截停会重新附带。
//   3. 连续截停熔断（默认最多连续 3 次）+ 跳过辅助请求（compaction / title 等）
//      与已取消的轮次，避免损坏模型或 mock 陷入死循环。
// ============================================================================

const { normalizeSessionId } = require('./session-state')

const MAX_TRACKED_SESSIONS = 512
const MAX_TRACKED_INJECTED_IDS = 16
const MAX_DISPLAY_CODE_POINTS = 40
const MAX_INLINE_REPEAT_CODE_POINTS = 24
const DEFAULT_MAX_CONSECUTIVE_INJECTS = 3

/** 模板 2 的稳定首行标记：用于在重启/恢复会话后检测当前未压缩上下文里是否已有完整示例。 */
const TEMPLATE2_MARKER = 'Examples for avoiding long literal whitespace or repetitions inside `run_code`:'

/** 模板 2：完整 PTC JS/TS 示例（3 种常见场景）。 */
const RECOVERY_EXAMPLES_TEMPLATE = [
  TEMPLATE2_MARKER,
  '',
  '1. Fixed-length repeated characters or padded alignment:',
  '```ts',
  "const spaces = ' '.repeat(44);",
  'const padded = label.padEnd(32) + value.padStart(12);',
  '```',
  '',
  '2. Multi-line blocks with uniform indentation:',
  '```ts',
  "const indent = ' '.repeat(44);",
  "const block = ['line1', 'line2'].map((line) => indent + line).join('\\n');",
  '```',
  '',
  '3. Editing existing files by reusing original lines and indentation from `tools.read`:',
  '```ts',
  'const r = await tools.read({ file_path: p, offset: 120, limit: 15 });',
  "const old_string = r.lines.map((l) => l.text).join('\\n');",
  "const indent = r.lines[0]?.text.match(/^\\s*/)?.[0] ?? '';",
  "const new_string = [`${indent}${firstLine}`, ...r.lines.slice(1).map((l) => l.text)].join('\\n');",
  'await tools.edit({ file_path: p, old_string, new_string });',
  '```',
].join('\n')

/** Unicode 格式字符（零宽空格、BOM、方向控制等）；复用与 engine.js 一致的集合。 */
const FORMAT_CHAR_RE = /^\p{Cf}$/u

/** 仅由 ASCII 空格组成的重复单元（用于决定是否附带 .padStart / .padEnd）。 */
function isSpaceUnit(unit) {
  return typeof unit === 'string' && unit.length > 0 && /^ +$/.test(unit)
}

/** 将控制字符、非空格空白与格式字符转成可见转义，避免注入内容中出现不可见字符。 */
function escapeVisibleChar(ch) {
  if (ch === '\\') return '\\\\'
  if (ch === '\t') return '\\t'
  if (ch === '\n') return '\\n'
  if (ch === '\r') return '\\r'
  if (ch === '\0') return '\\0'
  if (ch === ' ') return ' '
  const cp = ch.codePointAt(0)
  const needsUnicodeEscape =
    cp < 0x20 ||
    (cp >= 0x7f && cp <= 0x9f) ||
    cp === 0x00a0 ||
    /\s/.test(ch) ||
    FORMAT_CHAR_RE.test(ch)
  if (!needsUnicodeEscape) return ch
  if (cp <= 0xffff) return '\\u' + cp.toString(16).padStart(4, '0')
  return '\\u{' + cp.toString(16) + '}'
}

/** 构造双引号包裹的可见展示串（超长按码点裁剪，避免把大段复读重新塞进上下文）。 */
function formatQuotedDouble(unit, maxCodePoints) {
  const limit = Number.isSafeInteger(maxCodePoints) && maxCodePoints > 0 ? maxCodePoints : MAX_DISPLAY_CODE_POINTS
  const chars = [...String(unit === undefined || unit === null ? '' : unit)]
  const clipped = chars.length > limit
  const slice = clipped ? chars.slice(0, limit) : chars
  let out = ''
  for (const ch of slice) {
    out += ch === '"' ? '\\"' : escapeVisibleChar(ch)
  }
  if (clipped) out += '...'
  return '"' + out + '"'
}

/** 构造合法的 JS 单引号字符串字面量（用于 `'...'.repeat(n)` 提示）。 */
function toJsSingleQuoted(unit) {
  let out = ''
  for (const ch of [...String(unit === undefined || unit === null ? '' : unit)]) {
    out += ch === "'" ? "\\'" : escapeVisibleChar(ch)
  }
  return "'" + out + "'"
}

/**
 * 构造模板 1（短指令，每次命中截停都注入）。
 * - 重复单元为空格时，附带 `.padStart(width)` / `.padEnd(width)`；
 * - 其余字符/片段只提示 `.repeat(n)` 与复用 `tools.read`，不附带 padStart / padEnd；
 * - 无周期不可见字符游程命中时明确指出是连续空白/不可见字符。
 */
function buildShortRecoveryPrompt(hit) {
  const info = hit !== undefined && hit !== null && typeof hit === 'object' ? hit : {}
  const unit = typeof info.unit === 'string' ? info.unit : ''
  const count = Number.isSafeInteger(info.count) && info.count > 0 ? info.count : null
  const isInvisibleRun = info.guard === 'invisible-run'
  const spaceRepeat = isSpaceUnit(unit)
  const displayUnit = formatQuotedDouble(unit)
  const unitLen = [...unit].length
  const repeatExpr = unitLen > 0 && unitLen <= MAX_INLINE_REPEAT_CODE_POINTS
    ? toJsSingleQuoted(unit) + '.repeat(n)'
    : 'unit.repeat(n)'

  let line1
  if (isInvisibleRun) {
    const countPart = count === null ? '' : ' after ' + String(count) + ' consecutive invisible characters'
    const endPart = unit.length > 0 ? ', ending with ' + displayUnit : ''
    line1 = 'Stop repeating whitespace/invisible characters (output was truncated' + countPart + endPart + ').'
  } else {
    const countPart = count === null ? '' : ' (output was truncated after ' + String(count) + ' consecutive repetitions)'
    line1 = 'Stop repeating ' + displayUnit + countPart + '.'
  }

  const line2 = spaceRepeat
    ? 'If you need long runs of spaces inside `run_code`, generate them programmatically in JavaScript using `' + repeatExpr + '`, `.padStart(width)`, or `.padEnd(width)` (or reuse existing lines/indentation from `tools.read`) instead of writing literal spaces; otherwise continue cleanly from where you left off without repeating.'
    : 'If you genuinely need repeated characters or text inside `run_code`, generate them programmatically in JavaScript using `' + repeatExpr + '` (or reuse existing lines/indentation from `tools.read`) instead of writing literal repetitions; otherwise continue cleanly from where you left off without repeating.'

  return line1 + '\n' + line2
}

/** 组合最终注入文本：每次含模板 1；当前上下文首次命中（或压缩后首次命中）附带模板 2。 */
function buildRecoveryPrompt(hit, opts) {
  const includeExamples = opts !== undefined && opts !== null && opts.includeExamples === true
  const shortPrompt = buildShortRecoveryPrompt(hit)
  return includeExamples ? shortPrompt + '\n\n' + RECOVERY_EXAMPLES_TEMPLATE : shortPrompt
}

/** 检测请求体里的当前可见上下文消息是否已经包含模板 2（用于宿主重启/恢复会话后的状态复原）。 */
function messagesContainTemplate2(messages) {
  if (!Array.isArray(messages)) return false
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]
    if (msg === null || typeof msg !== 'object' || msg.role !== 'user') continue
    if (typeof msg.content === 'string') {
      if (msg.content.indexOf(TEMPLATE2_MARKER) !== -1) return true
      continue
    }
    if (!Array.isArray(msg.content)) continue
    for (const block of msg.content) {
      if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
        if (block.text.indexOf(TEMPLATE2_MARKER) !== -1) return true
      }
    }
  }
  return false
}

/** 区分辅助模型调用（压缩摘要 / 标题生成 / 思维链翻译等）与主会话生成步。 */
function isAuxiliaryRequest(options) {
  return options !== undefined && options !== null && typeof options.purpose === 'string' && options.purpose.trim() !== ''
}

/**
 * 每会话上下文恢复状态跟踪器：
 * - examplesInjected：当前未压缩上下文内是否已经注入过模板 2；
 * - consecutiveInjects：连续截停并自动注入的次数（任意一次正常流结束或新人工消息归零）；
 * - injectedIds：本插件注入的用户消息 id，用于避免把自己注入的消息当成新人工消息。
 */
function createRecoveryTracker(options) {
  const opts = options !== undefined && options !== null ? options : {}
  const maxSessions = Number.isSafeInteger(opts.maxSessions) && opts.maxSessions > 0 ? opts.maxSessions : MAX_TRACKED_SESSIONS
  const maxConsecutiveInjects = Number.isSafeInteger(opts.maxConsecutiveInjects) && opts.maxConsecutiveInjects >= 0
    ? opts.maxConsecutiveInjects
    : DEFAULT_MAX_CONSECUTIVE_INJECTS
  /** @type {Map<string, { examplesInjected: boolean, consecutiveInjects: number, injectedIds: string[] }>} */
  const entries = new Map()

  const ensure = (sessionId) => {
    let entry = entries.get(sessionId)
    if (entry === undefined) {
      if (entries.size >= maxSessions) {
        const oldest = entries.keys().next()
        if (!oldest.done) entries.delete(oldest.value)
      }
      entry = { examplesInjected: false, consecutiveInjects: 0, injectedIds: [] }
      entries.set(sessionId, entry)
    }
    return entry
  }

  return {
    /** 本次是否应附带模板 2（首次或压缩后为 true；同上下文再次触发为 false）。 */
    shouldIncludeExamples(sessionId, streamOptions) {
      const id = normalizeSessionId(sessionId)
      if (id === null) return false
      const existing = entries.get(id)
      if (existing !== undefined) return existing.examplesInjected !== true
      // 内存尚无记录（例如宿主重启/恢复会话）：回查本次请求可见消息中是否已有未压缩掉的模板 2。
      const msgs = streamOptions !== undefined && streamOptions !== null ? streamOptions.messages : undefined
      if (messagesContainTemplate2(msgs)) {
        const seeded = ensure(id)
        seeded.examplesInjected = true
        return false
      }
      return true
    },

    /** 是否仍允许自动注入（防止损坏模型或固定复读桩无限循环）。 */
    canInject(sessionId) {
      if (maxConsecutiveInjects === 0) return false
      const id = normalizeSessionId(sessionId)
      if (id === null) return false
      const existing = entries.get(id)
      return existing === undefined || existing.consecutiveInjects < maxConsecutiveInjects
    },

    /** 在消息真正投递成功后记账。 */
    recordInjected(sessionId, meta) {
      const id = normalizeSessionId(sessionId)
      if (id === null) return
      const entry = ensure(id)
      entry.consecutiveInjects += 1
      if (meta !== undefined && meta !== null && meta.includedExamples === true) {
        entry.examplesInjected = true
      }
      if (meta !== undefined && meta !== null && typeof meta.messageId === 'string' && meta.messageId !== '') {
        entry.injectedIds.push(meta.messageId)
        if (entry.injectedIds.length > MAX_TRACKED_INJECTED_IDS) entry.injectedIds.shift()
      }
    },

    /** 一次正常未截停的主会话流结束：清零连续熔断计数（不影响 examplesInjected）。 */
    noteCleanStream(sessionId) {
      const id = normalizeSessionId(sessionId)
      if (id === null) return
      const existing = entries.get(id)
      if (existing !== undefined) existing.consecutiveInjects = 0
    },

    /**
     * 监听 DSH session/event：
     * - compaction/end（无 error）：上下文已压缩 → 重置 examplesInjected 与熔断计数；
     * - 替换型 user/message（surfaceOp.op === 'replace'）：兜底自定义压缩后端 → 重置 examplesInjected；
     * - 正常人工 user/message（非本插件注入）：清零连续熔断计数。
     */
    onSessionEvent(session, event) {
      if (session === undefined || session === null || event === undefined || event === null) return
      const id = normalizeSessionId(session.id)
      if (id === null) return
      if (event.type === 'compaction/end') {
        const err = event.data !== undefined && event.data !== null ? event.data.error : undefined
        if (err === undefined || err === null) {
          const entry = ensure(id)
          entry.examplesInjected = false
          entry.consecutiveInjects = 0
        }
        return
      }
      if (event.type === 'user/message') {
        const op = event.surfaceOp
        const isReplacement = op !== undefined && op !== null && op !== 'append'
        if (isReplacement) {
          const entry = ensure(id)
          entry.examplesInjected = false
          return
        }
        const existing = entries.get(id)
        if (existing === undefined) return
        const msgId = event.data !== undefined && event.data !== null && typeof event.data.id === 'string' ? event.data.id : null
        const sourceKind = event.data !== undefined && event.data !== null && event.data.source !== undefined && event.data.source !== null
          ? event.data.source.kind
          : null
        if (sourceKind === 'user' && (msgId === null || existing.injectedIds.indexOf(msgId) === -1)) {
          existing.consecutiveInjects = 0
        }
      }
    },

    /** 会话卸载时清理内存状态。 */
    onSessionDisposed(session) {
      if (session === undefined || session === null) return
      const id = normalizeSessionId(session.id)
      if (id !== null) entries.delete(id)
    },

    /** 只读快照（诊断与测试用）。 */
    inspect(sessionId) {
      const id = normalizeSessionId(sessionId)
      if (id === null) return null
      const entry = entries.get(id)
      return entry === undefined
        ? null
        : { examplesInjected: entry.examplesInjected, consecutiveInjects: entry.consecutiveInjects }
    },

    clear() {
      entries.clear()
    },
  }
}

/**
 * 向被截停的会话自动注入纠正消息。
 * - 跳过辅助请求（options.purpose 非空）与已取消的轮次（options.signal.aborted）；
 * - 优先使用 agent.steer（进入 next-step，无论当前是工具调用步还是纯文本步都能在紧接着的下一次模型调用生效）；
 * - 旧版宿主无 steer 时回退 agent.followup。
 */
function deliverAutoRecovery(services, streamOptions, text, buildUserMessage) {
  if (isAuxiliaryRequest(streamOptions)) {
    return { ok: false, reason: 'auxiliary-call', message: '辅助调用（purpose=' + String(streamOptions.purpose) + '）不自动注入会话' }
  }
  if (streamOptions !== undefined && streamOptions !== null && streamOptions.signal !== undefined && streamOptions.signal !== null && streamOptions.signal.aborted === true) {
    return { ok: false, reason: 'aborted', message: '当前轮次已取消，跳过自动注入' }
  }
  const rawSessionId = streamOptions !== undefined && streamOptions !== null && streamOptions.sessionId !== undefined && streamOptions.sessionId !== null
    ? String(streamOptions.sessionId)
    : null
  const sessionId = normalizeSessionId(rawSessionId)
  if (sessionId === null) {
    return { ok: false, reason: 'no-session', message: '本次截停缺少合法 sessionId，无法自动注入' }
  }
  const source = services === undefined || services === null ? {} : services
  const agents = source.agents
  if (agents === undefined || agents === null || typeof agents.get !== 'function') {
    return { ok: false, reason: 'no-agents-service', message: '宿主没有 agents 服务，无法自动注入' }
  }
  const agent = agents.get(sessionId)
  if (agent === undefined || agent === null) {
    return { ok: false, reason: 'session-not-live', message: '会话已不在运行，无法自动注入' }
  }
  const built = buildUserMessage(text)
  if (typeof agent.steer === 'function') {
    agent.steer(built.message)
    return { ok: true, reason: 'sent', method: 'steer', via: built.via, messageId: built.message.id }
  }
  if (typeof agent.followup === 'function') {
    agent.followup(built.message)
    return { ok: true, reason: 'sent', method: 'followup', via: built.via, messageId: built.message.id }
  }
  return { ok: false, reason: 'no-delivery-method', message: '该 agent 不支持 steer / followup 注入' }
}

module.exports = {
  TEMPLATE2_MARKER,
  RECOVERY_EXAMPLES_TEMPLATE,
  DEFAULT_MAX_CONSECUTIVE_INJECTS,
  isSpaceUnit,
  escapeVisibleChar,
  formatQuotedDouble,
  toJsSingleQuoted,
  buildShortRecoveryPrompt,
  buildRecoveryPrompt,
  messagesContainTemplate2,
  isAuxiliaryRequest,
  createRecoveryTracker,
  deliverAutoRecovery,
}
