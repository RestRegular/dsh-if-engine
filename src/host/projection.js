/**
 * sessionProjection definition: folds game command / tool calls back into
 * GameState. Contract: docs/contracts.md §9. H3/H7: recompute from call args,
 * never from result text; no new session event types. H5: Client only reads
 * wire.view.
 *
 * Two event sources carry player actions:
 *   - tool/call  (Agent path): data.name + data.arguments (JSON string)
 *   - command/run (UI path, log-only, dsh-commands/src/index.ts:372-388):
 *       data.name = bare command name, data.args = rawInput string
 * command/done needs no handling (unrelated events return the same reference).
 *
 * KNOWN SIMPLIFICATION: command/run is written before the handler runs, so the
 * projection folds optimistically. If the handler later fails, command/done
 * carries kind=error but this projection does not roll back the optimistic
 * fold. MVP accepts this; a P1 fix can reconcile on command/done.
 *
 * The runtime calls stateSchema.parse() and wire.viewSchema.parse() for
 * validation. A minimal pass-through schema keeps this bundle dependency-free
 * (no zod import) while satisfying that contract.
 */

import { reduce } from '../engine/reduce.js';
import { viewOf } from '../engine/resolve-choice.js';
import { parseRawInput } from './commands.js';

export const PROJECTION_KEY = 'dshIfEngine';
export const PROJECTION_STATE_VERSION = 1;

const passthrough = () => ({ parse: (value) => value });

const TOOL_START = 'game_start';
const TOOL_CHOOSE = 'game_choose';
const TOOL_ROLL = 'game_roll';

/**
 * Extract a name + args object from a session event.
 * Both tool/call and command/run are normalized to the same shape so the
 * existing actionFromCall/reduce pipeline can be reused unchanged.
 */
export function callOf(event) {
  const data = event?.data ?? {};
  if (event?.type === 'tool/call') {
    const name = data.name;
    if (!name) return null;
    let args = data.arguments;
    if (typeof args === 'string') {
      try { args = JSON.parse(args); } catch { return null; }
    }
    if (!args || typeof args !== 'object') return null;
    return { name, args };
  }
  if (event?.type === 'command/run') {
    const name = data.name;
    if (!name) return null;
    const arg = parseRawInput(name, data.args);
    if (arg === undefined || arg === null) return null;
    // Normalize game_start's definitionId string into the tool-call arg shape;
    // game_choose yields a bare choiceId string; game_roll yields a check object.
    switch (name) {
      case TOOL_START:
        return { name, args: { definitionId: arg.definitionId } };
      case TOOL_CHOOSE:
        return { name, args: { choiceId: arg } };
      case TOOL_ROLL:
        return { name, args: { check: arg } };
      default:
        return null;
    }
  }
  return null;
}

/** Map a normalized call to an Action, or null for unrelated events. */
export function actionFromCall(call) {
  if (!call) return null;
  switch (call.name) {
    case TOOL_START:
      // P0: model passes definitionId; definition is filled server-side and
      // supplied to the projection via resolveDefinition for replay.
      return { type: 'START', definitionId: call.args.definitionId, ...(call.args.definition ? { definition: call.args.definition } : {}) };
    case TOOL_CHOOSE:
      if (typeof call.args.choiceId !== 'string') return null;
      return { type: 'CHOOSE', choiceId: call.args.choiceId };
    case TOOL_ROLL:
      if (!call.args.check || typeof call.args.check !== 'object') return null;
      return { type: 'ROLL', check: call.args.check };
    default:
      return null;
  }
}

/**
 * Build the projection definition. `resolveDefinition(id)` supplies the
 * server-side built-in definition for START replay (lead clarification #5).
 */
export function createGameProjection(resolveDefinition) {
  const resolve = typeof resolveDefinition === 'function' ? resolveDefinition : () => undefined;

  return {
    key: PROJECTION_KEY,
    stateVersion: PROJECTION_STATE_VERSION,
    stateSchema: passthrough(),
    init(_header, _inheritedEventCount) {
      return { state: null, view: null };
    },
    apply(state, event) {
      const call = callOf(event);
      const action = actionFromCall(call);
      if (!action) return state;
      if (action.type === 'START' && !action.definition) {
        const definition = resolve(action.definitionId);
        if (!definition) return state;
        action.definition = definition;
      }
      const result = reduce(state?.state ?? null, action, action.definition);
      if (!result.ok) return state;
      const view = result.state === null ? null : viewOf(result.state, action.definition ?? resolve(state?.state?.definitionId));
      return { state: result.state, view };
    },
    wire: {
      summary: false,
      viewSchema: passthrough(),
      view: (state) => state.view,
    },
  };
}
