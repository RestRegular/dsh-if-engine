/**
 * Choice resolution helpers and the bounded GameStateView. Pure layer.
 * Contract: docs/contracts.md §7 / §11.
 */

import { evaluateCondition } from '../domain/condition.js';
import { findChoice, getScene, listChoices } from '../domain/scene.js';
import { attributeOf, playerCharacter } from '../domain/character.js';
import { initialState } from '../domain/state.js';

/**
 * Build the bounded view consumed by tools and the projection wire.
 * Never returns the raw GameState or whole definition.
 */
export function viewOf(state, definition) {
  if (!state || !definition) return null;
  const scene = getScene(definition, state.sceneId);
  const choices = listChoices(scene).map((c) => {
    const full = findChoice(scene, c.id);
    return { ...c, enabled: evaluateCondition(full?.when, state) === true };
  });
  return {
    definitionId: state.definitionId,
    scene: {
      id: state.sceneId,
      title: scene?.title ?? '',
      description: scene?.description ?? '',
    },
    choices,
    characters: Object.values(state.characters).map((c) => ({
      id: c.id,
      name: c.name,
      isPlayer: c.isPlayer,
      attributes: { ...c.attributes },
      inventory: [...c.inventory],
    })),
    sceneItems: [...(state.sceneItems[state.sceneId] ?? [])],
    flags: [...state.flags],
    ...(state.lastCheck ? { lastCheck: { ...state.lastCheck, rolls: [...state.lastCheck.rolls] } } : {}),
    status: state.status,
    ...(state.outcome !== undefined ? { outcome: state.outcome } : {}),
    turn: state.turn,
  };
}

/** Resolve a CHOOSE action: check choice exists and its condition passes. */
export function resolveChoice(state, definition, choiceId) {
  const scene = getScene(definition, state.sceneId);
  const choice = findChoice(scene, choiceId);
  if (!choice) return { ok: false, error: { code: 'UNKNOWN_CHOICE', message: `未知的选项：${choiceId}` } };
  if (evaluateCondition(choice.when, state) !== true) {
    return { ok: false, error: { code: 'CHOICE_UNAVAILABLE', message: `当前无法选择：${choice.label}` } };
  }
  return { ok: true, choice };
}

/** Modifier from a DiceCheck's modifierAttr, taken from the player character. */
export function modifierOf(check, state) {
  if (!check?.modifierAttr) return 0;
  const char = playerCharacter(state);
  return attributeOf(state, char?.id, check.modifierAttr);
}

/** START state factory (thin wrapper over domain/state). */
export function startState(definition) {
  return initialState(definition);
}
