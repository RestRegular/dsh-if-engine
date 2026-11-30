// TC-C：Condition AST 7 种节点求值矩阵（契约 §4、§14.4）
import assert from 'node:assert/strict';
import { loadModule, registerTest, pick } from './helpers.mjs';
import { makeInitialState, withLastCheck } from './fixtures/demo-game.mjs';

const condMod = await loadModule('src/domain/condition.js');
const evaluate = pick(condMod, 'evaluateCondition', 'evaluate');

const base = makeInitialState();
const T = { kind: 'hasItem', itemId: 'torch' };      // 玩家持有火把 → true
const F = { kind: 'hasItem', itemId: 'coin' };       // 玩家未持古币 → false（古币在 hall）

registerTest(condMod, 'TC-C-01 all：全真为真 / 任一假为假 / 空数组为真', () => {
  if (!evaluate) return;
  assert.equal(evaluate({ kind: 'all', of: [T, T] }, base), true);
  assert.equal(evaluate({ kind: 'all', of: [T, F] }, base), false);
  assert.equal(evaluate({ kind: 'all', of: [] }, base), true);
});

registerTest(condMod, 'TC-C-02 any：任一真为真 / 全假为假 / 空数组为假', () => {
  if (!evaluate) return;
  assert.equal(evaluate({ kind: 'any', of: [F, T] }, base), true);
  assert.equal(evaluate({ kind: 'any', of: [F, F] }, base), false);
  assert.equal(evaluate({ kind: 'any', of: [] }, base), false);
});

registerTest(condMod, 'TC-C-03 not：取反与双重否定', () => {
  if (!evaluate) return;
  assert.equal(evaluate({ kind: 'not', of: T }, base), false);
  assert.equal(evaluate({ kind: 'not', of: F }, base), true);
  assert.equal(evaluate({ kind: 'not', of: { kind: 'not', of: T } }, base), true);
});

registerTest(condMod, 'TC-C-04 cmp：六算子边界 + 缺失属性按 0', () => {
  if (!evaluate) return;
  const left = { characterId: 'player', attr: 'str' }; // str = 10
  const cases = [
    ['eq', 10, true], ['eq', 9, false],
    ['ne', 9, true], ['ne', 10, false],
    ['gt', 9, true], ['gt', 10, false],
    ['gte', 10, true], ['gte', 11, false],
    ['lt', 11, true], ['lt', 10, false],
    ['lte', 10, true], ['lte', 9, false],
  ];
  for (const [op, right, expected] of cases) {
    assert.equal(evaluate({ kind: 'cmp', left, op, right }, base), expected, `${op} ${right}`);
  }
  // 缺失属性按 0
  const missing = { characterId: 'player', attr: 'nonexistent' };
  assert.equal(evaluate({ kind: 'cmp', left: missing, op: 'eq', right: 0 }, base), true);
  assert.equal(evaluate({ kind: 'cmp', left: missing, op: 'gt', right: -1 }, base), true);
});

registerTest(condMod, 'TC-C-05 hasItem：省略 characterId = 玩家 / 显式角色', () => {
  if (!evaluate) return;
  assert.equal(evaluate({ kind: 'hasItem', itemId: 'torch' }, base), true);
  assert.equal(evaluate({ kind: 'hasItem', itemId: 'coin' }, base), false);
  assert.equal(evaluate({ kind: 'hasItem', itemId: 'torch', characterId: 'player' }, base), true);
});

registerTest(condMod, 'TC-C-06 hasFlag：省略角色读全局 flags / 给出则读角色 flags', () => {
  if (!evaluate) return;
  const globalFlag = { ...structuredClone(base), flags: ['victory'] };
  const charFlag = { ...structuredClone(base), characters: { ...structuredClone(base.characters) } };
  charFlag.characters.player.flags = ['brave'];
  assert.equal(evaluate({ kind: 'hasFlag', flag: 'victory' }, globalFlag), true);
  assert.equal(evaluate({ kind: 'hasFlag', flag: 'victory' }, base), false);
  assert.equal(evaluate({ kind: 'hasFlag', flag: 'brave', characterId: 'player' }, charFlag), true);
  assert.equal(evaluate({ kind: 'hasFlag', flag: 'brave' }, charFlag), false, '不给 characterId 不应读角色 flags');
});

registerTest(condMod, 'TC-C-07 dicePassed：缺失 lastCheck=false / pass 直读', () => {
  if (!evaluate) return;
  assert.equal(evaluate({ kind: 'dicePassed' }, base), false);
  assert.equal(evaluate({ kind: 'dicePassed' }, withLastCheck(base, true)), true);
  assert.equal(evaluate({ kind: 'dicePassed' }, withLastCheck(base, false)), false);
});

registerTest(condMod, 'TC-C-08 未知 kind 防御性返回 false', () => {
  if (!evaluate) return;
  assert.equal(evaluate({ kind: 'bogus' }, base), false);
});

registerTest(condMod, 'TC-C-09 求值无副作用（输入状态不被修改）', () => {
  if (!evaluate) return;
  const s = structuredClone(base);
  const before = JSON.stringify(s);
  evaluate({ kind: 'hasItem', itemId: 'torch' }, s);
  evaluate({ kind: 'all', of: [T, { kind: 'cmp', left: { characterId: 'player', attr: 'str' }, op: 'gt', right: 1 }] }, s);
  assert.equal(JSON.stringify(s), before);
});
