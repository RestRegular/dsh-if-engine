// TC-E：示例剧本端到端闭环（契约 §7 流水线、§13 剧本、§14.5~§14.7）
// START → 选择 → 掷骰 → 切场景 → 结束；失败分流、物品流转、终局保护、重放一致。
import assert from 'node:assert/strict';
import { loadModule, registerTest, pick, errorCode } from './helpers.mjs';
import { makeDemoGame, makeInitialState } from './fixtures/demo-game.mjs';

const rmod = await loadModule('src/engine/reduce.js');
const reduce = pick(rmod, 'reduce');

/** 顺序执行 action；自动把上一步 state 喂给下一步；收集全部事件。 */
function run(actions) {
  let state = null; // START 从 null 开始（契约 §7）
  const events = [];
  const steps = [];
  for (const action of actions) {
    const out = reduce(state, action);
    steps.push(out);
    if (out.ok === false) return { state: out.state, events, steps, last: out };
    state = out.state;
    events.push(...(out.events ?? []));
  }
  return { state, events, steps, last: steps[steps.length - 1] };
}

const START = { type: 'START', definition: makeDemoGame() };
const COIN = { type: 'CHOOSE', choiceId: 'take-coin' };
const DOOR = { type: 'CHOOSE', choiceId: 'open-door' };
const LEAVE = { type: 'CHOOSE', choiceId: 'leave' };

registerTest(rmod, 'TC-E-01 START：产出初始状态与 scene/narrate 事件', () => {
  if (!reduce) return;
  const out = reduce(null, START);
  assert.equal(out.ok, true);
  assert.equal(out.state.sceneId, 'hall');
  assert.equal(out.state.status, 'playing');
  assert.equal(out.state.turn, 0);
  assert.equal(out.state.rng, 1);
});

registerTest(rmod, 'TC-E-02 物品流转：take-coin 把古币从 scene:hall 移到 char:player；重复执行 INVALID_LOCATION', () => {
  if (!reduce) return;
  const first = run([START, COIN]);
  assert.equal(first.state.characters.player.inventory.includes('coin'), true);
  assert.equal(first.state.sceneItems.hall.includes('coin'), false);
  const second = reduce(first.state, COIN);
  assert.equal(second.ok, false);
  assert.equal(errorCode(second), 'INVALID_LOCATION');
  assert.strictEqual(second.state, first.state);
});

registerTest(rmod, 'TC-E-03 掷骰失败分流：默认种子首骰 1d20=1，+str=11 < 12 → 留在 hall 并 narrate 失败文本', () => {
  if (!reduce) return;
  const out = run([START, DOOR]);
  assert.equal(out.state.sceneId, 'hall', '失败不应切场景');
  assert.equal(out.state.lastCheck.pass, false);
  assert.equal(out.state.lastCheck.total, 11);
  assert.ok(out.events.some((e) => JSON.stringify(e).includes('门纹丝不动')));
});

registerTest(rmod, 'TC-E-04 掷骰成功分流：连续尝试至种子 67634689（1d20=13，+10=23 ≥ 12）→ 进入 vault', () => {
  if (!reduce) return;
  // 前两次失败推进 RNG，第三次成功；借此同时验证「失败也推进 RNG」。
  const { state, events } = run([START, DOOR, DOOR, DOOR]);
  assert.equal(state.sceneId, 'vault');
  assert.equal(state.lastCheck.pass, true);
  assert.equal(state.lastCheck.total, 23);
  assert.ok(events.some((e) => JSON.stringify(e).includes('门开了')), '应发出成功 narrate');
  assert.ok(events.some((e) => e.type === 'scene' && e.sceneId === 'vault'), '应发出 scene 事件');
});

registerTest(rmod, 'TC-E-05 onEnter 在所有 Effect 之后统一结算一次：found-vault 标记置位', () => {
  if (!reduce) return;
  const { state } = run([START, DOOR, DOOR, DOOR]);
  assert.ok(state.flags.includes('found-vault'), 'vault.onEnter 的 setFlag 应生效');
});

registerTest(rmod, 'TC-E-06 终局：leave → status=ended，outcome 写入；随后 CHOOSE 返回 GAME_ENDED', () => {
  if (!reduce) return;
  const { state } = run([START, DOOR, DOOR, DOOR, LEAVE]);
  assert.equal(state.status, 'ended');
  assert.equal(state.outcome, '你带着秘密离开了地牢。');
  const after = reduce(state, COIN);
  assert.equal(after.ok, false);
  assert.equal(errorCode(after), 'GAME_ENDED');
  assert.strictEqual(after.state, state);
});

registerTest(rmod, 'TC-E-07 重放一致性：同 action 序列两次执行末态深相等', () => {
  if (!reduce) return;
  const a = run([START, COIN, DOOR, DOOR, DOOR, LEAVE]).state;
  const b = run([START, COIN, DOOR, DOOR, DOOR, LEAVE]).state;
  assert.deepStrictEqual(a, b);
});

registerTest(rmod, 'TC-E-08 无效剧本在 START 返回 INVALID_DEFINITION', () => {
  if (!reduce) return;
  const bad = makeDemoGame();
  bad.startSceneId = 'nowhere';
  const out = reduce(null, { type: 'START', definition: bad });
  assert.equal(out.ok, false);
  assert.equal(errorCode(out), 'INVALID_DEFINITION');
});
