// Orca account profiles, subagent transcripts, advisor calls, workers in a bot's folder, and prices from the config.
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, test } from 'orca/testing'
import { botName, classify, scan } from './collect'
import { costOf, priceOf } from './config'
import { build, summaryFile } from './summary'

const iso = (ms: number) => new Date(ms).toISOString()
const write = (file: string, lines: object[]) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, lines.map((x) => JSON.stringify(x)).join('\n') + '\n')
}
const reply = (t: number, id: string, usage: object, model = 'claude-opus-5-5', extra: object = {}) => ({
  type: 'assistant', timestamp: iso(t), ...extra, message: { id, model, usage, content: [{ type: 'text', text: 'ok' }] }
})

function setup(): { home: string; cfg: string; now: number } {
  const now = Date.now()
  const t = now - 3_600_000
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-metrics-prof-'))
  const cfg = path.join(home, 'config.json')
  const profile = path.join(home, 'Library', 'Application Support', 'orca', 'claude-profiles', 'p1', 'home', 'projects')
  const bot = path.join(profile, '-Users-x--orca-bots-alpha')
  // The bot's chat: one reply written twice (streaming) with growing usage, and an advisor call inside it.
  write(path.join(bot, 'chat.jsonl'), [
    { type: 'user', timestamp: iso(t), message: { content: 'hello' } },
    reply(t + 1000, 'a1', { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 5 }),
    reply(t + 1000, 'a1', {
      input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 50,
      cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 100 },
      iterations: [{ type: 'advisor_message', model: 'claude-fable-5-2', input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 } }]
    })
  ])
  // A subagent of that chat: its own file, every line a side-chain one.
  write(path.join(bot, 'chat', 'subagents', 'agent-1.jsonl'), [
    { type: 'user', isSidechain: true, timestamp: iso(t + 1100), message: { content: 'look' } },
    reply(t + 1200, 's1', { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 2 }, 'claude-sonnet-5-5', { isSidechain: true })
  ])
  // A worker Orca started in the bot's folder.
  write(path.join(bot, 'worker.jsonl'), [
    { type: 'user', timestamp: iso(t), message: { content: 'You are working inside Orca, a multi-agent IDE. You are a dispatched worker.\nTASK' } },
    reply(t + 2000, 'w1', { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 2000, output_tokens: 20 })
  ])
  // A second profile whose projects folder is a link to the first: its files are not counted twice.
  const p2 = path.join(home, 'Library', 'Application Support', 'orca', 'claude-profiles', 'p2', 'home')
  fs.mkdirSync(p2, { recursive: true })
  fs.symlinkSync(profile, path.join(p2, 'projects'))
  // A session outside any bot folder: counted only when the config asks.
  write(path.join(home, '.claude', 'projects', '-Users-x-code-app', 'own.jsonl'), [
    { type: 'user', timestamp: iso(t), message: { content: 'fix it' } },
    reply(t + 3000, 'o1', { input_tokens: 1000000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 })
  ])
  return { home, cfg, now }
}

