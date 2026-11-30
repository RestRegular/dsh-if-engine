/**
 * GameDefinition validator. Pure function; returns Result, never throws.
 * Contract: docs/contracts.md §2 validation rules 1-9.
 */

const ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

const CONDITION_KINDS = new Set(['all', 'any', 'not', 'cmp', 'hasItem', 'hasFlag', 'dicePassed']);
const EFFECT_KINDS = new Set(['setFlag', 'adjustAttr', 'moveItem', 'gotoScene', 'narrate', 'endGame']);
const COMPARE_OPS = new Set(['eq', 'ne', 'gt', 'gte', 'lt', 'lte']);

function err(message, path) {
  return { ok: false, error: { code: 'INVALID_DEFINITION', message, detail: { path } } };
}

function validId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

/** Validate a Condition node; returns an error string or null. */
export function validateCondition(cond, def, path) {
  if (!cond || typeof cond !== 'object') return `${path}: condition must be an object`;
  if (!CONDITION_KINDS.has(cond.kind)) return `${path}: unknown condition kind ${cond.kind}`;
  switch (cond.kind) {
    case 'all':
    case 'any':
      if (!Array.isArray(cond.of)) return `${path}.of: must be an array`;
      for (let i = 0; i < cond.of.length; i += 1) {
        const e = validateCondition(cond.of[i], def, `${path}.of[${i}]`);
        if (e) return e;
      }
      return null;
    case 'not': {
      const e = validateCondition(cond.of, def, `${path}.of`);
      return e;
    }
    case 'cmp':
      if (!cond.left || !validId(cond.left.characterId) || typeof cond.left.attr !== 'string' || cond.left.attr === '') {
        return `${path}.left: invalid attribute reference`;
      }
      if (!def.characters[cond.left.characterId]) return `${path}.left.characterId: unknown character ${cond.left.characterId}`;
      if (!COMPARE_OPS.has(cond.op)) return `${path}.op: unknown compare op ${cond.op}`;
      if (typeof cond.right !== 'number' || !Number.isFinite(cond.right)) return `${path}.right: must be a number`;
      return null;
    case 'hasItem':
      if (!validId(cond.itemId) || !def.items[cond.itemId]) return `${path}.itemId: unknown item ${cond.itemId}`;
      if (cond.characterId !== undefined && !def.characters[cond.characterId]) {
        return `${path}.characterId: unknown character ${cond.characterId}`;
      }
      return null;
    case 'hasFlag':
      if (typeof cond.flag !== 'string' || cond.flag === '') return `${path}.flag: must be a non-empty string`;
      if (cond.characterId !== undefined && !def.characters[cond.characterId]) {
        return `${path}.characterId: unknown character ${cond.characterId}`;
      }
      return null;
    case 'dicePassed':
      return null;
    default:
      return `${path}: unknown condition kind ${cond.kind}`;
  }
}

/** Validate an Effect node; `inOnEnter` forbids gotoScene. */
export function validateEffect(effect, def, path, inOnEnter = false) {
  if (!effect || typeof effect !== 'object') return `${path}: effect must be an object`;
  if (!EFFECT_KINDS.has(effect.kind)) return `${path}: unknown effect kind ${effect.kind}`;
  switch (effect.kind) {
    case 'setFlag':
      if (typeof effect.flag !== 'string' || effect.flag === '') return `${path}.flag: must be a non-empty string`;
      if (effect.value !== undefined && typeof effect.value !== 'boolean') return `${path}.value: must be boolean`;
      if (effect.characterId !== undefined && !def.characters[effect.characterId]) {
        return `${path}.characterId: unknown character ${effect.characterId}`;
      }
      return null;
    case 'adjustAttr':
      if (!def.characters[effect.characterId]) return `${path}.characterId: unknown character ${effect.characterId}`;
      if (typeof effect.attr !== 'string' || effect.attr === '') return `${path}.attr: must be a non-empty string`;
      if (typeof effect.delta !== 'number' || !Number.isFinite(effect.delta)) return `${path}.delta: must be a number`;
      return null;
    case 'moveItem': {
      if (!def.items[effect.itemId]) return `${path}.itemId: unknown item ${effect.itemId}`;
      for (const key of ['from', 'to']) {
        const loc = effect[key];
        if (typeof loc !== 'string') return `${path}.${key}: must be a location string`;
        const m = /^(scene|char):(.+)$/.exec(loc);
        if (!m) return `${path}.${key}: invalid location ${loc}`;
        if (m[1] === 'scene' && !def.scenes[m[2]]) return `${path}.${key}: unknown scene ${m[2]}`;
        if (m[1] === 'char' && !def.characters[m[2]]) return `${path}.${key}: unknown character ${m[2]}`;
      }
      return null;
    }
    case 'gotoScene':
      if (inOnEnter) return `${path}: gotoScene is forbidden in onEnter`;
      if (!def.scenes[effect.sceneId]) return `${path}.sceneId: unknown scene ${effect.sceneId}`;
      return null;
    case 'narrate':
      if (typeof effect.text !== 'string') return `${path}.text: must be a string`;
      return null;
    case 'endGame':
      if (effect.outcome !== undefined && typeof effect.outcome !== 'string') return `${path}.outcome: must be a string`;
      return null;
    default:
      return `${path}: unknown effect kind ${effect.kind}`;
  }
}

