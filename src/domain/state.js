/**
 * GameState construction and immutable helpers.
 * Pure layer: no ctx, no DSH imports, no Date/Math.random, no side effects.
 *
 * Contract: docs/contracts.md §3 (v1.0). Hard constraints D-003 / H3.
 */

export const STATE_VERSION = 1;
export const DEFAULT_SEED = 1;

/** A frozen empty state shape, never handed out directly. */
function emptyState() {
  return {
    version: STATE_VERSION,
    definitionId: '',
    sceneId: '',
    characters: {},
    sceneItems: {},
    flags: [],
    rng: DEFAULT_SEED,
    turn: 0,
    status: 'playing',
  };
}

/**
 * Build a fresh GameState from a validated GameDefinition.
 * - rng = DEFAULT_SEED
 * - sceneItems: every scene -> []; all items not held by a character go to startSceneId
 * - characters: derived from CharacterDef with all optional fields filled
 */
export function initialState(definition) {
  const state = emptyState();
  state.definitionId = definition.id;
  state.sceneId = definition.startSceneId;

  const held = new Set();
  for (const charDef of Object.values(definition.characters)) {
    const inventory = Array.isArray(charDef.inventory) ? [...charDef.inventory] : [];
    for (const itemId of inventory) held.add(itemId);
    state.characters[charDef.id] = {
      id: charDef.id,
      name: charDef.name,
      isPlayer: charDef.isPlayer === true,
      attributes: { ...(charDef.attributes ?? {}) },
      flags: Array.isArray(charDef.flags) ? [...charDef.flags] : [],
      inventory,
    };
  }
  for (const sceneId of Object.keys(definition.scenes)) {
    state.sceneItems[sceneId] = [];
  }
  for (const itemId of Object.keys(definition.items)) {
    if (!held.has(itemId)) state.sceneItems[definition.startSceneId].push(itemId);
  }
  return state;
}

/** Shallow-clone a state after a successful mutation (never mutate input). */
export function cloneState(state) {
  return {
    ...state,
    characters: Object.fromEntries(
      Object.entries(state.characters).map(([id, c]) => [
        id,
        { ...c, attributes: { ...c.attributes }, flags: [...c.flags], inventory: [...c.inventory] },
      ]),
    ),
    sceneItems: Object.fromEntries(
      Object.entries(state.sceneItems).map(([sceneId, items]) => [sceneId, [...items]]),
    ),
    flags: [...state.flags],
    ...(state.lastCheck ? { lastCheck: { ...state.lastCheck, rolls: [...state.lastCheck.rolls] } } : {}),
  };
}

/** Player id from state (exactly one per contract). */
export function playerIdOf(state) {
  return Object.values(state.characters).find((c) => c.isPlayer)?.id ?? 'player';
}

/** Add/remove a flag on a character or globally. Returns a new state. */
export function withFlag(state, flag, value, characterId) {
  const next = cloneState(state);
  if (characterId === undefined) {
    const set = new Set(next.flags);
    if (value === false) set.delete(flag);
    else set.add(flag);
    next.flags = [...set];
  } else {
    const char = next.characters[characterId];
    if (char) {
      const set = new Set(char.flags);
      if (value === false) set.delete(flag);
      else set.add(flag);
      char.flags = [...set];
    }
  }
  return next;
}

/** Adjust an attribute on a character. Returns a new state. */
export function withAdjustedAttr(state, characterId, attr, delta) {
  const next = cloneState(state);
  const char = next.characters[characterId];
  if (char) char.attributes[attr] = (char.attributes[attr] ?? 0) + delta;
  return next;
}

/**
 * Move an item between locations ("scene:<id>" / "char:<id>").
 * Throws an Error with a GameError-like `code` when invalid; caller maps to Result.
 */
export function withMovedItem(state, itemId, from, to, definition) {
  const parse = (loc, label) => {
    if (typeof loc !== 'string') throw Object.assign(new Error(`invalid ${label} location`), { code: 'INVALID_LOCATION' });
    const m = /^(scene|char):(.+)$/.exec(loc);
    if (!m) throw Object.assign(new Error(`invalid ${label} location: ${loc}`), { code: 'INVALID_LOCATION' });
    return { kind: m[1], id: m[2] };
  };
  const src = parse(from, 'from');
  const dst = parse(to, 'to');
  const container = (loc) => {
    if (loc.kind === 'scene') return state.sceneItems[loc.id];
    return state.characters[loc.id]?.inventory;
  };
  const srcItems = container(src);
  const dstItems = container(dst);
  if (!srcItems || !dstItems) throw Object.assign(new Error('container does not exist'), { code: 'INVALID_LOCATION' });
  const idx = srcItems.indexOf(itemId);
  if (idx < 0) throw Object.assign(new Error(`item ${itemId} not at ${from}`), { code: 'INVALID_LOCATION' });
  if (dst.kind === 'char' && definition.items[itemId]?.portable === false) {
    throw Object.assign(new Error(`item ${itemId} is not portable`), { code: 'ITEM_NOT_PORTABLE' });
  }
  const next = cloneState(state);
  const nsrc = (next.sceneItems[src.id] ?? next.characters[src.id]?.inventory);
  const ndst = (next.sceneItems[dst.id] ?? next.characters[dst.id]?.inventory);
  nsrc.splice(idx, 1);
  ndst.push(itemId);
  return next;
}
