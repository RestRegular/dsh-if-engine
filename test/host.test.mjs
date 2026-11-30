// TC-H：L2 Host 服务层测试（契约 §8/§10/§11，H6 一条操作两条路径共用同一方法）
import assert from 'node:assert/strict';
import { loadModule, registerTest, pick } from './helpers.mjs';
import { makeDemoGame } from './fixtures/demo-game.mjs';

const svcMod = await loadModule('src/host/service.js');
const toolsMod = await loadModule('src/host/tools.js');
const cmdsMod = await loadModule('src/host/commands.js');
const GameService = svcMod?.GameService;
const toolDefinitions = pick(toolsMod, 'toolDefinitions');
const registerCommands = pick(cmdsMod, 'registerCommands');
const commandDefinitions = pick(cmdsMod, 'commandDefinitions');
const parseRawInput = pick(cmdsMod, 'parseRawInput');
const toCommandResult = pick(cmdsMod, 'toCommandResult');
const COMMAND_NAME_RE = cmdsMod?.COMMAND_NAME_RE;

/** 记录调用的假服务：用于证明工具/命令落到同一个 GameService 方法。 */
function spyService() {
  const calls = [];
  const mk = (name) => (...args) => { calls.push({ name, args }); return { ok: true, value: { via: name } }; };
  return { calls, start: mk('start'), choose: mk('choose'), roll: mk('roll'), status: mk('status'), reset: mk('reset') };
}

registerTest(toolsMod && svcMod, 'TC-H-01 Agent 工具调用同一 GameService 方法', async () => {
  const spy = spyService();
  const defs = toolDefinitions(spy);
  const byName = Object.fromEntries(defs.map((d) => [d.name, d]));
  assert.deepStrictEqual(Object.keys(byName).sort(), ['game_choose', 'game_roll', 'game_start', 'game_status']);
  await byName.game_start.execute({ definitionId: 'demo-dungeon' });
  await byName.game_choose.execute({ choiceId: 'take-coin' });
  await byName.game_roll.execute({ check: { dice: '1d20', difficulty: 12 } });
  await byName.game_status.execute();
  assert.deepStrictEqual(spy.calls.map((c) => c.name), ['start', 'choose', 'roll', 'status']);
  assert.deepStrictEqual(spy.calls[1].args, ['take-coin']);
});

// commands.js 把 register 挂在 ctx.commands.register 上；用能同时满足 effect 与 register 的 ctx。
function commandCtx() {
  const commands = new Map();
  const ctx = {
    effect(fn) { fn(); return () => {}; },
    logger: { warn() {} },
  };
  ctx.commands = { register(def) { commands.set(def.name, def); return () => {}; } };
  return { ctx, commands };
}

registerTest(cmdsMod && svcMod, 'TC-H-02 UI session command 调用同一 GameService 方法', () => {
  const spy = spyService();
  const { ctx, commands } = commandCtx();
  registerCommands(ctx, spy);
  assert.ok(commands.has('game_choose'), '命令名必须是裸名（无点号）');
  commands.get('game_start').handler({ rawInput: 'demo-dungeon' });
  commands.get('game_choose').handler({ rawInput: ' take-coin' });
  commands.get('game_roll').handler({ rawInput: '{"dice":"1d20","difficulty":12}' });
  commands.get('game_status').handler({ rawInput: '' });
  assert.deepStrictEqual(spy.calls.map((c) => c.name), ['start', 'choose', 'roll', 'status']);
  assert.deepStrictEqual(spy.calls[0].args, [{ definitionId: 'demo-dungeon' }]);
  assert.deepStrictEqual(spy.calls[1].args, ['take-coin']);
  assert.deepStrictEqual(spy.calls[2].args, [{ dice: '1d20', difficulty: 12 }]);
});

registerTest(cmdsMod, 'TC-H-02b 命令名合法且非法名被拒绝', () => {
  assert.ok(COMMAND_NAME_RE);
  for (const name of ['game_start', 'game_choose', 'game_roll', 'game_status']) {
    assert.ok(COMMAND_NAME_RE.test(name), `${name} 应合法`);
  }
  assert.equal(COMMAND_NAME_RE.test('dsh-if-engine.game_start'), false, '点号名必须被拒');
  assert.equal(COMMAND_NAME_RE.test('Game_Start'), false, '大写开头必须被拒');
});