function validateEffectList(effects, def, path, inOnEnter) {
  if (!Array.isArray(effects)) return `${path}: must be an array`;
  for (let i = 0; i < effects.length; i += 1) {
    const e = validateEffect(effects[i], def, `${path}[${i}]`, inOnEnter);
    if (e) return e;
  }
  return null;
}

function validateDiceCheck(check, def, path) {
  if (!check || typeof check !== 'object') return `${path}: check must be an object`;
  if (typeof check.dice !== 'string' || check.dice === '') return `${path}.dice: must be a non-empty string`;
  // Contract §2 rule 9: malformed dice expressions are allowed at start; INVALID_DICE at runtime.
  if (typeof check.difficulty !== 'number' || !Number.isFinite(check.difficulty)) {
    return `${path}.difficulty: must be a number`;
  }
  if (check.modifierAttr !== undefined && typeof check.modifierAttr !== 'string') {
    return `${path}.modifierAttr: must be a string`;
  }
  let e = validateEffectList(check.onSuccess ?? [], def, `${path}.onSuccess`, false);
  if (e) return e;
  e = validateEffectList(check.onFailure ?? [], def, `${path}.onFailure`, false);
  return e;
}

/** Validate a full GameDefinition. Returns {ok:true} or {ok:false,error}. */
export function validateDefinition(definition) {
  if (!definition || typeof definition !== 'object') return err('definition must be an object', 'definition');
  const def = definition;
  if (!validId(def.id)) return err('id must be a non-empty id string', 'id');
  if (typeof def.title !== 'string' || def.title === '') return err('title must be a non-empty string', 'title');
  if (def.version !== 1) return err('version must be 1', 'version');
  if (!validId(def.startSceneId)) return err('startSceneId must be a non-empty id string', 'startSceneId');
  if (!def.scenes || typeof def.scenes !== 'object' || Array.isArray(def.scenes)) return err('scenes must be an object', 'scenes');
  if (!def.characters || typeof def.characters !== 'object' || Array.isArray(def.characters)) return err('characters must be an object', 'characters');
  if (!def.items || typeof def.items !== 'object' || Array.isArray(def.items)) return err('items must be an object', 'items');
  if (!def.scenes[def.startSceneId]) return err(`unknown startSceneId ${def.startSceneId}`, 'startSceneId');

  // Keys match .id; id uniqueness across the whole script.
  const seen = new Set();
  const claim = (id, path) => {
    if (!validId(id)) return `${path}: invalid id ${id}`;
    if (seen.has(id)) return `${path}: duplicate id ${id}`;
    seen.add(id);
    return null;
  };
  for (const [key, scene] of Object.entries(def.scenes)) {
    let e = claim(key, `scenes.${key}`);
    if (e) return err(e, `scenes.${key}`);
    if (!scene || typeof scene !== 'object') return err(`scenes.${key}: must be an object`, `scenes.${key}`);
    if (scene.id !== key) return err(`scenes.${key}.id must equal key`, `scenes.${key}.id`);
  }
  for (const [key, char] of Object.entries(def.characters)) {
    let e = claim(key, `characters.${key}`);
    if (e) return err(e, `characters.${key}`);
    if (!char || typeof char !== 'object') return err(`characters.${key}: must be an object`, `characters.${key}`);
    if (char.id !== key) return err(`characters.${key}.id must equal key`, `characters.${key}.id`);
    if (typeof char.name !== 'string' || char.name === '') return err(`characters.${key}.name: must be a non-empty string`, `characters.${key}.name`);
    if (char.attributes !== undefined) {
      if (typeof char.attributes !== 'object' || Array.isArray(char.attributes)) {
        return err(`characters.${key}.attributes: must be an object`, `characters.${key}.attributes`);
      }
      for (const [attr, value] of Object.entries(char.attributes)) {
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          return err(`characters.${key}.attributes.${attr}: must be a number`, `characters.${key}.attributes.${attr}`);
        }
      }
    }
    if (char.flags !== undefined && !Array.isArray(char.flags)) return err(`characters.${key}.flags: must be an array`, `characters.${key}.flags`);
    if (char.inventory !== undefined) {
      if (!Array.isArray(char.inventory)) return err(`characters.${key}.inventory: must be an array`, `characters.${key}.inventory`);
      for (const itemId of char.inventory) {
        if (!def.items[itemId]) return err(`characters.${key}.inventory: unknown item ${itemId}`, `characters.${key}.inventory`);
        if (def.items[itemId].portable === false) {
          return err(`characters.${key}.inventory: item ${itemId} is not portable`, `characters.${key}.inventory`);
        }
      }
    }
  }
  for (const [key, item] of Object.entries(def.items)) {
    const e = claim(key, `items.${key}`);
    if (e) return err(e, `items.${key}`);
    if (!item || typeof item !== 'object') return err(`items.${key}: must be an object`, `items.${key}`);
    if (item.id !== key) return err(`items.${key}.id must equal key`, `items.${key}.id`);
    if (typeof item.name !== 'string' || item.name === '') return err(`items.${key}.name: must be a non-empty string`, `items.${key}.name`);
  }

  const players = Object.values(def.characters).filter((c) => c.isPlayer === true);
  if (players.length !== 1) return err('exactly one character must have isPlayer: true', 'characters');

  for (const [sceneId, scene] of Object.entries(def.scenes)) {
    const base = `scenes.${sceneId}`;
    if (typeof scene.title !== 'string') return err(`${base}.title: must be a string`, `${base}.title`);
    if (typeof scene.description !== 'string') return err(`${base}.description: must be a string`, `${base}.description`);
    if (!Array.isArray(scene.choices)) return err(`${base}.choices: must be an array`, `${base}.choices`);
    const choiceIds = new Set();
    for (let i = 0; i < scene.choices.length; i += 1) {
      const choice = scene.choices[i];
      const cpath = `${base}.choices[${i}]`;
      if (!choice || typeof choice !== 'object') return err(`${cpath}: must be an object`, cpath);
      if (!validId(choice.id)) return err(`${cpath}.id: invalid id`, `${cpath}.id`);
      if (choiceIds.has(choice.id)) return err(`${cpath}.id: duplicate choice id ${choice.id}`, `${cpath}.id`);
      choiceIds.add(choice.id);
      if (typeof choice.label !== 'string') return err(`${cpath}.label: must be a string`, `${cpath}.label`);
      if (choice.toSceneId !== undefined && !def.scenes[choice.toSceneId]) {
        return err(`${cpath}.toSceneId: unknown scene ${choice.toSceneId}`, `${cpath}.toSceneId`);
      }
      if (choice.when !== undefined) {
        const e = validateCondition(choice.when, def, `${cpath}.when`);
        if (e) return err(e, `${cpath}.when`);
      }
      if (choice.check !== undefined) {
        const e = validateDiceCheck(choice.check, def, `${cpath}.check`);
        if (e) return err(e, `${cpath}.check`);
      }
      const e = validateEffectList(choice.effects ?? [], def, `${cpath}.effects`, false);
      if (e) return err(e, `${cpath}.effects`);
    }
    if (scene.onEnter !== undefined) {
      const e = validateEffectList(scene.onEnter, def, `${base}.onEnter`, true);
      if (e) return err(e, `${base}.onEnter`);
    }
  }

  if (def.rules !== undefined) {
    if (!Array.isArray(def.rules)) return err('rules must be an array', 'rules');
    for (let i = 0; i < def.rules.length; i += 1) {
      const rule = def.rules[i];
      let e = validateCondition(rule?.when, def, `rules[${i}].when`);
      if (e) return err(e, `rules[${i}].when`);
      e = validateEffectList(rule?.effects ?? [], def, `rules[${i}].effects`, false);
      if (e) return err(e, `rules[${i}].effects`);
    }
  }

  return { ok: true };
}
