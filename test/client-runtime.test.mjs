// TC-CR：L3 Client 运行时测试——用假 window/module table 加载 client.js 的 IIFE，
// 验证 H4(IIFE)/H5(只读投影)/H6(同一命令)/H7(无新事件类型)/H8(locale)。
// v0.2.0 面板：模拟新 slot 的 register 调用，验证 GamePanel 渲染 + 按钮命令 + 场景态。
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT } from './helpers.mjs';

const clientPath = path.resolve(ROOT, 'client.js');
const sourcePresent = existsSync(clientPath);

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

/** fake ctx：slot.inject 记录注册；slot.register 返回带 view 的注册结果。 */
function harness() {
  const entry = loadClientEntry();
  const registrations = {
    locale: null,
    narrative: null,
    slots: [],       // [{slot, fn}]
    registered: [],  // {def, view} —— 所有 slots.register 的返回值
    commands: [],
  };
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
        registrations.slots.push({ slot, fn });
        return () => {};
      },
      register: (def, view) => {
        const rec = { def, view };
        registrations.registered.push(rec);
        return rec;
      },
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

/** 取某个 slot 的渲染函数（兼容旧版 slot 单注册与新版多注册）。 */
function slotFn(registrations, slotName) {
  const hit = registrations.slots.find((s) => s.slot === slotName);
  return hit?.fn ?? null;
}

/** 从 fake React 渲染树里收集所有 button / text 节点。 */
function collect(tree) {
  const buttons = [];
  const texts = [];
  const walk = (n) => {
    if (n === null || n === undefined) return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (typeof n !== 'object') { if (typeof n === 'string' || typeof n === 'number') texts.push(String(n)); return; }
    if (n.type === 'button') buttons.push(n);
    if (n.children) walk(n.children);
    // fake React 把 props 里的文本当 children 传入；有些组件直接放 props.text
    if (n.props?.text) texts.push(String(n.props.text));
  };
  walk(tree);
  return { buttons, texts };
}

/** 手动展开 fake React 元素：外层组件 type(props) 得到真实 DOM 树。 */
function render(element) {
  if (!element || typeof element !== 'object') return element;
  if (typeof element.type === 'function') return element.type(element.props);
  return element;
}

/* ------------------------------------------------------------------ *
 * v1 既有 Chat row 用例（回归保护）
 * ------------------------------------------------------------------ */

test('TC-CR-01 client.js 以 IIFE 加载并向 module loader 注册', { skip: !sourcePresent }, () => {
  const { entry } = harness();
  assert.ok(entry, 'client.js 应调用 __ModuleLoader__.load');
  assert.equal(entry.id, '@restregular/dsh-if-engine');
  assert.equal(typeof entry.factory, 'function');
});

test('TC-CR-02 apply 注册 locale / narrative 定义 / chat slot', { skip: !sourcePresent }, () => {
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
  assert.ok(registrations.slots.some((s) => s.slot === 'conversation.chat.node'), '应注册 chat node slot');
});

test('TC-CR-03 narrative 定义只认 game_* 工具事件（H7 无新事件类型）', { skip: !sourcePresent }, () => {
  const { entry, ctx, registrations } = harness();
  entry.factory(() => fakeReact()).apply(ctx);
  const def = registrations.narrative;
  const call = { type: 'tool/call', seq: 7, data: { name: 'game_choose', callId: 'c7', arguments: '{}' } };
  const match = def.match(call);
  assert.ok(match, 'game_choose 工具事件应产生 narrative row');
  assert.equal(match.role, 'start');
  assert.equal(def.match({ type: 'tool/call', seq: 8, data: { name: 'other', callId: 'c8' } }), null);
  assert.equal(def.match({ type: 'message', seq: 9, data: {} }), null);
});

test('TC-CR-04 Chat row 按钮走 /game_choose session command（H6 同一路径）', { skip: !sourcePresent }, () => {
  const { entry, ctx, registrations } = harness();
  entry.factory(() => fakeReact()).apply(ctx);
  const fn = slotFn(registrations, 'conversation.chat.node');
  assert.ok(fn, 'chat node slot 应注册渲染函数');
  const registered = fn();
  const NarrativeView = registered.view;
  const fakeGame = {
    scene: { id: 'hall', title: '大厅', description: '描述' },
    choices: [{ id: 'take-coin', label: '捡币', enabled: true }],
    characters: [], sceneItems: [], flags: [], status: 'playing', turn: 0,
  };
  const outer = NarrativeView({ node: {}, useProjection: (key) => (key === 'ifGame' ? fakeGame : undefined) });
  assert.ok(outer, '有 game 投影时应渲染出行');
  const view = render(outer);
  const { buttons } = collect(view);
  assert.equal(buttons.length, 1, '应渲染一个选项按钮');
  buttons[0].props.onClick();
  assert.equal(registrations.commands.length, 1, '点击应触发一次命令');
  assert.match(registrations.commands[0][1], /\/game_choose take-coin/, '应调用 /game_choose 命令');
});

