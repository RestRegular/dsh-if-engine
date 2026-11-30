// TC-S：Client 静态合规检查（契约 H4 / §14.9：client.js 整体 IIFE，顶层无 const/let 泄漏）
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';

const clientPath = path.resolve(ROOT, 'client.js');

test('TC-S-01 client.js 整体包裹在 IIFE 中（H4）', { skip: !existsSync(clientPath) }, () => {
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

test('TC-S-02 client.js 顶层无 const/let 泄漏', { skip: !existsSync(clientPath) }, () => {
  const code = readFileSync(clientPath, 'utf8');
  // 粗粒度静态检查：以行首（无缩进）出现的 const/let 视为顶层泄漏。
  const leaked = code.split('\n').filter((line) => /^(?:const|let)\s/.test(line));
  assert.deepStrictEqual(leaked, [], `顶层声明泄漏：${leaked.join(' | ')}`);
});
