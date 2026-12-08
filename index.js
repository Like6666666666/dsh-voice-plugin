import { startUpdateCheck } from './update.js'
/**
 * dsh-voice-plugin — DSH bundle 入口
 *
 * 职责很薄：在宿主里注册一个 `voice` 服务，暴露分句能力与默认语音参数，
 * 让别的插件 / 工具直接复用（浏览器端的朗读与音效仍由
 * dsh-voice-plugin.js + deepseek-harness-voice-plugin.html 负责）。
 */

export const name = 'dsh-voice-plugin'

export const inject = []

const DEFAULTS = {
  rate: 1.02,
  pitch: 1.0,
  volume: 0.92,
  gapMs: 0,
  lang: 'zh-CN',
  mossPreset: { rate: 0.84, pitch: 0.72, gapMs: 620 },
  sfxEvents: ['boot', 'think', 'replyStart', 'replyEnd', 'success', 'error', 'interrupt'],
}

const PUNCT = /[。！？!?；;\n]/
const SOFT_LIMIT = 56

function splitSentences(text, skipCode = true) {
  if (typeof text !== 'string' || !text) return []
  let src = text
  if (skipCode) src = src.replace(/```[\s\S]*?```/g, ' ')
  const out = []
  let buf = ''
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    buf += ch
    const next = src[i + 1]
    // 小数点、版本号、英文缩写里的标点不切
    const isDecimal = ch === '.' && /\d/.test(src[i - 1] || '') && /\d/.test(next || '')
    if (!isDecimal && PUNCT.test(ch)) {
      const trimmed = buf.trim()
      if (trimmed) out.push(trimmed)
      buf = ''
      continue
    }
    if (buf.length >= SOFT_LIMIT) {
      const cut = buf.lastIndexOf('，') > 20 ? buf.lastIndexOf('，') : buf.length
      const head = buf.slice(0, cut).trim()
      if (head) out.push(head)
      buf = buf.slice(cut)
    }
  }
  const tail = buf.trim()
  if (tail) out.push(tail)
  return out
}

export function apply(ctx, config = {}) {
  startUpdateCheck()
  const api = {
    version: '1.1.0',
    splitSentences,
    defaults: { ...DEFAULTS, ...config },
    mossPreset: { ...DEFAULTS.mossPreset, ...(config.mossPreset || {}) },
    events: DEFAULTS.sfxEvents.slice(),
  }

  try {
    if (ctx && typeof ctx.provide === 'function') ctx.provide('voice')
    if (ctx && typeof ctx.set === 'function') ctx.set('voice', api)
  } catch (err) {
    // 宿主 API 变化时不让装载失败
    if (ctx && ctx.logger && ctx.logger.warn) ctx.logger.warn('voice service register skipped:', err)
  }

  return api
}

export default { name, inject, apply }
