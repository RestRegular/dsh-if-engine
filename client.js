/*
 * dsh-if-engine — Client half.
 * H4 / 记忆 7266ccbd: the whole file is wrapped in an IIFE so no top-level
 * const/let leaks into the shared <script> batch of DSH's web boot.
 *
 * H5: this module NEVER folds session events by itself. The single source of
 * truth is the Host SessionProjection `ifGame` (wire.view of GameStateView).
 * The chat row Definition below only reads game_* tool results to decide
 * WHERE a narrative row belongs (identity/anchor); all displayed scene text,
 * choices and dice come from the projection snapshot.
 *
 * H6 / H7: choice buttons call the Host GameService.choose() through the same
 * `/game_choose` session command the agent tool uses — no new event type.
 */
;(function () {
  'use strict'

  var MODULE_ID = '@restregular/dsh-if-engine'
  var NS = 'ifEngine'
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
        'dice.result': 'Dice: {dice} → {rolls} + {modifier} = {total} vs {difficulty} — {outcome}',
        'dice.pass': 'Success',
        'dice.fail': 'Failure',
        'game.ended': 'The story ends: {outcome}',
        'error.NOT_STARTED': 'The game has not started yet.',
        'error.CHOICE_UNAVAILABLE': 'That choice is not available now.',
        'error.commandFailed': 'Command failed: {message}',
        'error.commandUnavailable': 'Game commands are not available in this session.'
      }
      var zh = {
        'scene.title': '场景',
        'choice.available': '请选择',
        'choice.disabled': '暂不可用',
        'choice.retry': '再试一次',
        'dice.result': '掷骰：{dice} → {rolls} + {modifier} = {total} / 难度 {difficulty} — {outcome}',
        'dice.pass': '成功',
        'dice.fail': '失败',
        'game.ended': '故事结束：{outcome}',
        'error.NOT_STARTED': '游戏尚未开始。',
        'error.CHOICE_UNAVAILABLE': '当前无法选择该选项。',
        'error.commandFailed': '命令执行失败：{message}',
        'error.commandUnavailable': '当前会话无法使用游戏命令。'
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

      /* ---------- components ---------- */
      function SceneView(props) {
        var t = props.t
        var scene = props.scene
        if (!scene) return null
        return h('div', { className: prefix('scene') },
          h('div', { className: prefix('scene-label') }, t ? t('scene.title') : 'Scene'),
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
        return h('div', { className: prefix('dice'), 'data-pass': dice.pass ? 'true' : 'false' },
          h('span', {}, fmt(t, 'dice.result', {
            dice: dice.dice || dice.expression || '',
            rolls: rolls,
            modifier: dice.modifier || 0,
            total: dice.total,
            difficulty: dice.difficulty,
            outcome: outcome
          }))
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
              disabled: !enabled,
              title: choice.enabled === false && t ? t('choice.disabled') : undefined,
              onClick: enabled ? function () { onChoose(choice.id) } : undefined
            }, label)
          })
        )
      }

      function GameNarrativeRow(props) {
        var t = props.t
        var useProjection = props.useProjection
        var choose = props.choose
        var game = gameOf(useProjection ? useProjection('ifGame') : undefined)
        var busy = useState(false)
        var error = useState('')
        var setBusy = busy[1]
        var setError = error[1]

        var chooseRef = useCallback(function (choiceId) {
          setError('')
          setBusy(true)
          Promise.resolve(choose(choiceId)).then(function (result) {
            setBusy(false)
            if (result && result.ok === false) {
              var code = result.error && result.error.code ? 'error.' + result.error.code : ''
              var fallback = result.error && result.error.message ? result.error.message : ''
              setError(fmt(t, code, { message: fallback }) === code ? fallback : fmt(t, code, { message: fallback }))
            }
          }, function (err) {
            setBusy(false)
            setError(fmt(t, 'error.commandFailed', { message: String((err && err.message) || err) }))
          })
        }, [choose, t])

        var choices = useMemo(function () {
          return game && Array.isArray(game.choices) ? game.choices : []
        }, [game])

        if (!game) return null

        return h('div', { className: prefix('row') },
          h('div', { className: prefix('card') },
            SceneView({ scene: game.scene, t: t }),
            DiceResult({ dice: game.lastCheck, t: t }),
            game.status === 'ended'
              ? h('div', { className: prefix('ended') }, fmt(t, 'game.ended', { outcome: game.outcome || '' }))
              : null,
            game.status === 'playing' ? ChoiceList({ choices: choices, t: t, busy: busy[0], onChoose: chooseRef }) : null,
            error[0] ? h('div', { className: prefix('error'), role: 'alert' }, error[0]) : null
          )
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
        inject: ['slots', 'locale', 'remote', 'remote.commands', 'uiConversation'],
        apply: function (ctx) {
          ctx.effect(function () {
            return ctx.locale.register(NS, { en: en, zh: zh })
          }, MODULE_ID + ': locale')

          ctx.effect(function () {
            return ctx.uiConversation.events.register(narrativeDefinition)
          }, MODULE_ID + ': narrative definition')

          /* /game_choose goes through the same Host GameService method the
           * game_choose agent tool calls. TODO(interface): confirm the exact
           * ctx.remote.commands.execute signature / command name with
           * cordis_inspect_query when an inspection-capable env is available.
           * The session id comes from the slot's inject(sessionId) callback. */
          function choose(sessionId, choiceId) {
            if (!sessionId || !ctx.remote || !ctx.remote.commands) {
              return Promise.resolve({
                ok: false,
                error: { code: 'COMMAND_UNAVAILABLE', message: 'game command unavailable' }
              })
            }
            return ctx.remote.commands.execute(sessionId, '/game_choose ' + choiceId, [])
          }

          var t = ctx.locale.bind(NS)
          /* Session-scoped renderers receive standard props automatically:
           * `sessionId` and `useProjection` (mirrors host renderers such as
           * BashRow / AskQuestionRow). Fall back to ctx.get('currentSessionId')
           * when a host/embedding does not pass it. TODO(interface): confirm
           * with a live slot inspection that `useProjection('ifGame')` reaches
           * here. */
          function sessionIdOf(props) {
            if (props && props.sessionId) return props.sessionId
            try { return ctx.get('currentSessionId') } catch (e) { return undefined }
          }
          var NarrativeView = function (props) {
            return h(GameNarrativeRow, {
              t: t,
              useProjection: props.useProjection,
              choose: function (choiceId) {
                return choose(sessionIdOf(props), choiceId)
              }
            })
          }

          ctx.slots.inject('conversation.chat.node', function () {
            return ctx.slots.register({
              name: 'conversation.chat.node',
              key: 'if-narrative',
              locale: NS
            }, NarrativeView)
          })
        }
      }
    }
  })
})()
