/**
 * Item helpers. Pure layer.
 * Contract: docs/contracts.md §2 (ItemDef) / §3 (sceneItems).
 */

/** Parse a LocationRef ("scene:<id>" / "char:<id>"); null when malformed. */
export function parseLocation(loc) {
  if (typeof loc !== 'string') return null;
  const m = /^(scene|char):(.+)$/.exec(loc);
  return m ? { kind: m[1], id: m[2] } : null;
}

/** All item ids currently at a location. */
export function itemsAt(state, loc) {
  const parsed = parseLocation(loc);
  if (!parsed) return null;
  if (parsed.kind === 'scene') return state.sceneItems[parsed.id] ?? null;
  return state.characters[parsed.id]?.inventory ?? null;
}

/** Does a character carry the item? */
export function hasItem(state, characterId, itemId) {
  return state.characters?.[characterId]?.inventory?.includes(itemId) === true;
}
