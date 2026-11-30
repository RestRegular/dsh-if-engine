// TC-S：Client 静态合规检查
// v1：契约 H4 / §14.9（client.js 整体 IIFE，顶层无 const/let 泄漏）
// v0.2：面板专用界面——IIFE 仍完整；四个新 slot 注册代码存在且 key 唯一；无顶层 const/let 泄漏。
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';

const clientPath = path.resolve(ROOT, 'client.js');
const sourcePresent = existsSync(clientPath);

test('TC-S-01 client.js 整体包裹在 IIFE 中（H4）', { skip: !sourcePresent }, () => {
  const code = readFileSync(clientPath, 'utf8');
  const stripped = code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
    .replace(/^[;\s]+/, '') // 允许 IIFE 前的防御性分号（如 ;(function(){...})()）
    .trim();
  const wrapped = /^(?:\(\s*function|\(\s*\(|\(\s*async\s+function|!\s*function|\+\s*function|void\s*\()/.test(stripped)
    || /^\(\s*[\s\S]*?\)\s*\(\s*\)/.test(stripped);
  assert.ok(wrapped, 'client.js 必须以 IIFE 包裹（防止顶层 const/let 与其它插件冲突）');
});

test('TC-S-02 client.js 顶层无 const/let 泄漏', { skip: !sourcePresent }, () => {
  const code = readFileSync(clientPath, 'utf8');
  // 粗粒度静态检查：以行首（无缩进）出现的 const/let 视为顶层泄漏。
  const leaked = code.split('\n').filter((line) => /^(?:const|let)\s/.test(line));
  assert.deepStrictEqual(leaked, [], `顶层声明泄漏：${leaked.join(' | ')}`);
});

/** 面板四 slot（v0.2.0 需求）；TODO(frontend)：frontend 用这些精确名注册。 */
const PANEL_SLOTS = [
  'sidebar.right.pane.tab',
  'sidebar.right.pane.tab.title',
  'main',
  'sidebar.panellist',
];

/** 面板代码是否已落盘（TODO(frontend) 交付后这三项自动转为真执行）。 */
const panelDelivered = sourcePresent && PANEL_SLOTS.some((slot) =>
  readFileSync(clientPath, 'utf8').includes(slot));

/** 从源码里提取注入的 slot 名与注册 key（字符串字面量）。 */
function extractSlotNames(code) {
  const names = new Set();
  // ctx.slots.inject('xxx', ...) 与 slots.register({ name: 'xxx', key: 'yyy' })
  for (const m of code.matchAll(/\.inject\(\s*['"`]([^'"`]+)['"`]/g)) names.add(m[1]);
  for (const m of code.matchAll(/\bname\s*:\s*['"`]([^'"`]+)['"`]/g)) names.add(m[1]);
  return names;
}

function extractRegisterKeys(code) {
  const keys = [];
  for (const m of code.matchAll(/\bkey\s*:\s*['"`]([^'"`]+)['"`]/g)) keys.push(m[1]);
  return keys;
}

test('TC-S-03 面板四 slot 注册代码存在', { skip: !panelDelivered }, () => {
  const code = readFileSync(clientPath, 'utf8');
  const names = extractSlotNames(code);
  for (const slot of PANEL_SLOTS) {
    assert.ok(names.has(slot), `缺少 slot 注册：${slot}（v0.2.0 面板需求）`);
  }
});

test('TC-S-04 面板注册 key 唯一（无重复 key）', { skip: !panelDelivered }, () => {
  const code = readFileSync(clientPath, 'utf8');
  const keys = extractRegisterKeys(code);
  const dup = keys.filter((k, i) => keys.indexOf(k) !== i);
  assert.deepStrictEqual([...new Set(dup)], [], `重复的 slot key：${[...new Set(dup)].join(', ')}`);
});

test('TC-S-05 IIFE 内新增面板代码未破坏整体包裹（v0.2 回归）', { skip: !sourcePresent }, () => {
  // 面板代码加入后重新验证 IIFE 闭合：整段源码以 IIFE 结尾（...})()）。
  const code = readFileSync(clientPath, 'utf8');
  const stripped = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1').trim();
  assert.match(stripped, /\)\s*\(\s*\)\s*;?\s*$/, 'client.js 应以 IIFE 调用结尾，面板代码不得跑到 IIFE 外');
});
