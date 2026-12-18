// Optional settings kept on this machine, outside the plugin: BOT_METRICS_CONFIG, else
// $XDG_CONFIG_HOME/orca-bot-metrics/config.json, else ~/.config/orca-bot-metrics/config.json. A missing or broken
// file means no settings: the plugin then works as before (tokens only, bot folders only).
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

/** US$ per million tokens: [input, output, cache read]. A 5-minute cache write is billed at 1.25 × input, a 1-hour one at 2 ×. */
export type Price = [number, number, number]
export type Config = {
  /** Prices keyed by a part of the model name (`"opus"`, `"sonnet-4"`); the longest key found in the name wins. */
  prices?: Record<string, Price>
  /** Display names by bot folder. */
  botNames?: Record<string, string>
  /** Also count Claude Code sessions outside the bots' folders (workers in workspaces, your own sessions). */
  includeOtherSessions?: boolean
}

export function configFile(): string {
  if (process.env.BOT_METRICS_CONFIG) return process.env.BOT_METRICS_CONFIG
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config')
  return path.join(base, 'orca-bot-metrics', 'config.json')
}

let cached: { file: string; mtime: number; config: Config } | null = null
/** The settings, read again only when the file changes. */
export function config(): Config {
  const file = configFile()
  let mtime = -1
  try {
    mtime = fs.statSync(file).mtimeMs
  } catch {
    /* no file */
  }
  if (cached && cached.file === file && cached.mtime === mtime) return cached.config
  let c: Config = {}
  if (mtime >= 0) {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (raw && typeof raw === 'object') c = clean(raw)
    } catch {
      /* broken file: no settings */
    }
  }
  cached = { file, mtime, config: c }
  return c
}

function clean(raw: any): Config {
  const c: Config = {}
  if (raw.prices && typeof raw.prices === 'object') {
    const p: Record<string, Price> = {}
    for (const [k, v] of Object.entries(raw.prices)) {
      if (Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && n >= 0)) p[k.toLowerCase()] = v as Price
    }
    if (Object.keys(p).length) c.prices = p
  }
  if (raw.botNames && typeof raw.botNames === 'object') {
    c.botNames = Object.fromEntries(Object.entries(raw.botNames).filter(([, v]) => typeof v === 'string')) as Record<string, string>
  }
  if (raw.includeOtherSessions === true) c.includeOtherSessions = true
  return c
}

/** The price of a model, or null when no key matches. */
export function priceOf(model: string, prices: Record<string, Price> | undefined): Price | null {
  if (!prices) return null
  const m = model.toLowerCase()
  let best: string | null = null
  for (const k of Object.keys(prices)) if (m.includes(k) && (!best || k.length > best.length)) best = k
  return best ? prices[best] : null
}

/** US$ of one row of tokens; `cw1` is the part of `cw` written to the 1-hour cache. Null without a price. */
export function costOf(
  model: string,
  t: { inp: number; cw: number; cr: number; out: number; cw1?: number },
  prices: Record<string, Price> | undefined
): number | null {
  const p = priceOf(model, prices)
  if (!p) return null
  const cw1 = Math.min(t.cw1 ?? 0, t.cw)
  return (t.inp * p[0] + t.out * p[1] + t.cr * p[2] + (t.cw - cw1) * p[0] * 1.25 + cw1 * p[0] * 2) / 1e6
}