/* ------------------------------------------------------------------ *
 * v0.2.0 面板专用界面用例（frontend 交付后自动启用）
 * TODO(frontend)：四个 slot 用精确名注册（见 PANEL_SLOTS / client-static TC-S-03）：
 *   sidebar.right.pane.tab / .tab.title / main / sidebar.panellist
 * harness 通过以上 slot 的 inject().view 拿到渲染函数。
 * ------------------------------------------------------------------ */

const PANEL_SLOTS = [
  'sidebar.right.pane.tab',
  'sidebar.right.pane.tab.title',
  'main',
  'sidebar.panellist',
];

/** 面板代码是否已落盘：frontend 交付这些 slot 注册后，面板用例自动从 skip 转为真执行。 */
function panelDelivered() {
  if (!sourcePresent) return false;
  const code = readFileSync(clientPath, 'utf8');
  return PANEL_SLOTS.some((slot) => code.includes(slot));
}
const PANEL_SKIP = { skip: !panelDelivered() };

const panelGame = {
  definitionId: 'demo-dungeon',
  scene: { id: 'hall', title: '大厅', description: '火把映着斑驳的石壁。' },
  choices: [
    { id: 'open-door', label: '推开沉重的门', enabled: true },
    { id: 'take-coin', label: '捡起古币', enabled: false },
  ],
  characters: [
    { id: 'player', name: '冒险者', isPlayer: true, attributes: { str: 10, luck: 3 }, inventory: ['torch'] },
  ],
  sceneItems: ['coin'],
  flags: [],
  lastCheck: { dice: '1d20', rolls: [13], modifier: 10, difficulty: 12, total: 23, pass: true },
  status: 'playing',
  turn: 2,
};

/** 取面板渲染器：按 slot 名找 inject().view；若 frontend 只在 main 上渲染完整面板则回退。 */
function panelView(registrations, slotName) {
  const fn = slotFn(registrations, slotName);
  if (!fn) return null;
  const registered = fn();
  return registered?.view ?? null;
}

test('TC-CR-05 面板四 slot 已注册（v0.2.0）', PANEL_SKIP, () => {
  const { entry, ctx, registrations } = harness();
  entry.factory(() => fakeReact()).apply(ctx);
  for (const slot of PANEL_SLOTS) {
    assert.ok(slotFn(registrations, slot), `缺少 panel slot 注册：${slot}`);
  }
});

test('TC-CR-06 GamePanel 渲染场景/选项/骰子/属性背包', PANEL_SKIP, () => {
  const { entry, ctx, registrations } = harness();
  entry.factory(() => fakeReact()).apply(ctx);
  const View = panelView(registrations, 'main') ?? panelView(registrations, 'sidebar.right.pane.tab');
  assert.ok(View, '应能拿到 GamePanel 渲染器');
  const view = render(View({ useProjection: (key) => (key === 'ifGame' ? panelGame : undefined) }));
  const { texts } = collect(view);
  const all = texts.join(' ');
  assert.match(all, /大厅|火把/, '应渲染场景标题/描述');
  assert.match(all, /推开沉重的门|捡起古币/, '应渲染选项');
  assert.match(all, /1d20|23/, '应渲染骰子结果');
  assert.match(all, /冒险者|10|torch/, '应渲染角色属性/背包');
});

test('TC-CR-07 面板选项按钮走 /game_choose（H6）', PANEL_SKIP, () => {
  const { entry, ctx, registrations } = harness();
  entry.factory(() => fakeReact()).apply(ctx);
  const View = panelView(registrations, 'main') ?? panelView(registrations, 'sidebar.right.pane.tab');
  const view = render(View({ useProjection: (key) => (key === 'ifGame' ? panelGame : undefined) }));
  const { buttons } = collect(view);
  const chooseBtn = buttons.find((b) => b.props['data-choice'] === 'open-door');
  assert.ok(chooseBtn, '应找到 data-choice="open-door" 的可点击选项');
  assert.equal(chooseBtn.props.disabled, false);
  chooseBtn.props.onClick();
  assert.equal(registrations.commands.length, 1);
  assert.match(registrations.commands[0][1], /\/game_choose open-door/);
});

