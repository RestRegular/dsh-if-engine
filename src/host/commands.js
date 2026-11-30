/**
 * Client-callable session commands. Contract: docs/contracts.md §8/§11 (H6).
 *
 * DSH 0.2.2-rc.5 verified facts (lead read-only source investigation, memory
 * 0f99ea8b):
 *   - ctx.commands.register() requires name matching ^[a-z][a-z0-9_-]*$
 *     (dsh-commands/src/index.ts:180-182). A dot in the name throws TypeError.
 *   - CommandInvocation = { commandId, agent, rawInput, attachments, signal }
 *     (dsh-commands/src/types.ts:40-58); `rawInput` is a string.
 *   - handler must return { kind:'success', text? } | { kind:'error', text }
 *     (CommandResult, dsh-commands/src/types.ts:33-41).
 * Each handler calls the SAME GameService method as the Agent tool (H6).
 */

/** Command names are bare (no dot): must match ^[a-z][a-z0-9_-]*$. */
export const COMMAND_NAME_RE = /^[a-z][a-z0-9_-]*$/;

const CMD_START = 'game_start';
const CMD_CHOOSE = 'game_choose';
const CMD_ROLL = 'game_roll';
const CMD_STATUS = 'game_status';

/** Parse a command's rawInput string into a service argument object. */
export function parseRawInput(name, rawInput) {
  const text = typeof rawInput === 'string' ? rawInput.trim() : '';
  switch (name) {
    case CMD_START:
      return { definitionId: text || 'demo-dungeon' };
    case CMD_CHOOSE:
      return text;
    case CMD_ROLL: {
      if (!text) return null;
      try {
        const check = JSON.parse(text);
        return check && typeof check === 'object' ? check : null;
      } catch {
        return null;
      }
    }
    case CMD_STATUS:
      return undefined;
    default:
      return undefined;
  }
}

/** Convert a GameService Result into a CommandResult. */
export function toCommandResult(result, name) {
  if (!result?.ok) {
    return { kind: 'error', text: result?.error?.message ?? 'Unknown error' };
  }
  const view = result.value;
  let text;
  if (name === CMD_START || name === CMD_CHOOSE || name === CMD_STATUS) {
    if (view?.scene) text = `${view.scene.title}：${view.scene.description}`.trim();
    if (view?.status === 'ended' && view.outcome) text = view.outcome;
  } else if (name === CMD_ROLL && view?.lastCheck) {
    const c = view.lastCheck;
    text = `掷骰 ${c.dice} = ${c.total}（难度 ${c.difficulty}，${c.pass ? '成功' : '失败'}）`;
  }
  return text ? { kind: 'success', text } : { kind: 'success' };
}

/** Build command definitions from a service (exported for unit tests). */
export function commandDefinitions(service) {
  const invoke = (name) => (invocation) => {
    const arg = parseRawInput(name, invocation?.rawInput);
    if (name === CMD_ROLL && arg === null) {
      return { kind: 'error', text: 'Invalid dice check JSON' };
    }
    let result;
    switch (name) {
      case CMD_START: result = service.start(arg); break;
      case CMD_CHOOSE: result = service.choose(arg); break;
      case CMD_ROLL: result = service.roll(arg); break;
      case CMD_STATUS: result = service.status(); break;
      default: return { kind: 'error', text: `Unknown command ${name}` };
    }
    return toCommandResult(result, name);
  };
  return [
    {
      name: CMD_START,
      description: 'Start a text adventure from a built-in script id.',
      input: { hint: 'definitionId (default: demo-dungeon)' },
      handler: invoke(CMD_START),
    },
    {
      name: CMD_CHOOSE,
      description: 'Choose a current-scene choice by id.',
      input: { hint: 'choiceId' },
      handler: invoke(CMD_CHOOSE),
    },
    {
      name: CMD_ROLL,
      description: 'Independent deterministic dice check.',
      input: { hint: 'DiceCheck JSON string' },
      handler: invoke(CMD_ROLL),
    },
    {
      name: CMD_STATUS,
      description: 'Read the current bounded game view.',
      input: { hint: 'no input' },
      handler: invoke(CMD_STATUS),
    },
  ];
}

export function registerCommands(ctx, service) {
  for (const definition of commandDefinitions(service)) {
    // Defensive guard: an invalid name would throw inside register; keep the
    // effect alive but report it loudly instead of silently swallowing.
    if (!COMMAND_NAME_RE.test(definition.name)) {
      ctx.logger?.warn?.(`[dsh-if-engine] invalid command name: ${definition.name}`);
      continue;
    }
    ctx.effect(() => {
      try {
        return ctx.commands.register(definition);
      } catch (error) {
        ctx.logger?.warn?.(`[dsh-if-engine] command ${definition.name} unavailable: ${error?.message ?? error}`);
        return () => {};
      }
    }, `dsh-if-engine: command ${definition.name}`);
  }
}
