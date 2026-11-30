/**
 * GameService: the single authoritative entry point for both Agent tools and
 * UI commands. Contract: docs/contracts.md §8. H6: one operation, two callers.
 *
 * State lives in a projection-like store owned by this service instance. The
 * real session projection replays tool-call args independently (projection.js)
 * and is the durable source of truth; this instance is the in-process working
 * copy driven by the same reduce pipeline.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { reduce, registerDefinition, getDefinition } from '../engine/reduce.js';
import { viewOf } from '../engine/resolve-choice.js';
import { validateDefinition } from '../engine/validate.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_EXAMPLE = join(__dirname, '..', '..', 'assets', 'examples', 'demo-dungeon.json');

function ok(value) {
  return { ok: true, value };
}

/** Map a ReduceResult to Result<GameStateView> with a bounded view. */
function toResult(result, definition) {
  if (!result.ok) return { ok: false, error: result.error };
  return ok(result.state === null ? null : viewOf(result.state, definition));
}

export class GameService {
  constructor(options = {}) {
    this.state = null;
    this.definition = null;
    this.definitions = new Map();
    this.events = [];
    if (options.definition) this.#addDefinition(options.definition);
    // Preload the built-in example so game_start needs only definitionId.
    try {
      const raw = readFileSync(DEFAULT_EXAMPLE, 'utf8');
      this.#addDefinition(JSON.parse(raw));
    } catch {
      // A missing/corrupt example is reported by start(); do not throw at activation.
    }
  }

  #addDefinition(definition) {
    const valid = validateDefinition(definition);
    if (valid.ok) {
      this.definitions.set(definition.id, definition);
      registerDefinition(definition);
    }
    return valid;
  }

  /** Register an extra definition (P1 import path). */
  addDefinition(definition) {
    const valid = this.#addDefinition(definition);
    if (!valid.ok) return valid;
    return ok({ id: definition.id });
  }

  /** START with a definitionId or a full definition. */
  start(input = {}) {
    const definitionId = typeof input === 'string' ? input : input.definitionId;
    const full = input.definition ?? this.definitions.get(definitionId);
    if (!full) {
      return { ok: false, error: { code: 'INVALID_DEFINITION', message: `未知剧本：${definitionId ?? '(none)'}` } };
    }
    const valid = this.#addDefinition(full);
    if (!valid.ok) return valid;
    const result = reduce(null, { type: 'START', definition: full }, full);
    if (!result.ok) return { ok: false, error: result.error };
    this.state = result.state;
    this.definition = full;
    this.events = [...result.events];
    return toResult(result, full);
  }

  /** CHOOSE — shared by game_choose tool and UI command. */
  choose(choiceId) {
    const result = reduce(this.state, { type: 'CHOOSE', choiceId }, this.definition);
    if (!result.ok) return { ok: false, error: result.error };
    this.state = result.state;
    this.events = [...result.events];
    return toResult(result, this.definition);
  }

  /** ROLL — shared by game_roll tool and UI command. */
  roll(check) {
    const result = reduce(this.state, { type: 'ROLL', check }, this.definition);
    if (!result.ok) return { ok: false, error: result.error };
    this.state = result.state;
    this.events = [...result.events];
    return toResult(result, this.definition);
  }

  /** STATUS — bounded view, no state mutation. */
  status() {
    if (!this.state || !this.definition) {
      return { ok: false, error: { code: 'NOT_STARTED', message: '游戏尚未开始' } };
    }
    return ok(viewOf(this.state, this.definition));
  }

  /** Clear state (RESET). */
  reset() {
    const result = reduce(this.state, { type: 'RESET' });
    this.state = null;
    this.definition = null;
    this.events = [];
    return { ok: result.ok, value: null };
  }

  /** Last events emitted by the most recent operation (for the Host to log). */
  drainEvents() {
    const events = this.events;
    this.events = [];
    return events;
  }

  /** Apply a replayed action from the projection without going through tools. */
  replay(action) {
    const definition = action.type === 'START'
      ? action.definition
      : (this.definition ?? getDefinition(action.definitionId));
    const result = reduce(this.state, action, definition);
    if (result.ok) {
      this.state = result.state;
      if (definition && action.type === 'START') this.definition = definition;
    }
    return result;
  }
}
