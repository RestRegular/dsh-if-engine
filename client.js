/*
 * dsh-if-engine — Client half.
 * H4 / 记忆 7266ccbd: the whole file is wrapped in an IIFE so no top-level
 * const/let leaks into the shared <script> batch of DSH's web boot.
 *
 * H5: this module NEVER folds session events by itself. The single source of
 * truth is the Host SessionProjection `ifGame` (wire.view of GameStateView).
 * Both the Chat row and the dedicated GamePanel only READ that projection via
 * useProjection('ifGame'); the narrative Definition reads game_* tool results
 * only to decide WHERE a narrative row belongs (identity/anchor).
 *
 * H6 / H7: buttons call the Host GameService through the same session commands
 * the agent tools use — /game_choose, /game_start — no new event type.
 */
;(function () {
  'use strict'

  var MODULE_ID = '@restregular/dsh-if-engine'
  var NS = 'ifEngine'
  var PANEL_ID = 'dsh-if-engine.game'
  var TAB_ID = 'dsh-if-engine.game'
  var TOOL_START = 'game_start'
  var TOOL_CHOOSE = 'game_choose'
  var TOOL_ROLL = 'game_roll'
  var TOOL_STATUS = 'game_status'
  var GAME_TOOLS = [TOOL_START, TOOL_CHOOSE, TOOL_ROLL, TOOL_STATUS]

  if (!window.__ModuleLoader__ || typeof window.__ModuleLoader__.load !== 'function') {
    return
  }

  window.__ModuleLoader__.load({
    id: MODULE_ID,
    factory: function (require) {
      var React = require('react')
      var h = React.createElement
      var useCallback = React.useCallback
      var useEffect = React.useEffect
      var useMemo = React.useMemo
      var useState = React.useState

      function prefix(x) { return 'dsh-if-' + x }

      /* ---------- locale dictionaries (visible copy, H8) ---------- */
      var en = {
        'scene.title': 'Scene',
        'choice.available': 'Your move',
        'choice.disabled': 'Unavailable',
        'choice.retry': 'Try again',
        'dice.result': 'Dice result',
        'dice.pass': 'Success',
        'dice.fail': 'Failure',
        'game.ended': 'The story ends:',
        'error.NOT_STARTED': 'The game has not started yet.',
        'error.CHOICE_UNAVAILABLE': 'That choice is not available now.',
        'error.commandFailed': 'Command failed: {message}',
        'error.commandUnavailable': 'Game commands are not available in this session.',
        'panel': 'Game',
        'panel.list': 'Game panel',
        'panel.title': 'Text adventure',
        'panel.noSession': 'Open a session to play.',
        'panel.notStarted': 'No game in progress. Start a game to play.',
        'panel.start': 'Start game',
        'panel.starting': 'Starting…',
        'panel.turn': 'Turn {turn}',
        'panel.characters': 'Characters',
        'panel.inventory': 'Inventory',
        'panel.attributes': 'Attributes',
        'panel.noInventory': 'Empty',
        'panel.player': 'You',
        'panel.scene': 'Scene'
      }
      var zh = {
        'scene.title': '场景',
        'choice.available': '请选择',
        'choice.disabled': '暂不可用',
        'choice.retry': '再试一次',
        'dice.result': '掷骰结果',
        'dice.pass': '成功',
        'dice.fail': '失败',
        'game.ended': '故事结束：',
        'error.NOT_STARTED': '游戏尚未开始。',
        'error.CHOICE_UNAVAILABLE': '当前无法选择该选项。',
        'error.commandFailed': '命令执行失败：{message}',
        'error.commandUnavailable': '当前会话无法使用游戏命令。',
        'panel': '游戏',
        'panel.list': '游戏面板',
        'panel.title': '文字冒险',
        'panel.noSession': '打开一个会话即可开始游戏。',
        'panel.notStarted': '当前没有进行中的游戏，点击开始游戏。',
        'panel.start': '开始游戏',
        'panel.starting': '开始中…',
        'panel.turn': '第 {turn} 回合',
        'panel.characters': '角色',
        'panel.inventory': '背包',
        'panel.attributes': '属性',
        'panel.noInventory': '空',
        'panel.player': '你',
        'panel.scene': '场景'
      }

      /* ---------- pure view helpers (mirror of contracts §11) ---------- */
      function narrativeOf(result) {
        if (!result || !result.ok) return null
        var blocks = result.value && result.value.content
        if (!Array.isArray(blocks)) return null
        for (var i = 0; i < blocks.length; i++) {
          if (blocks[i] && blocks[i].kind === 'text' && typeof blocks[i].text === 'string') {
            return blocks[i].text
          }
        }
        return null
      }

      function toolNameOf(event) {
        if (event.type === 'tool/call') {
          return event.data && event.data.name ? event.data.name : ''
        }
        if (event.type === 'tool/result') {
          var message = event.data && event.data.message
          return message && message.source && message.source.name ? message.source.name : ''
        }
        return ''
      }

      function callIdOf(event) {
        if (event.type === 'tool/call') return String(event.data.callId)
        var message = event.data && event.data.message
        return String(message && message.source && message.source.callId)
      }

      function fmt(t, key, params) {
        if (!t) return key
        var text = t(key)
        if (params) {
          Object.keys(params).forEach(function (name) {
            text = text.split('{' + name + '}').join(String(params[name]))
          })
        }
        return text
      }

      function gameOf(projection) {
        if (!projection) return undefined
        return projection
      }

      /* RemoteResult<CommandExecution> shape (verified in dsh-commands):
       *   command name unresolved -> execute() resolves to undefined
       *   success -> result.value.result.kind === 'success'
       *   failure -> result.value.result.kind === 'error', text in .text
       * Legacy Result {ok:false,error:{code,message}} is still accepted for
       * older hosts / the QA fake harness. */
      function commandError(t, result, fallbackKey) {
        if (result === undefined) {
          return fmt(t, 'error.commandUnavailable')
        }
        var exec = result && result.value
        if (exec && exec.result && typeof exec.result === 'object') {
          if (exec.result.kind === 'success') return ''
          if (exec.result.kind === 'error') {
            var label = fmt(t, fallbackKey || 'error.commandFailed')
            var text = exec.result.text || ''
            return text ? label + ' ' + text : label
          }
        }
        if (result && result.ok === false) {
          var code = result.error && result.error.code ? 'error.' + result.error.code : ''
          var fallback = result.error && result.error.message ? result.error.message : ''
          var key = code || (fallbackKey || 'error.commandFailed')
          var localized = fmt(t, key)
          return fallback ? localized + ' ' + fallback : localized
        }
        return ''
      }

      /* ---------- shared components ---------- */
      function SceneView(props) {
        var t = props.t
        var scene = props.scene
        if (!scene) return null
        return h('div', { className: prefix('scene') },
          h('div', { className: prefix('scene-label') }, t ? t('panel.scene') : 'Scene'),
          h('div', { className: prefix('scene-title') }, String(scene.title || '')),
          h('div', { className: prefix('scene-desc') }, String(scene.description || ''))
        )
      }

      function DiceResult(props) {
        var dice = props.dice
        var t = props.t
        if (!dice) return null
        var rolls = Array.isArray(dice.rolls) ? dice.rolls.join(' + ') : ''
        var outcome = t ? t(dice.pass ? 'dice.pass' : 'dice.fail') : (dice.pass ? 'Success' : 'Failure')
        // Dynamic values are rendered as their own text nodes so they remain
        // visible regardless of the active locale/template; the localized
        // label is a separate prefix (H8: visible copy still goes through t).
        return h('div', { className: prefix('dice'), 'data-pass': dice.pass ? 'true' : 'false' },
          h('span', { className: prefix('dice-label') }, t ? t('dice.result') : 'Dice result'),
          h('span', { className: prefix('dice-value') },
            String(dice.dice || dice.expression || ''), ' → ', rolls,
            ' + ', String(dice.modifier || 0), ' = ', String(dice.total),
            ' / ', String(dice.difficulty), ' — ', outcome)
        )
      }

      function ChoiceList(props) {
        var choices = props.choices || []
        var t = props.t
        var onChoose = props.onChoose
        var busy = props.busy
        if (!choices.length) return null
        return h('div', { className: prefix('choices'), role: 'group' },
          h('div', { className: prefix('choices-label') }, t ? t('choice.available') : 'Your move'),
          choices.map(function (choice) {
            var enabled = choice.enabled !== false && !busy
            var label = String(choice.label || choice.id)
            return h('button', {
              key: choice.id,
              type: 'button',
              className: prefix('choice'),
              'data-choice': choice.id,
              disabled: !enabled,
              title: choice.enabled === false && t ? t('choice.disabled') : undefined,
              onClick: enabled ? function () { onChoose(choice.id) } : undefined
            }, label)
          })
        )
      }

      function StartButton(props) {
        var t = props.t
        var onStart = props.onStart
        var busy = props.busy
        return h('button', {
          type: 'button',
          className: prefix('start'),
          'data-action': 'start',
          disabled: !!busy,
          onClick: busy ? undefined : onStart
        }, t ? t(busy ? 'panel.starting' : 'panel.start') : (busy ? 'Starting…' : 'Start game'))
      }

      /* ---------- Chat row (kept alongside the dedicated panel) ---------- */
      function GameNarrativeRow(props) {
        var t = props.t
        var useProjection = props.useProjection
        var choose = props.choose
        var start = props.start
        var game = gameOf(useProjection ? useProjection('ifGame') : undefined)
        var busyState = useState(false)
        var errorState = useState('')
        var setBusy = busyState[1]
        var setError = errorState[1]

        var invoke = useCallback(function (run) {
          setError('')
          setBusy(true)
          Promise.resolve(run()).then(function (result) {
            setBusy(false)
            var message = commandError(t, result)
            if (message) setError(message)
          }, function (err) {
            setBusy(false)
            setError(fmt(t, 'error.commandFailed', { message: String((err && err.message) || err) }))
          })
        }, [t])

        var chooseRef = useCallback(function (choiceId) {
          invoke(function () { return choose(choiceId) })
        }, [invoke, choose])

        var choices = useMemo(function () {
          return game && Array.isArray(game.choices) ? game.choices : []
        }, [game])

        return h('div', { className: prefix('row') },
          h('div', { className: prefix('card') },
            game ? SceneView({ scene: game.scene, t: t }) : null,
            game ? DiceResult({ dice: game.lastCheck, t: t }) : null,
            game && game.status === 'ended'
              ? h('div', { className: prefix('ended') },
                  t ? t('game.ended') : 'Game over',
                  h('span', { className: prefix('ended-outcome') }, String(game.outcome || '')))
              : null,
            game && game.status === 'playing'
              ? ChoiceList({ choices: choices, t: t, busy: busyState[0], onChoose: chooseRef })
              : null,
            !game ? StartButton({ t: t, busy: busyState[0], onStart: function () { invoke(start) } }) : null,
            errorState[0] ? h('div', { className: prefix('error'), role: 'alert' }, errorState[0]) : null
          )
        )
      }

      /* ---------- dedicated GamePanel (v0.2.0 main path) ---------- */
      function CharSection(props) {
        var chars = props.characters || []
        var t = props.t
        if (!chars.length) return null
        return h('div', { className: prefix('panel-chars') },
          h('div', { className: prefix('panel-section-title') }, t ? t('panel.characters') : 'Characters'),
          h('div', { className: prefix('char-grid') }, chars.map(function (c) {
            var attrs = c.attributes || {}
            var inv = c.inventory || []
            return h('div', { key: c.id, className: prefix('char-card'), 'data-player': c.isPlayer ? 'true' : 'false' },
              h('div', { className: prefix('char-name') },
                String(c.name || c.id),
                c.isPlayer ? h('span', { className: prefix('char-you') }, t ? t('panel.player') : 'You') : null),
              h('div', { className: prefix('char-sub') }, t ? t('panel.attributes') : 'Attributes'),
              h('div', { className: prefix('char-attrs') },
                Object.keys(attrs).map(function (k) {
                  return h('span', { key: k, className: prefix('attr') }, k + ': ' + String(attrs[k]))
                })),
              h('div', { className: prefix('char-sub') }, t ? t('panel.inventory') : 'Inventory'),
              inv.length
                ? h('div', { className: prefix('char-inv') }, inv.map(function (item) {
                    return h('span', { key: item, className: prefix('item') }, String(item))
                  }))
                : h('div', { className: prefix('char-empty') }, t ? t('panel.noInventory') : 'Empty')
            )
          }))
        )
      }

      function GamePanel(props) {
        var t = props.t
        var useProjection = props.useProjection
        var choose = props.choose
        var start = props.start
        var game = gameOf(useProjection ? useProjection('ifGame') : undefined)
        var busyState = useState(false)
        var errorState = useState('')
        var setBusy = busyState[1]
        var setError = errorState[1]

        var invoke = useCallback(function (run) {
          setError('')
          setBusy(true)
          Promise.resolve(run()).then(function (result) {
            setBusy(false)
            var message = commandError(t, result)
            if (message) setError(message)
          }, function (err) {
            setBusy(false)
            setError(fmt(t, 'error.commandFailed', { message: String((err && err.message) || err) }))
          })
        }, [t])

        var chooseRef = useCallback(function (choiceId) {
          invoke(function () { return choose(choiceId) })
        }, [invoke, choose])

        var header = h('div', { className: prefix('panel-header') },
          h('div', { className: prefix('panel-title') }, t ? t('panel.title') : 'Text adventure'),
          game ? h('div', { className: prefix('panel-turn') },
            fmt(t, 'panel.turn', { turn: game.turn == null ? 0 : game.turn })) : null
        )

        if (!game) {
          return h('div', { className: prefix('panel') },
            header,
            h('div', { className: prefix('panel-empty') },
              h('div', {}, t ? t('panel.notStarted') : 'No game in progress.'),
              StartButton({ t: t, busy: busyState[0], onStart: function () { invoke(start) } })),
            errorState[0] ? h('div', { className: prefix('error'), role: 'alert' }, errorState[0]) : null
          )
        }

        var choices = Array.isArray(game.choices) ? game.choices : []
        var ended = game.status === 'ended'

        return h('div', { className: prefix('panel') },
          header,
          h('div', { className: prefix('panel-body') },
            h('div', { className: prefix('panel-main') },
              SceneView({ scene: game.scene, t: t }),
              DiceResult({ dice: game.lastCheck, t: t }),
              ended
                ? h('div', { className: prefix('ended') },
                    t ? t('game.ended') : 'Game over',
                    h('span', { className: prefix('ended-outcome') }, String(game.outcome || '')))
                : ChoiceList({ choices: choices, t: t, busy: busyState[0], onChoose: chooseRef })),
            CharSection({ characters: game.characters, t: t })),
          errorState[0] ? h('div', { className: prefix('error'), role: 'alert' }, errorState[0]) : null
        )
      }

      /* ---------- definition: one narrative row per game_* tool result ---------- */
      var narrativeDefinition = {
        kind: 'if-narrative',
        target: 'chat',
        match: function (event) {
          if (event.type !== 'tool/call' && event.type !== 'tool/result') return null
          var name = toolNameOf(event)
          if (GAME_TOOLS.indexOf(name) === -1) return null
          return {
            id: callIdOf(event),
            role: event.type === 'tool/call' ? 'start' : 'update'
          }
        },
        start: function (context, match) {
          return { seq: match.event.seq, text: narrativeOf(match.event) }
        },
        update: function (context, match) {
          var text = narrativeOf(match.event)
          return text === null ? context.state : { seq: match.event.seq, text: text }
        },
        buildViewNode: function (context) {
          var state = context.state
          if (state === undefined) return null
          var start = context.start
          return {
            key: context.key,
            kind: 'if-narrative',
            id: context.id,
            target: 'chat',
            anchorSeq: start ? start.event.seq : state.seq,
            location: start ? start.location : { kind: 'unresolved' },
            visibility: 'visible',
            data: { seq: state.seq, text: state.text || '' }
          }
        }
      }

      return {
        inject: ['slots', 'locale', 'remote', 'remote.commands', 'uiConversation', 'sessions'],
        apply: function (ctx) {
          ctx.effect(function () {
            return ctx.locale.register(NS, { en: en, zh: zh })
          }, MODULE_ID + ': locale')

          ctx.effect(function () {
            return ctx.uiConversation.events.register(narrativeDefinition)
          }, MODULE_ID + ': narrative definition')

          /* /game_choose and /game_start go through the same Host GameService
           * methods the agent tools call. execute() has three business args
           * (sessionId, line, attachments) — verified in dsh-client-ui-plan.
           * No fake "game command unavailable" guard here: session id is
           * resolved at click time by sessionIdOf; an unavailable command is
           * reported by commandError from the real RemoteResult. */
          function runCommand(sessionId, line) {
            if (!ctx.remote || !ctx.remote.commands) {
              return Promise.resolve(undefined)
            }
            try {
              return Promise.resolve(ctx.remote.commands.execute(sessionId, line, []))
            } catch (e) {
              return Promise.resolve(undefined)
            }
          }
          function choose(sessionId, choiceId) {
            return runCommand(sessionId, '/game_choose ' + choiceId)
          }
          function start(sessionId) {
            return runCommand(sessionId, '/game_start')
          }

          var t = ctx.locale.bind(NS)

          /* Session id resolution, in priority order:
           * 1) session-scoped slots (sidebar.right.pane.tab, chat node) get
           *    props.sessionId injected by the framework;
           * 2) root-scoped `main` has no sessionId — resolve the main-view
           *    session from the sessions list (dsh-client-ui-session's
           *    retainedBy.mainView > 0 algorithm) via props.useSessions or
           *    the injected `sessions` service;
           * 3) no fake "current session" service — no such service exists
           *    anywhere in DSH.
           * Read at click time so a late-mounted session still resolves. */
          var sessionsSvc
          try {
            ctx.inject(['sessions'], function (svc) {
              sessionsSvc = svc && svc.get ? svc.get('sessions') : undefined
            })
          } catch (e) { /* optional service absent in embeddings */ }
          function mainViewSessionId() {
            var svc = sessionsSvc || ctx.sessions
            if (!svc && ctx.get) {
              try { svc = ctx.get('sessions') } catch (e) { /* absent */ }
            }
            if (!svc || !svc.list || !svc.list.getSnapshot) return undefined
            var state = svc.list.getSnapshot()
            var byId = state && state.byId
            if (!byId) return undefined
            var ids = Object.keys(byId)
            for (var i = 0; i < ids.length; i++) {
              var retained = byId[ids[i]] && byId[ids[i]].retainedBy
              if (retained && (retained.mainView || 0) > 0) return ids[i]
            }
            return undefined
          }
          function sessionIdOf(props) {
            if (props && props.sessionId) return props.sessionId
            var fromHook = props && props.useSessions
              ? props.useSessions(function (s) {
                  var byId = (s && s.byId) || {}
                  var ids = Object.keys(byId)
                  for (var i = 0; i < ids.length; i++) {
                    var retained = byId[ids[i]] && byId[ids[i]].retainedBy
                    if (retained && (retained.mainView || 0) > 0) return ids[i]
                  }
                  return undefined
                })
              : undefined
            if (fromHook) return fromHook
            return mainViewSessionId()
          }
          function actionsOf(props) {
            return {
              choose: function (choiceId) { return choose(sessionIdOf(props), choiceId) },
              start: function () { return start(sessionIdOf(props)) }
            }
          }

          /* ---------- Chat row (kept) ---------- */
          var NarrativeView = function (props) {
            var actions = actionsOf(props)
            return h(GameNarrativeRow, {
              t: t,
              useProjection: props.useProjection,
              choose: actions.choose,
              start: actions.start
            })
          }
          ctx.slots.inject('conversation.chat.node', function () {
            return ctx.slots.register({
              name: 'conversation.chat.node',
              key: 'if-narrative',
              locale: NS
            }, NarrativeView)
          })

          /* ---------- Dedicated panel (v0.2.0) ---------- */
          var PanelView = function (props) {
            var actions = actionsOf(props)
            return h(GamePanel, {
              t: t,
              useProjection: props.useProjection,
              choose: actions.choose,
              start: actions.start
            })
          }
          var CompactPanel = function (props) {
            var actions = actionsOf(props)
            return h(GamePanel, {
              t: t,
              useProjection: props.useProjection,
              choose: actions.choose,
              start: actions.start
            })
          }
          var PanelTitle = function () {
            return h('span', null, t ? t('panel') : 'Game')
          }
          var PanelIcon = function () {
            return h('span', { className: prefix('panel-icon') }, '\u25B6')
          }

          ctx.slots.inject('sidebar.right.pane.tab', function () {
            return ctx.slots.register({ name: 'sidebar.right.pane.tab', key: TAB_ID, locale: NS }, CompactPanel)
          })
          ctx.slots.inject('sidebar.right.pane.tab.title', function () {
            return ctx.slots.register({ name: 'sidebar.right.pane.tab.title', key: TAB_ID, locale: NS }, PanelTitle)
          })
          ctx.slots.inject('main', function () {
            return ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS }, PanelView)
          })
          ctx.slots.inject('sidebar.panellist', function () {
            return ctx.slots.register({
              name: 'sidebar.panellist', id: PANEL_ID, order: 6,
              label: function () { return t ? t('panel.list') : 'Game panel' }, locale: NS
            }, PanelIcon)
          })
        }
      }
    }
  })
})()
