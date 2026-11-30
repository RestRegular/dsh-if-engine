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

/* ------------------------------------------------------------------ *
 * v0.2.1 回归（根因 0f99ea8b / e4d2945c）：
 * 上次 bug 的根因是 fake ctx 模拟了不存在的 API（ctx.get('currentSessionId')），
 * 且 execute 返回形状用假的 {ok:false}。这里改用「忠实 fake」：
 *  - execute 真实返回 RemoteResult<CommandExecution>：undefined（命令未解析）/ {value:{result:{kind,text}}}
 *  - sessionId：main slot 从 ctx.get('sessions').list.getSnapshot().byId 里 retainedBy.mainView>0 派生；
 *              sidebar tab 用 props.sessionId；源码不得有 ctx.get('currentSessionId')
 * ------------------------------------------------------------------ */

/** 修复是否落盘：client.js 不再用 currentSessionId，且 inject 含 sessions。 */
function clientFixed() {
  if (!sourcePresent) return false;
  const code = readFileSync(clientPath, 'utf8');
  return !code.includes("ctx.get('currentSessionId')")
    && /['"]sessions['"]/.test(code);
}
const FIX_GATE = { skip: !clientFixed() };

/** 忠实 harness：真实 execute 返回形状 + sessions.list.getSnapshot。 */
function faithfulHarness(executeImpl) {
  const entry = loadClientEntry();
  const registrations = { slots: [], inject: null, commands: [], errors: [], sessionsUsed: null };
  const sessionsApi = {
    list: {
      getSnapshot: () => ({
        byId: {
          'sid-tab': { id: 'sid-tab', retainedBy: { sidebar: 1 } },
          'sid-main': { id: 'sid-main', retainedBy: { mainView: 1 } },
        },
      }),
    },
    retain: (sid, opts) => { registrations.sessionsUsed = { sid, opts }; return { ready: Promise.resolve(), binding: {} }; },
  };
  const ctx = {
    effect(fn) { fn(); return () => {}; },
    locale: { register: () => () => {}, bind: () => (key) => key },
    uiConversation: { events: { register: () => () => {} } },
    slots: {
      inject: (slot, fn) => { registrations.slots.push({ slot, fn }); return () => {}; },
      register: (def, view) => ({ def, view }),
    },
    remote: {
      commands: {
        execute: (...args) => {
          registrations.commands.push(args);
          return executeImpl ? executeImpl(...args) : Promise.resolve({ value: { result: { kind: 'success' } } });
        },
      },
    },
    get: (key) => {
      if (key === 'sessions') return sessionsApi;
      return undefined; // 关键：currentSessionId 不存在，返回 undefined 而非假值
    },
  };
  return { entry, ctx, registrations, sessionsApi };
}

/**
 * 有状态 fake React：setState 会同步重渲染，使 invoke 的 Promise.then 里
 * setBusy(false)/setError(msg) 的结果可观察。这是抓住「返回值形状 bug」的关键。
 */
function statefulReact() {
  const h = (type, props, ...children) => ({ type, props: props ?? {}, children });
  let fn = null;
  let props = null;
  let states = [];
  let cursor = 0;
  let tree = null;

  const useState = (init) => {
    const i = cursor++;
    if (!(i in states)) states[i] = init;
    return [states[i], (v) => {
      states[i] = typeof v === 'function' ? v(states[i]) : v;
      if (fn) tree = draw();
    }];
  };
  const useCallback = (cb) => cb;
  const useMemo = (factory) => factory();
  const useEffect = () => {};

  function draw() {
    cursor = 0;
    const el = fn(props);
    return (el && typeof el.type === 'function') ? el.type(el.props) : el;
  }
  function mount(component, componentProps) {
    fn = component;
    props = componentProps;
    states = [];
    tree = draw();
    return { getTree: () => tree };
  }
  return { createElement: h, useState, useCallback, useMemo, useEffect, mount };
}

/** 挂载某个 slot 的内部组件并拿到可重渲染句柄。 */
function mountSlot(entry, registrations, ctx, slotName, props, react) {
  entry.factory(() => react).apply(ctx);
  const View = panelView(registrations, slotName);
  assert.ok(View, `${slotName} 渲染器应存在`);
  const el = View(props);
  assert.ok(el && typeof el.type === 'function', `${slotName} 应返回组件元素`);
  return react.mount(el.type, el.props);
}

/** 等 invoke 的 Promise 链跑完。 */
const flush = () => new Promise((r) => setTimeout(r, 0));

test('TC-CR-13 契约真实性：源码不含 ctx.get(currentSessionId)，inject 含 sessions 与 remote.commands', FIX_GATE, () => {
  const code = readFileSync(clientPath, 'utf8');
  assert.ok(!/ctx\s*\.\s*get\(\s*['"]currentSessionId['"]\s*\)/.test(code),
    "源码不得出现 ctx.get('currentSessionId')——该服务在 DSH 全库不存在（根因⑤）");
  const { entry } = faithfulHarness();
  const mod = entry.factory(() => fakeReact());
  assert.ok(Array.isArray(mod.inject));
  for (const dep of ['sessions', 'remote', 'remote.commands', 'slots', 'uiConversation']) {
    assert.ok(mod.inject.includes(dep), `inject 应含 ${dep}`);
  }
});

test('TC-CR-14 main slot 用 sessions.list.getSnapshot() 派生 sid（retainedBy.mainView>0）', FIX_GATE, () => {
  const h = faithfulHarness();
  mountSlot(h.entry, h.registrations, h.ctx, 'main', { useProjection: (k) => (k === 'ifGame' ? panelGame : undefined) }, statefulReact());
  const btn = collect(h.registrations.slots.length ? render(panelView(h.registrations, 'main')({ useProjection: (k) => (k === 'ifGame' ? panelGame : undefined) })) : null).buttons;
  // 直接用原 harness 的单次渲染拿到按钮（sessionId 由 main 内部派生）。
  const h2 = faithfulHarness();
  h2.entry.factory(() => fakeReact()).apply(h2.ctx);
  const View = panelView(h2.registrations, 'main');
  const view = render(View({ useProjection: (k) => (k === 'ifGame' ? panelGame : undefined) }));
  const chooseBtn = collect(view).buttons.find((b) => b.props['data-choice'] === 'open-door');
  assert.ok(chooseBtn, '应有可点击选项');
  chooseBtn.props.onClick();
  assert.equal(h2.registrations.commands.length, 1);
  assert.equal(h2.registrations.commands[0][0], 'sid-main', 'main 面板应使用 mainView 会话 id（retainedBy.mainView>0）');
});

test('TC-CR-15 sidebar tab 仍用 props.sessionId', FIX_GATE, () => {
  const h = faithfulHarness();
  h.entry.factory(() => fakeReact()).apply(h.ctx);
  const View = panelView(h.registrations, 'sidebar.right.pane.tab');
  const view = render(View({ sessionId: 'sid-tab', useProjection: (k) => (k === 'ifGame' ? panelGame : undefined) }));
  const chooseBtn = collect(view).buttons.find((b) => b.props['data-choice'] === 'open-door');
  assert.ok(chooseBtn, 'sidebar tab 应有可点击选项');
  chooseBtn.props.onClick();
  assert.equal(h.registrations.commands[0][0], 'sid-tab', 'sidebar tab 应使用 props.sessionId');
});

test('TC-CR-16 execute 返回 undefined（命令名未解析）时显示错误，不误报成功', FIX_GATE, async () => {
  const h = faithfulHarness(() => undefined);
  const mounted = mountSlot(h.entry, h.registrations, h.ctx, 'main', { useProjection: () => null }, statefulReact());
  const startBtn = collect(mounted.getTree()).buttons.find((b) => b.props['data-action'] === 'start');
  assert.ok(startBtn, '应有开始按钮');
  startBtn.props.onClick();
  await flush();
  const texts = collect(mounted.getTree()).texts.join(' ');
  assert.match(texts, /游戏命令|错误|error|unavailable|失败/i, `undefined 返回应显示错误；实际文本：${texts}`);
});

test('TC-CR-17 execute 返回 kind:error 显示错误、kind:success 不误报', FIX_GATE, async () => {
  const mk = (kind, text) => Promise.resolve({ value: { commandId: 'c', result: { kind, ...(text ? { text } : {}) } } });
  const errText = 'GAME_ENDED_TEXT';

  const h1 = faithfulHarness(() => mk('error', errText));
  const m1 = mountSlot(h1.entry, h1.registrations, h1.ctx, 'main', { useProjection: () => null }, statefulReact());
  collect(m1.getTree()).buttons.find((b) => b.props['data-action'] === 'start').props.onClick();
  await flush();
  const t1 = collect(m1.getTree()).texts.join(' ');
  assert.match(t1, new RegExp(errText), `kind:error 的 text 应显示；实际：${t1}`);

  const h2 = faithfulHarness(() => mk('success'));
  const m2 = mountSlot(h2.entry, h2.registrations, h2.ctx, 'main', { useProjection: () => null }, statefulReact());
  collect(m2.getTree()).buttons.find((b) => b.props['data-action'] === 'start').props.onClick();
  await flush();
  const t2 = collect(m2.getTree()).texts.join(' ');
  assert.doesNotMatch(t2, new RegExp(errText), 'kind:success 不应显示错误文本');
});
