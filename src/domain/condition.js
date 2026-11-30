/**
 * Condition AST evaluator. Pure function, no side effects.
 * Contract: docs/contracts.md §4. D-002: predicate AST, no embedded scripts.
 */

import { attributeOf, playerCharacter, hasCharacterFlag } from './character.js';
import { hasItem } from './item.js';

/** Evaluate a Condition node against a GameState. Unknown kind -> false. */
export function evaluateCondition(cond, state) {
  if (!cond || typeof cond !== 'object') return true; // omitted when = always true
  switch (cond.kind) {
    case 'all':
      return (cond.of ?? []).every((c) => evaluateCondition(c, state) === true);
    case 'any':
      return (cond.of ?? []).some((c) => evaluateCondition(c, state) === true);
    case 'not':
      return evaluateCondition(cond.of, state) !== true;
    case 'cmp': {
      const left = attributeOf(state, cond.left?.characterId, cond.left?.attr);
      const right = cond.right;
      if (typeof right !== 'number') return false;
      switch (cond.op) {
        case 'eq': return left === right;
        case 'ne': return left !== right;
        case 'gt': return left > right;
        case 'gte': return left >= right;
        case 'lt': return left < right;
        case 'lte': return left <= right;
        default: return false;
      }
    }
    case 'hasItem': {
      const characterId = cond.characterId ?? playerCharacter(state)?.id ?? 'player';
      return hasItem(state, characterId, cond.itemId);
    }
    case 'hasFlag': {
      if (cond.characterId !== undefined) return hasCharacterFlag(state, cond.characterId, cond.flag);
      return state.flags.includes(cond.flag);
    }
    case 'dicePassed':
      return state.lastCheck?.pass === true;
    default:
      return false;
  }
}
