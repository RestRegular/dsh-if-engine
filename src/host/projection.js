/**
 * sessionProjection definition: folds tool-call events back into GameState.
 * Contract: docs/contracts.md §9. H3/H7: recompute from tool args, never from
 * result text; no new session event types. H5: Client only reads wire.view.
 *
 * The runtime calls stateSchema.parse() and wire.viewSchema.parse() for
 * validation. A minimal pass-through schema keeps this bundle dependency-free
 * (no zod import) while satisfying that contract.
 */

import { reduce } from '../engine/reduce.js';
import { viewOf } from '../engine/resolve-choice.js';

export const PROJECTION_KEY = 'dshIfEngine';
export const PROJECTION_STATE_VERSION = 1;

const passthrough = () => ({ parse: (value) => value });

const TOOL_START = 'game_start';
const TOOL_CHOOSE = 'game_choose';
const TOOL_ROLL = 'game_roll';

/** Extract a tool call's name and parsed arguments from a session event. */
function callOf(event) {
  if (event?.type !== 'tool/call') return null;
  const data = event.data ?? {};
  const name = data.name;
  if (!name) return null;
  let args = data.arguments;
  if (typeof args === 'string') {
    try { args = JSON.parse(args); } catch { return null; }
  }
  if (!args || typeof args !== 'object') return null;
  return { name, args };
}

/** Map a tool call to an Action, or null for unrelated events. */
export function actionFromCall(call) {
  if (!call) return null;
  switch (call.name) {
    case TOOL_START:
      // P0: model passes definitionId; definition is filled server-side and
      // supplied to the projection via `setDefinition` for replay.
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
