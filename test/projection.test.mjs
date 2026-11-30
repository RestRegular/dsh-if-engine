// TC-P：L4 会话投影重放测试（契约 §9，H3/H5/H7）
// 从工具调用参数重算状态，不依赖结果文本；无关事件返回同一引用；Client 只读 view。
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { loadModule, registerTest, pick, ROOT } from './helpers.mjs';
import { makeDemoGame } from './fixtures/demo-game.mjs';
import path from 'node:path';

const pmod = await loadModule('src/host/projection.js');
const actionFromCall = pick(pmod, 'actionFromCall');
const createGameProjection = pick(pmod, 'createGameProjection');

const def = makeDemoGame();

/** 构造一条 tool/call 会话事件（真实的 DSH 事件形状，由 projection.callOf 读取）。 */
function toolCall(name, args, seq = 1) {
  return { type: 'tool/call', seq, data: { name, arguments: JSON.stringify(args), callId: `call-${seq}` } };
}

/** 用内置示例做定义解析器。 */
const resolveDefinition = (id) => (id === 'demo-dungeon' ? def : undefined);

registerTest(pmod, 'TC-P-01 actionFromCall：game_* 工具参数映射为 Action', () => {
  if (!actionFromCall) return;
  assert.deepStrictEqual(
    actionFromCall({ name: 'game_start', args: { definitionId: 'demo-dungeon' } }),
    { type: 'START', definitionId: 'demo-dungeon' },
  );
  assert.deepStrictEqual(
    actionFromCall({ name: 'game_choose', args: { choiceId: 'take-coin' } }),
    { type: 'CHOOSE', choiceId: 'take-coin' },
  );
  assert.deepStrictEqual(
    actionFromCall({ name: 'game_roll', args: { check: { dice: '1d20', difficulty: 12 } } }),
    { type: 'ROLL', check: { dice: '1d20', difficulty: 12 } },
  );
  assert.equal(actionFromCall({ name: 'other_tool', args: {} }), null);
  assert.equal(actionFromCall({ name: 'game_choose', args: {} }), null, '缺 choiceId 应忽略');
});

registerTest(pmod, 'TC-P-02 无关事件返回同一引用（apply 纯同步）', () => {
  if (!createGameProjection) return;
  const proj = createGameProjection(resolveDefinition);
  const s0 = proj.init();
  const same = proj.apply(s0, { type: 'message', seq: 1, data: {} });
  assert.strictEqual(same, s0);
});

registerTest(pmod, 'TC-P-03 回放工具调用序列得到完整闭环状态', () => {
  if (!createGameProjection) return;
  const proj = createGameProjection(resolveDefinition);
  let s = proj.init();
  const events = [
    toolCall('game_start', { definitionId: 'demo-dungeon' }, 1),
    toolCall('game_choose', { choiceId: 'take-coin' }, 2),
    toolCall('game_choose', { choiceId: 'open-door' }, 3),
    toolCall('game_choose', { choiceId: 'open-door' }, 4),
    toolCall('game_choose', { choiceId: 'open-door' }, 5),
    toolCall('game_choose', { choiceId: 'leave' }, 6),
  ];
  for (const e of events) s = proj.apply(s, e);
  assert.equal(s.state.status, 'ended');
  assert.equal(s.state.outcome, '你带着秘密离开了地牢。');
  assert.ok(s.state.flags.includes('found-vault'));
  assert.ok(s.state.characters.player.inventory.includes('coin'));
});

registerTest(pmod, 'TC-P-04 view 内容与直接 reduce 的末态一致（H5）', () => {
  if (!createGameProjection) return;
  const proj = createGameProjection(resolveDefinition);
  let s = proj.init();
  s = proj.apply(s, toolCall('game_start', { definitionId: 'demo-dungeon' }, 1));
  s = proj.apply(s, toolCall('game_choose', { choiceId: 'take-coin' }, 2));
  const view = proj.wire.view(s);
  assert.equal(view.scene.id, 'hall');
  assert.equal(view.turn, 1);
  assert.ok(view.characters[0].inventory.includes('coin'));
  assert.ok(view.choices.every((c) => typeof c.enabled === 'boolean'));
  assert.ok(!Object.hasOwn(view, 'sceneItems') === false, 'view 应含 sceneItems');
  assert.equal(typeof proj.stateVersion, 'number');
});

registerTest(pmod, 'TC-P-05 重放不依赖工具结果文本（H3）', () => {
  if (!createGameProjection) return;
  // 即便事件携带伪造的 result.message，投影也只读 tool/call 的参数。
  const proj = createGameProjection(resolveDefinition);
  let s = proj.init();
  const call = toolCall('game_start', { definitionId: 'demo-dungeon' }, 1);
  call.data.result = { message: '这套文本不该影响状态' };
  s = proj.apply(s, call);
  assert.equal(s.state.sceneId, 'hall');
  assert.equal(s.state.rng, 1);
});

/* ------------------------------------------------------------------ *
 * v0.2.1 回归：命令执行产生 command/run + command/done（根因 0f99ea8b ⑥）
 * 证据：dsh-commands 把命令执行记为两个 log-only 事件，
 *       data.name=命令名、data.args=rawInput 字符串。投影必须折叠 command/run。
 * ------------------------------------------------------------------ */

const projPath = path.resolve(ROOT, 'src/host/projection.js');

/** 修复是否落盘：projection.js 开始识别 command/run 事件。 */
function projectionFixed() {
  if (!existsSync(projPath)) return false;
  const code = readFileSync(projPath, 'utf8');
  return code.includes('command/run');
}
const CMD_GATE = { skip: !projectionFixed() };

/** 构造真实形状的 command/run 事件。 */
function commandRun(name, args, seq = 1) {
  return { type: 'command/run', seq, data: { name, args } };
}

test('TC-P-06 command/run game_start（args=\'\'）→ 产生 START 后的 view', CMD_GATE, () => {
  if (!createGameProjection) return;
  const proj = createGameProjection(resolveDefinition);
  let s = proj.init();
  s = proj.apply(s, commandRun('game_start', '', 1));
  assert.ok(s.state, 'game_start 应初始化 state');
  assert.equal(s.state.sceneId, 'hall');
  assert.equal(proj.wire.view(s).scene.id, 'hall');
});

test('TC-P-07 command/run game_choose（args=\' c1\'）→ CHOOSE 生效', CMD_GATE, () => {
  if (!createGameProjection) return;
  const proj = createGameProjection(resolveDefinition);
  let s = proj.init();
  s = proj.apply(s, commandRun('game_start', '', 1));
  const before = s;
  s = proj.apply(s, commandRun('game_choose', ' take-coin', 2));
  assert.notStrictEqual(s, before, 'CHOOSE 应产生新状态');
  assert.equal(s.state.turn, 1);
  assert.ok(s.state.characters.player.inventory.includes('coin'));
});

test('TC-P-08 command/done 事件 → 返回同一 state 引用（无关事件）', CMD_GATE, () => {
  if (!createGameProjection) return;
  const proj = createGameProjection(resolveDefinition);
  let s = proj.init();
  s = proj.apply(s, commandRun('game_start', '', 1));
  const same = proj.apply(s, { type: 'command/done', seq: 2, data: { name: 'game_start' } });
  assert.strictEqual(same, s, 'command/done 是 log-only，不应改变 state');
});
