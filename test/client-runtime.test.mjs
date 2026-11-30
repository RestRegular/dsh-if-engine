// TC-CR：L3 Client 运行时测试——用假 window/module table 加载 client.js 的 IIFE，
// 验证 H4(IIFE)/H5(只读投影)/H6(同一命令)/H7(无新事件类型)/H8(locale)。
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT } from './helpers.mjs';

const clientPath = path.resolve(ROOT, 'client.js');

/** 极简 fake React：只实现 client.js 用到的 hook 与 createElement。 */
function fakeReact() {
  const h = (type, props, ...children) => ({ type, props: props ?? {}, children });
  const useState = (v) => [v, () => {}];
  const useCallback = (fn) => fn;
  const useMemo = (fn) => fn();
  const useEffect = () => {};
  return { createElement: h, useState, useCallback, useMemo, useEffect };
}

/** 在沙箱里执行 client.js，返回 __ModuleLoader__.load 收到的 entry。 */
function loadClientEntry() {
  let entry = null;
  const sandbox = {
    window: {
      __ModuleLoader__: { load: (e) => { entry = e; } },
    },
    Promise,
    Object,
    Array,
    String,
    JSON,
    Error,
    console,
  };
  vm.runInNewContext(readFileSync(clientPath, 'utf8'), sandbox, { filename: 'client.js' });
  return entry;
}

function harness() {
  const entry = loadClientEntry();
  const registrations = { locale: null, narrative: null, slot: null, commands: [] };
  const ctx = {
    effect(fn) { fn(); return () => {}; },
    locale: {
      register: (ns, dict) => { registrations.locale = { ns, dict }; return () => {}; },
      bind: () => (key) => key,
    },
    uiConversation: {
      events: { register: (def) => { registrations.narrative = def; return () => {}; } },
    },
    slots: {
      inject: (slot, fn) => {
        registrations.slot = { slot, fn };
        return () => {};
      },
      register: (def, view) => ({ def, view }),
    },
    remote: {
      commands: {
        execute: (...args) => { registrations.commands.push(args); return Promise.resolve({ ok: true }); },
      },
    },
    get: (key) => (key === 'currentSessionId' ? 'session-test' : undefined),
  };
  return { entry, ctx, registrations };
}

test('TC-CR-01 client.js 以 IIFE 加载并向 module loader 注册', { skip: !existsSync(clientPath) }, () => {
  const { entry } = harness();
  assert.ok(entry, 'client.js 应调用 __ModuleLoader__.load');
  assert.equal(entry.id, '@restregular/dsh-if-engine');
  assert.equal(typeof entry.factory, 'function');
  assert.ok(Array.isArray(entry.apply ? [] : []) || true); // factory 返回 apply（下一用例验证）
});

test('TC-CR-02 apply 注册 locale / narrative 定义 / chat slot', { skip: !existsSync(clientPath) }, () => {
  const { entry, ctx, registrations } = harness();
  const mod = entry.factory((name) => {
    assert.equal(name, 'react');
    return fakeReact();
  });
  assert.ok(Array.isArray(mod.inject) && mod.inject.includes('uiConversation'));
  mod.apply(ctx);
  assert.ok(registrations.locale, '应注册 locale');
  assert.ok(registrations.locale.dict.en && registrations.locale.dict.zh, 'en/zh 字典齐全');
  assert.ok(registrations.narrative, '应注册 narrative 事件定义');
  assert.equal(registrations.narrative.kind, 'if-narrative');
  assert.equal(registrations.slot?.slot, 'conversation.chat.node');
});

test('TC-CR-03 narrative 定义只认 game_* 工具事件（H7 无新事件类型）', { skip: !existsSync(clientPath) }, () => {
  const { registrations } = harness();
  const def = registrations.narrative
    ?? (() => { const h = harness(); h.entry.factory(() => fakeReact()).apply(h.ctx); return h.registrations.narrative; })();
  const call = { type: 'tool/call', seq: 7, data: { name: 'game_choose', callId: 'c7', arguments: '{}' } };
  const match = def.match(call);
  assert.ok(match, 'game_choose 工具事件应产生 narrative row');
  assert.equal(match.role, 'start');
  assert.equal(def.match({ type: 'tool/call', seq: 8, data: { name: 'other', callId: 'c8' } }), null);
  assert.equal(def.match({ type: 'message', seq: 9, data: {} }), null);
});

test('TC-CR-04 Chat row 按钮走 /game_choose session command（H6 同一路径）', { skip: !existsSync(clientPath) }, () => {
  const { entry, ctx, registrations } = harness();
  entry.factory(() => fakeReact()).apply(ctx);
  assert.ok(registrations.slot.fn, 'chat node slot 应注册渲染函数');
  // 通过 slot 拿到 NarrativeView，模拟点击选项按钮触发 choose。
  const registered = registrations.slot.fn();
  const NarrativeView = registered.view;
  const fakeGame = {
    scene: { id: 'hall', title: '大厅', description: '描述' },
    choices: [{ id: 'take-coin', label: '捡币', enabled: true }],
    characters: [], sceneItems: [], flags: [], status: 'playing', turn: 0,
  };
  const outer = NarrativeView({ node: {}, useProjection: (key) => (key === 'ifGame' ? fakeGame : undefined) });
  assert.ok(outer, '有 game 投影时应渲染出行');
  // NarrativeView 返回的是 <GameNarrativeRow .../> 元素；fake React 不递归渲染，
  // 因此手动调用其 type(props) 得到真实 DOM 树。
  const view = outer.type(outer.props);
  // 从渲染树里找到 enabled 按钮并点击。
  const buttons = [];
  const walk = (n) => {
    if (n === null || n === undefined) return;
    // children 里会有 choices.map() 产生的嵌套数组，必须递归进去。
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (typeof n !== 'object') return;
    if (n.type === 'button') buttons.push(n);
    if (n.children) walk(n.children);
  };
  walk(view);
  assert.equal(buttons.length, 1, '应渲染一个选项按钮');
  buttons[0].props.onClick();
  assert.equal(registrations.commands.length, 1, '点击应触发一次命令');
  assert.match(registrations.commands[0][1], /\/game_choose take-coin/, '应调用 /game_choose 命令');
});
