/**
 * Client-callable session commands. Contract: docs/contracts.md §8/§11 (H6).
 *
 * DSH's `ctx.commands.register()` registers a Host command callable through
 * `ctx.remote.commands.execute()` from the Client. The exact execute signature
 * remains unverified in this installation (contract §9/§11 TODO); the command
 * definitions here follow the verified rewind-plugin pattern:
 *   ctx.commands.register({ name, description, input: { hint }, handler(invocation) })
 * Each handler calls the SAME GameService method as the Agent tool.
 *
 * TODO(inspection): confirm the Client-side execute() entry and invocation
 * payload shape once an inspection-enabled environment is available (lead Q6).
 */

const PREFIX = 'dsh-if-engine';

function payloadOf(invocation) {
  const input = invocation?.input ?? invocation?.arguments ?? invocation?.args ?? invocation;
  return input && typeof input === 'object' ? input : {};
}

export function registerCommands(ctx, service) {
  const definitions = [
    {
      name: `${PREFIX}.game_start`,
      description: 'Start a text adventure from a built-in script id.',
      input: { hint: 'definitionId (default: demo-dungeon)' },
      handler: (invocation) => service.start({ definitionId: payloadOf(invocation).definitionId ?? 'demo-dungeon' }),
    },
    {
      name: `${PREFIX}.game_choose`,
      description: 'Choose a current-scene choice by id.',
      input: { hint: 'choiceId' },
      handler: (invocation) => service.choose(payloadOf(invocation).choiceId),
    },
    {
      name: `${PREFIX}.game_roll`,
      description: 'Independent deterministic dice check.',
      input: { hint: 'check (DiceCheck object)' },
      handler: (invocation) => service.roll(payloadOf(invocation).check),
    },
    {
      name: `${PREFIX}.game_status`,
      description: 'Read the current bounded game view.',
      input: { hint: 'no input' },
      handler: () => service.status(),
    },
  ];
  for (const definition of definitions) {
    ctx.effect(() => {
      try {
        return ctx.commands.register(definition);
      } catch (error) {
        ctx.logger?.warn?.(`[dsh-if-engine] command ${definition.name} unavailable: ${error?.message ?? error}`);
        return () => {};
      }
    }, `${PREFIX}: command ${definition.name}`);
  }
}