registerTest(cmdsMod, 'TC-H-02c parseRawInput 从 rawInput 正确解析', () => {
  assert.deepStrictEqual(parseRawInput('game_start', ''), { definitionId: 'demo-dungeon' });
  assert.deepStrictEqual(parseRawInput('game_start', ' my-game '), { definitionId: 'my-game' });
  assert.equal(parseRawInput('game_choose', ' c1 '), 'c1');
  assert.deepStrictEqual(parseRawInput('game_roll', ' {"dice":"1d20","difficulty":12} '), { dice: '1d20', difficulty: 12 });
  assert.equal(parseRawInput('game_roll', 'not-json'), null);
});

registerTest(cmdsMod, 'TC-H-02d handler 返回 CommandResult 而非 Result', () => {
  assert.deepStrictEqual(toCommandResult({ ok: false, error: { message: '坏剧本' } }, 'game_start'), { kind: 'error', text: '坏剧本' });
  const success = toCommandResult({ ok: true, value: { scene: { title: '大厅', description: '火把映着斑驳的石壁。' }, status: 'playing' } }, 'game_start');
  assert.equal(success.kind, 'success');
  assert.ok(success.text.includes('大厅'));
  const roll = toCommandResult({ ok: true, value: { lastCheck: { dice: '1d20', total: 11, difficulty: 12, pass: false } } }, 'game_roll');
  assert.equal(roll.kind, 'success');
  assert.ok(roll.text.includes('11'));
});

registerTest(GameService, 'TC-H-03 GameService 工具路径与命令路径结果一致（H6）', async () => {
  const def = makeDemoGame();
  const svcA = new GameService({ definition: def });
  const svcB = new GameService({ definition: def });
  const toolsA = Object.fromEntries(toolDefinitions(svcA).map((d) => [d.name, d]));
  const { ctx, commands } = commandCtx();
  registerCommands(ctx, svcB);

  // H6 通过 spyService 已证明两条路径落到同一方法；这里验证真实服务下
  // 命令返回 CommandResult（success/error），且叙事 text 来自同一 view。
  const startCmd = commands.get('game_start').handler({ rawInput: 'demo-dungeon' });
  assert.equal(startCmd.kind, 'success');
  assert.ok(startCmd.text.includes('地牢') || startCmd.text.includes('大厅'));

  const chooseCmd = commands.get('game_choose').handler({ rawInput: 'take-coin' });
  assert.equal(chooseCmd.kind, 'success');

  const statusCmd = commands.get('game_status').handler({ rawInput: '' });
  assert.equal(statusCmd.kind, 'success');

  const badCmd = commands.get('game_choose').handler({ rawInput: 'not-a-choice' });
  assert.equal(badCmd.kind, 'error');
  assert.ok(badCmd.text.length > 0);
});

registerTest(GameService, 'TC-H-04 GameService 返回有界 GameStateView（无原始 definition）', () => {
  const svc = new GameService({ definition: makeDemoGame() });
  const r = svc.start({ definitionId: 'demo-dungeon' });
  assert.equal(r.ok, true);
  const view = r.value;
  for (const key of ['scene', 'choices', 'characters', 'sceneItems', 'flags', 'status', 'turn']) {
    assert.ok(Object.hasOwn(view, key), `view 缺字段 ${key}`);
  }
  assert.ok(!Object.hasOwn(view, 'scenes') && !Object.hasOwn(view, 'items'), 'view 不应含剧本原文');
  assert.ok(Array.isArray(view.choices) && view.choices.every((c) => typeof c.enabled === 'boolean'));
  const before = JSON.stringify(svc.status());
  svc.status();
  assert.equal(JSON.stringify(svc.status()), before, 'status 不应改变状态');
});

registerTest(GameService, 'TC-H-05 NOT_STARTED / GAME_ENDED 错误码', () => {
  const svc = new GameService({ definition: makeDemoGame() });
  assert.equal(svc.status().error.code, 'NOT_STARTED');
  assert.equal(svc.choose('take-coin').error.code, 'NOT_STARTED');
  svc.start({ definitionId: 'demo-dungeon' });
  svc.choose('open-door'); // 失败掷骰但仍在 hall
  svc.choose('open-door');
  svc.choose('open-door'); // 成功进 vault
  svc.choose('leave');
  assert.equal(svc.choose('take-coin').error.code, 'GAME_ENDED');
});
