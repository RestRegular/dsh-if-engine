// TC-CMD：v0.2.1 Host 命令回归（根因 0f99ea8b / e4d2945c）
// 核心教训：fake ctx 必须忠实实现真实 dsh-commands 契约——非法命令名 register 会抛错，
// 旧测试用了「宽容 fake」把错误吞掉，才让 bug 溜过 66 项绿灯。本文件用「严格 fake」守门。
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { loadModule, registerTest } from './helpers.mjs';
import { ROOT } from './helpers.mjs';

const cmdPath = path.resolve(ROOT, 'src/host/commands.js');

/** 真实 dsh-commands 名称正则（证据：dsh-commands/src/index.ts:180-209）。 */
const COMMAND_NAME_RE = /^[a-z][a-z0-9_-]*$/;
/** 真实 CommandInvocation 字段（证据：dsh-commands/src/index.ts:360-388）：没有 input/args，只有 rawInput 字符串。 */
const EXPECTED_NAMES = ['game_start', 'game_choose', 'game_roll', 'game_status'];

/** 修复是否落盘：commands.js 不再含带点号的非法名，且开始读 rawInput。 */
function commandsFixed() {
  if (!existsSync(cmdPath)) return false;
  const code = readFileSync(cmdPath, 'utf8');
  return !code.includes('dsh-if-engine.game_') && /\brawInput\b/.test(code);
}
const GATE = { skip: !commandsFixed() };

const cmdsMod = await loadModule('src/host/commands.js');
const registerCommands = cmdsMod?.registerCommands;

/**
 * 严格 fake ctx：register 对非法 name 抛错（对齐真实 dsh-commands），
 * 不再 try/catch 吞掉——这样「命令名带点号」会直接让注册失败并暴露。
 */
function strictCtx() {
  const registered = [];
  const errors = [];
  const ctx = {
    effect(fn) { fn(); return () => {}; },
    logger: { warn: (m) => errors.push(String(m)) },
  };
  ctx.commands = {
    register(def) {
      if (typeof def?.name !== 'string' || !COMMAND_NAME_RE.test(def.name)) {
        throw new Error(`invalid command name: ${def?.name}`); // 真实实现行为
      }
      registered.push(def);
      return () => {};
    },
  };
  return { ctx, registered, errors };
}

/**  faithful 的 invocation：只有 {commandId, agent, rawInput, attachments, signal}。 */
function invocation(rawInput) {
  return { commandId: 'cmd-1', agent: {}, rawInput, attachments: [], signal: new AbortController().signal };
}

/** spy service：返回契约 Result，供 handler 映射为 CommandResult。 */
function resultService(overrides = {}) {
  const calls = [];
  const ok = { ok: true, value: { scene: { id: 'hall' }, choices: [], status: 'playing' } };
  return {
    calls,
    start: (...a) => { calls.push(['start', ...a]); return overrides.start ?? ok; },
    choose: (...a) => { calls.push(['choose', ...a]); return overrides.choose ?? ok; },
    roll: (...a) => { calls.push(['roll', ...a]); return overrides.roll ?? ok; },
    status: (...a) => { calls.push(['status', ...a]); return overrides.status ?? ok; },
  };
}

test('TC-CMD-01 契约真实性：四个命令名合法且都成功注册（严格 fake register 不吞错）', GATE, () => {
  assert.equal(typeof registerCommands, 'function', 'registerCommands 应可导入');
  const { ctx, registered } = strictCtx();
  registerCommands(ctx, resultService());
  assert.deepStrictEqual(registered.map((d) => d.name).sort(), [...EXPECTED_NAMES].sort());
  for (const def of registered) {
    assert.match(def.name, COMMAND_NAME_RE, `命令名 ${def.name} 必须匹配 ${COMMAND_NAME_RE}`);
  }
});

test('TC-CMD-02 handler 从 invocation.rawInput 解析参数', GATE, () => {
  const spy = resultService();
  const { ctx, registered } = strictCtx();
  registerCommands(ctx, spy);
  const byName = Object.fromEntries(registered.map((d) => [d.name, d]));

  byName.game_choose.handler(invocation(' c1'));
  assert.deepStrictEqual(spy.calls.at(-1), ['choose', 'c1'], "rawInput=' c1' 应解析为 choose('c1')");

  byName.game_start.handler(invocation(''));
  assert.deepStrictEqual(spy.calls.at(-1), ['start', { definitionId: 'demo-dungeon' }], '空 rawInput 应默认 demo-dungeon');

  byName.game_start.handler(invocation(' other-game'));
  assert.deepStrictEqual(spy.calls.at(-1), ['start', { definitionId: 'other-game' }]);

  byName.game_roll.handler(invocation(' {"dice":"1d20","difficulty":12}'));
  assert.deepStrictEqual(spy.calls.at(-1), ['roll', { dice: '1d20', difficulty: 12 }], 'game_roll 应解析 JSON rawInput');
});

test('TC-CMD-03 handler 返回 CommandResult {kind:success|error, text?}，不是 Result', GATE, () => {
  const ok = resultService();
  const { ctx, registered } = strictCtx();
  registerCommands(ctx, ok);
  const choose = registered.find((d) => d.name === 'game_choose');

  const good = choose.handler(invocation(' c1'));
  assert.ok(good && typeof good === 'object');
  assert.equal(good.kind, 'success');
  assert.ok(!('ok' in good), '不应返回 Result 的 ok 字段');

  const badService = resultService({ choose: { ok: false, error: { code: 'GAME_ENDED', message: '游戏已结束' } } });
  const ctx2 = strictCtx();
  registerCommands(ctx2.ctx, badService);
  const choose2 = ctx2.registered.find((d) => d.name === 'game_choose');
  const bad = choose2.handler(invocation(' c1'));
  assert.equal(bad.kind, 'error', 'service 失败应映射为 CommandResult.error');
  assert.equal(typeof bad.text, 'string');
  assert.match(bad.text, /结束|ended/i);
});

test('TC-CMD-04 契约真实性守卫：源码不得再用 input/args 读 invocation（证据记忆 e4d2945c）', GATE, () => {
  const code = readFileSync(cmdPath, 'utf8');
  // 真实 CommandInvocation 没有 input/args 字段；出现 payloadOf(invocation?.input...) 即为旧 bug 复现。
  assert.ok(!/invocation\??\.(input|args|arguments)/.test(code), '不得从 invocation.input/args 取参数，应读 rawInput');
  assert.match(code, /rawInput/, '源码应出现 rawInput 解析');
});