test('TC-CR-08 面板开始按钮走 /game_start（H6，按 frontend v0.2 约定收紧）', PANEL_SKIP, () => {
  const { entry, ctx, registrations } = harness();
  entry.factory(() => fakeReact()).apply(ctx);
  const View = panelView(registrations, 'main') ?? panelView(registrations, 'sidebar.right.pane.tab');
  // frontend 约定：无游戏投影（null/undefined）时显示开始按钮。
  const view = render(View({ useProjection: () => null }));
  const { buttons } = collect(view);
  const startBtn = buttons.find((b) => b.props['data-action'] === 'start');
  assert.ok(startBtn, '无投影时应显示 data-action="start" 的开始按钮');
  assert.equal(startBtn.props.type, 'button');
  assert.equal(startBtn.props.disabled, false, '非 busy 时开始按钮应可点击');
  assert.ok(collect(startBtn).texts.includes('panel.start'), '文案应走 locale panel.start');
  startBtn.props.onClick();
  assert.equal(registrations.commands.length, 1, '点击开始按钮应触发一次命令');
  assert.match(registrations.commands[0][1], /^\/game_start$/, '开始按钮应调用 /game_start');
});

test('TC-CR-12 有投影时面板不显示开始按钮（frontend v0.2 约定）', PANEL_SKIP, () => {
  const { entry, ctx, registrations } = harness();
  entry.factory(() => fakeReact()).apply(ctx);
  const View = panelView(registrations, 'main') ?? panelView(registrations, 'sidebar.right.pane.tab');
  const view = render(View({ useProjection: (key) => (key === 'ifGame' ? panelGame : undefined) }));
  const { buttons } = collect(view);
  assert.equal(buttons.some((b) => b.props['data-action'] === 'start'), false, '有游戏投影时不应显示开始按钮');
});

test('TC-CR-09 终局态显示结局文本', PANEL_SKIP, () => {
  const { entry, ctx, registrations } = harness();
  entry.factory(() => fakeReact()).apply(ctx);
  const View = panelView(registrations, 'main') ?? panelView(registrations, 'sidebar.right.pane.tab');
  const ended = { ...panelGame, status: 'ended', outcome: '你带着秘密离开了地牢。' };
  const view = render(View({ useProjection: (key) => (key === 'ifGame' ? ended : undefined) }));
  const { texts } = collect(view);
  assert.match(texts.join(' '), /你带着秘密离开了地牢/, '终局应显示 outcome');
  const { buttons } = collect(view);
  const chooseBtn = buttons.find((b) => /推开沉重的门/.test(collect(b).texts.join(' ')));
  if (chooseBtn) assert.equal(chooseBtn.props.disabled, true, '终局不应有可点击选项');
});

test('TC-CR-10 选项 disabled 态：when=false 的选项不可点击', PANEL_SKIP, () => {
  const { entry, ctx, registrations } = harness();
  entry.factory(() => fakeReact()).apply(ctx);
  const View = panelView(registrations, 'main') ?? panelView(registrations, 'sidebar.right.pane.tab');
  const view = render(View({ useProjection: (key) => (key === 'ifGame' ? panelGame : undefined) }));
  const { buttons } = collect(view);
  const disabledBtn = buttons.find((b) => b.props['data-choice'] === 'take-coin');
  assert.ok(disabledBtn, '应渲染带 data-choice="take-coin" 的选项按钮');
  assert.equal(disabledBtn.props.disabled, true, 'when=false 的选项应 disabled');
  assert.equal(disabledBtn.props.onClick, undefined, '禁用选项不应绑定 onClick');
});

test('TC-CR-11 无 projection 时空态不崩', PANEL_SKIP, () => {
  const { entry, ctx, registrations } = harness();
  entry.factory(() => fakeReact()).apply(ctx);
  for (const slot of PANEL_SLOTS) {
    const View = panelView(registrations, slot);
    if (!View) continue;
    // 投影缺失、props 缺省都不应抛异常。
    assert.doesNotThrow(() => render(View({})), `${slot} 空 props 不应崩`);
    assert.doesNotThrow(() => render(View({ useProjection: () => undefined })), `${slot} 空投影不应崩`);
  }
});
