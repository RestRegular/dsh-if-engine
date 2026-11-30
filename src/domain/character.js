/**
 * Character helpers. Pure layer.
 * Contract: docs/contracts.md §2 (CharacterDef) / §3 (CharacterState).
 */

/** The player character state (exactly one per contract). */
export function playerCharacter(state) {
  return Object.values(state.characters).find((c) => c.isPlayer);
}

/** Character state by id. */
export function characterOf(state, characterId) {
  return state.characters?.[characterId];
}

/** Read an attribute; missing attributes count as 0 (contract §4 cmp). */
export function attributeOf(state, characterId, attr) {
  return state.characters?.[characterId]?.attributes?.[attr] ?? 0;
}

/** Read a character flag. */
export function hasCharacterFlag(state, characterId, flag) {
  return state.characters?.[characterId]?.flags?.includes(flag) === true;
}