test('reads Orca profiles once, counts subagents, advisor calls and workers, and prices from the config', async () => {
  const { home, cfg, now } = setup()
  const before = process.env.BOT_METRICS_CONFIG
  process.env.BOT_METRICS_CONFIG = cfg
  try {
    let { sessions } = await scan(30, home)
    assert.equal(sessions.length, 3)
    const chat = sessions.find((s) => s.id === 'chat')!
    assert.equal(chat.bot, 'alpha')
    assert.equal(chat.kind, 'chat')
    // Last copy of a1 (output 50), plus the advisor call as a call of its own model.
    assert.deepEqual(chat.rows.map((r) => [r.model, r.inp, r.cw, r.cr, r.out, r.cw1 ?? 0]).sort(), [
      ['advisor claude-fable-5-2', 1000, 0, 0, 100, 0],
      ['claude-opus-5-5', 10, 100, 1000, 50, 100]
    ])
    const sub = sessions.find((s) => s.sub)!
    assert.deepEqual(sub.rows.map((r) => [r.model, r.out]), [['claude-sonnet-5-5', 2]])
    assert.equal(sessions.find((s) => s.id === 'worker')!.kind, 'worker')
    assert.equal(sessions.some((s) => s.bot === ''), false)

    fs.writeFileSync(cfg, JSON.stringify({
      includeOtherSessions: true,
      botNames: { alpha: 'Alpha Bot' },
      prices: { 'opus-5-5': [4, 20, 0.2], 'fable-5-2': [8, 40, 0.2] }
    }))
    ;({ sessions } = await scan(30, home))
    assert.equal(sessions.length, 4)
    const s = build({ sessions, runs: {}, days: 7, now, markers: [], scan: null, scanning: false })
    // opus a1: 10×4 + 50×20 + 1000×0.2 + 100×4×2 (1-hour write) = 2040; advisor: 1000×8 + 100×40 = 12000;
    // worker: 2000×0.2 + 20×20 = 800; own session: 1000000×4; the Sonnet subagent has no price.
    assert.equal(Math.round(s.totals.usd! * 1e6), 2040 + 12000 + 800 + 4_000_000)
    assert.equal(s.totals.unpriced, 3)
    assert.ok(s.byBot.some((g) => g.key === 'Alpha Bot'))
    assert.ok(s.byBot.some((g) => g.key === 'Outside bot folders'))
    assert.ok(s.byKind.some((g) => g.key === 'Worker'))
    assert.equal(Math.round(summaryFile(s).totals.usd! * 1e6), 4_014_840)
  } finally {
    if (before === undefined) delete process.env.BOT_METRICS_CONFIG
    else process.env.BOT_METRICS_CONFIG = before
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('a worker is told by the start of its first message', () => {
  assert.equal(classify('  You are working inside Orca. You are a dispatched worker.').kind, 'worker')
  assert.equal(classify('x'.repeat(800) + 'You are a dispatched worker').kind, 'chat')
})

test('the longest matching price key wins and a 5-minute cache write costs 1.25 × input', () => {
  const prices = { opus: [1, 1, 1] as [number, number, number], 'opus-5-5': [4, 20, 0.2] as [number, number, number] }
  assert.deepEqual(priceOf('claude-opus-5-5', prices), [4, 20, 0.2])
  assert.equal(priceOf('gpt-6', prices), null)
  assert.equal(costOf('claude-opus-5-5', { inp: 0, cw: 1_000_000, cr: 0, out: 0 }, prices), 5)
})

test('a subagent keeps its own id and counts toward its parent run, not as a run of its own', async () => {
  const now = Date.now()
  const t = now - 3_600_000
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-metrics-sub-'))
  const before = process.env.BOT_METRICS_CONFIG
  process.env.BOT_METRICS_CONFIG = path.join(home, 'none.json')
  try {
    const bot = path.join(home, '.claude', 'projects', '-Users-x--orca-bots-alpha')
    write(path.join(bot, 'w1.jsonl'), [
      { type: 'user', sessionId: 'w1', timestamp: iso(t), message: { content: 'You are a dispatched worker.\nTASK' } },
      reply(t + 1000, 'p1', { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 100, output_tokens: 1 }, 'claude-opus-5-5', { sessionId: 'w1' })
    ])
    // Real subagent transcripts carry the parent's sessionId on every line.
    write(path.join(bot, 'w1', 'subagents', 'agent-x.jsonl'), [
      { type: 'user', isSidechain: true, sessionId: 'w1', timestamp: iso(t + 1100), message: { content: 'look around the code' } },
      reply(t + 1200, 's1', { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 50, output_tokens: 1 }, 'claude-opus-5-5', { isSidechain: true, sessionId: 'w1' })
    ])
    const { sessions } = await scan(30, home)
    assert.equal(sessions.length, 2)
    assert.equal(new Set(sessions.map((s) => s.id)).size, 2)
    const sub = sessions.find((s) => s.sub)!
    assert.equal(sub.kind, 'worker')
    const s = build({ sessions, runs: {}, days: 7, now, markers: [], scan: null, scanning: false })
    assert.equal(s.totals.sessions, 1)
    assert.equal(s.totals.total, 152)
    assert.deepEqual(s.byKind.map((g) => [g.key, g.sessions, g.total]), [['Worker', 1, 152]])
  } finally {
    if (before === undefined) delete process.env.BOT_METRICS_CONFIG
    else process.env.BOT_METRICS_CONFIG = before
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('sessions outside bot folders from another home are named after that home', () => {
  assert.equal(botName('@srv'), 'Outside bot folders (srv)')
})
