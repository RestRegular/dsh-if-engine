/**
 * Pure reducer: reduce(state, action) -> { ok, state, events }.
 * Contract: docs/contracts.md §7 (10-step pipeline). D-003 deterministic.
 *
 * Definitions are immutable and keyed by id in a module-level registry so the
 * two-argument signature from the contract stays intact on replay: START
 * registers its definition, later CHOOSE/ROLL actions resolve it by
 * state.definitionId. Host callers can also pass an explicit third argument.
 */

import { initialState, cloneState, withFlag, withAdjustedAttr, withMovedItem } from '../domain/state.js';
import { evaluateCondition } from '../domain/condition.js';
import { getScene } from '../domain/scene.js';
import { rollCheck } from '../domain/dice.js';
import { playerCharacter, attributeOf } from '../domain/character.js';
import { validateDefinition } from './validate.js';
import { resolveChoice, modifierOf } from './resolve-choice.js';

const definitions = new Map();

/** Register (or replace) an immutable definition by id. */
export function registerDefinition(definition) {
  if (definition && typeof definition.id === 'string') definitions.set(definition.id, definition);
}

/** Look up a registered definition. */
export function getDefinition(id) {
  return definitions.get(id);
}

/** Clear the registry (tests / teardown). */
export function clearDefinitions() {
  definitions.clear();
}

function fail(error, state) {
  return { ok: false, error, state };
}

function narrate(text) {
  return { type: 'narrate', text };
}

/**
 * Apply an effect to a working state. Mutates only the working copy and
 * appends to events; throws {code} on failure so the caller can roll back.
 */
function applyEffect(working, effect, definition, events) {
  switch (effect.kind) {
    case 'setFlag':
      return withFlag(working, effect.flag, effect.value ?? true, effect.characterId);
    case 'adjustAttr':
      return withAdjustedAttr(working, effect.characterId, effect.attr, effect.delta);
    case 'moveItem':
      return withMovedItem(working, effect.itemId, effect.from, effect.to, definition);
    case 'gotoScene':
      // onEnter forbids gotoScene (validated at START); defensive: still allow here,
      // the caller decides when to settle the new scene's onEnter.
      return { ...working, sceneId: effect.sceneId };
    case 'narrate':
      events.push(narrate(effect.text));
      return working;
    case 'endGame':
      return {
        ...working,
        status: 'ended',
        ...(effect.outcome !== undefined ? { outcome: effect.outcome } : {}),
      };
    default:
      throw Object.assign(new Error(`unknown effect kind ${effect?.kind}`), { code: 'INVALID_ACTION' });
  }
}

/** Apply a list of effects atomically: returns a new state or throws. */
function applyEffects(state, effects, definition, events) {
  let working = state;
  for (const effect of effects ?? []) {
    working = applyEffect(working, effect, definition, events);
  }
  return working;
}

/** Settle onEnter effects for a scene after all other effects are done. */
function settleOnEnter(state, scene, definition, events) {
  if (!scene?.onEnter?.length) return state;
  return applyEffects(state, scene.onEnter, definition, events);
}

/** Roll from a check and return {state, result} with rng advanced. */
function rollInto(state, check) {
  const char = playerCharacter(state);
  const modifier = check?.modifierAttr ? attributeOf(state, char?.id, check.modifierAttr) : 0;
  let rolled;
  try {
    rolled = rollCheck(check, state.rng, modifier);
  } catch (error) {
    return { error: { code: error.code ?? 'INVALID_DICE', message: error.message } };
  }
  const next = cloneState(state);
  next.rng = rolled.rng;
  next.lastCheck = rolled.result;
  return { state: next, result: rolled.result };
}

/** Implement START: validate, init, settle onEnter, emit scene/narrate. */
function doStart(action) {
  const definition = action.definition;
  const valid = validateDefinition(definition);
  if (!valid.ok) return fail(valid.error, null);
  registerDefinition(definition);
  let state = initialState(definition);
  const scene = getScene(definition, state.sceneId);
  const events = [];
  try {
    state = settleOnEnter(state, scene, definition, events);
  } catch (error) {
    return fail({ code: error.code ?? 'INVALID_DEFINITION', message: error.message }, null);
  }
  events.unshift({ type: 'scene', sceneId: state.sceneId, title: scene.title, description: scene.description });
  return { ok: true, state, events };
}

