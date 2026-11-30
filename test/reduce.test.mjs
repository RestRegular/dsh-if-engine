// TC-R：reduce 纯函数确定性 + 失败路径 + 不可变（契约 §1、§7、§14.1/§14.2）
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadModule, registerTest, pick, errorCode, deepFreeze, scanForbiddenSources } from './helpers.mjs';
import { makeDemoGame } from './fixtures/demo-game.mjs';

const rmod = await loadModule('src/engine/reduce.js');
const reduce = pick(rmod, 'reduce');
const registerDefinition = pick(rmod, 'registerDefinition');
const START = () => ({ type: 'START', definition: makeDemoGame() });
const CHOOSE = (choiceId) => ({ type: 'CHOOSE', choiceId });
/** 通过 START 取得合法初始状态，同时把 definition 注册进 reduce 的内部表（重放前置条件）。 */
const startedState = () => reduce(null, START()).state;

registerTest(rmod, 'TC-R-01 同 (state, action) 两次 → 深相等 state 与 events', () => {
  if (!reduce) return;
  const s = startedState();
  const a = CHOOSE('take-coin'); // 无骰子，避免依赖具体 RNG 行为
  const r1 = reduce(s, a);
  const r2 = reduce(s, a);
  assert.deepStrictEqual(r1, r2);
});

registerTest(rmod, 'TC-R-02 RNG 推进一致性：同 (state, action) 推进值相同', () => {
  if (!reduce) return;
  const s = startedState();
  const a = CHOOSE('open-door');
  const r1 = reduce(s, a);
  const r2 = reduce(s, a);
  assert.equal(r1.state.rng, r2.state.rng);
  assert.notEqual(r1.state.rng, s.rng, '掷骰后 rng 必须推进');
});

registerTest(rmod, 'TC-R-03 不可变：深冻结输入state后仍能正常 reduce', () => {
  if (!reduce) return;
  const s = deepFreeze(startedState());
  const out = reduce(s, CHOOSE('take-coin'));
  assert.equal(out.ok, true);
  assert.notEqual(out.state, s, '成功路径必须返回新对象');
});

registerTest(rmod, 'TC-R-04 失败路径返回原 state 引用（严格 ===）', () => {
  if (!reduce) return;
  const s = startedState();
  // Q-05 已修复：reduce 现在先判 state 为空 → NOT_STARTED，再查 definition 注册表。
  // 因此这里用标准两参调用，不再依赖 definitionOverride 绕行。
  const cases = [
    [null, CHOOSE('take-coin'), 'NOT_STARTED'],
    [s, CHOOSE('ghost-choice'), 'UNKNOWN_CHOICE'],
    [{ ...s, status: 'ended' }, CHOOSE('take-coin'), 'GAME_ENDED'],
  ];
  for (const [state, action, code] of cases) {
    const out = reduce(state, action);
    assert.equal(out.ok, false, `${code} 应失败`);
    assert.equal(errorCode(out), code);
    if (state !== null) assert.strictEqual(out.state, state, `${code} 必须返回原 state 引用`);
  }
});

test('TC-R-05 纯函数层禁用 Math.random / Date.now', () => {
  const hits = scanForbiddenSources(['src/domain', 'src/engine'], [
    { label: 'Math.random', re: /Math\s*\.\s*random/g },
    { label: 'Date.now', re: /Date\s*\.\s*now/g },
  ]);
  assert.deepStrictEqual(hits, []);
});

registerTest(rmod, 'TC-R-06 START：初始化语义（种子/场景/物品分布/turn）', () => {
  if (!reduce) return;
  const out = reduce(null, START());
  assert.equal(out.ok, true);
  const s = out.state;
  assert.equal(s.rng, 1, 'DEFAULT_SEED');
  assert.equal(s.sceneId, 'hall');
  assert.equal(s.turn, 0);
  assert.equal(s.status, 'playing');
  assert.deepStrictEqual(s.characters.player.inventory, ['torch']);
  assert.ok(s.sceneItems.hall.includes('coin'), '未持有的 coin 应放入 hall');
});