/** Implement CHOOSE per contract §7 steps 1-10. */
function doChoose(state, action, definition) {
  if (!state) return fail({ code: 'NOT_STARTED', message: '游戏尚未开始' }, null);
  if (state.status === 'ended') return fail({ code: 'GAME_ENDED', message: '游戏已结束' }, state);
  const resolved = resolveChoice(state, definition, action.choiceId);
  if (!resolved.ok) return fail(resolved.error, state);
  const choice = resolved.choice;
  const events = [];

  let working = cloneState(state);
  let diceEvent = null;
  if (choice.check) {
    const rolled = rollInto(working, choice.check);
    if (rolled.error) return fail(rolled.error, state);
    working = rolled.state;
    diceEvent = { type: 'dice', result: rolled.result };
  }

  try {
    // 6. check onSuccess / onFailure effects
    if (choice.check) {
      const branch = working.lastCheck?.pass === true ? choice.check.onSuccess : choice.check.onFailure;
      working = applyEffects(working, branch, definition, events);
    }
    // 7. choice.effects then toSceneId (as a trailing gotoScene)
    working = applyEffects(working, choice.effects, definition, events);
    if (choice.toSceneId) {
      working = applyEffect(working, { kind: 'gotoScene', sceneId: choice.toSceneId }, definition, events);
    }
    // 8. scene changed -> settle new scene onEnter
    if (working.sceneId !== state.sceneId) {
      const nextScene = getScene(definition, working.sceneId);
      if (!nextScene) throw Object.assign(new Error(`unknown scene ${working.sceneId}`), { code: 'INVALID_ACTION' });
      working = settleOnEnter(working, nextScene, definition, events);
    }
  } catch (error) {
    return fail({ code: error.code ?? 'INVALID_ACTION', message: error.message }, state);
  }

  // 9. turn increments once; narrate the new scene description on scene change
  working.turn = state.turn + 1;
  if (working.sceneId !== state.sceneId) {
    const nextScene = getScene(definition, working.sceneId);
    events.push({ type: 'scene', sceneId: working.sceneId, title: nextScene.title, description: nextScene.description });
    events.push(narrate(nextScene.description));
  }
  if (diceEvent) events.splice(0, 0, diceEvent);
  if (working.status === 'ended') {
    events.push({ type: 'status', status: 'ended', outcome: working.outcome });
  }
  return { ok: true, state: working, events };
}

/** Implement ROLL: independent check, no scene change, no turn increment. */
function doRoll(state, action) {
  if (!state) return fail({ code: 'NOT_STARTED', message: '游戏尚未开始' }, null);
  if (state.status === 'ended') return fail({ code: 'GAME_ENDED', message: '游戏已结束' }, state);
  const rolled = rollInto(state, action.check);
  if (rolled.error) return fail(rolled.error, state);
  return {
    ok: true,
    state: rolled.state,
    events: [{ type: 'dice', result: rolled.result }],
  };
}

/**
 * reduce(state, action, definitionOverride?) — see module header.
 * Failure returns the SAME state reference (contract §7).
 */
export function reduce(state, action, definitionOverride) {
  if (!action || typeof action !== 'object') {
    return fail({ code: 'INVALID_ACTION', message: 'invalid action' }, state);
  }
  switch (action.type) {
    case 'START':
      return doStart(action);
    case 'CHOOSE': {
      // Contract §7 step 1: a null state is NOT_STARTED regardless of whether a
      // definition is registered. Check it before touching the registry (QA Q-05).
      if (!state) return fail({ code: 'NOT_STARTED', message: '游戏尚未开始' }, null);
      const definition = definitionOverride ?? getDefinition(state.definitionId);
      if (!definition) return fail({ code: 'INVALID_DEFINITION', message: 'definition not registered' }, state);
      return doChoose(state, action, definition);
    }
    case 'ROLL':
      return doRoll(state, action);
    case 'RESET':
      return { ok: true, state: null, events: [] };
    default:
      return fail({ code: 'INVALID_ACTION', message: `unknown action type ${action.type}` }, state);
  }
}
