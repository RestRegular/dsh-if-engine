/**
 * Agent tool registration. Contract: docs/contracts.md §10 (H6: tools call the
 * same GameService methods as UI commands). Tool results are bounded views.
 */

const NAME = 'dsh-if-engine';

/** Tool definitions in the Host's defineTool shape (no import needed). */
export function toolDefinitions(service) {
  const jsonOutput = {
    schema: { type: 'object', additionalProperties: true },
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
  };
  return [
    {
      name: 'game_start',
      description: 'Start a text adventure. Pass definitionId of a built-in script (currently "demo-dungeon"). Call this before game_choose. On failure, report error.message to the user verbatim.',
      parameters: {
        definitionId: {
          type: 'string',
          description: 'Built-in script id. Defaults to "demo-dungeon" when omitted.',
        },
      },
      output: jsonOutput,
      isConcurrencySafe: () => false,
      async execute(args) {
        return service.start({ definitionId: args.definitionId ?? 'demo-dungeon' });
      },
    },
    {
      name: 'game_choose',
      description: 'Choose one of the current scene choices by id. Use game_status first to see available choices. On failure, report error.message verbatim and do not guess the state.',
      parameters: {
        choiceId: { type: 'string', required: true, description: 'The id of the choice to take.' },
      },
      output: jsonOutput,
      isConcurrencySafe: () => false,
      async execute(args) {
        return service.choose(args.choiceId);
      },
    },
    {
      name: 'game_status',
      description: 'Read the current bounded game state: scene, choices with enabled flags, characters, items, flags, last dice result and turn. No parameters.',
      parameters: {},
      output: jsonOutput,
      isConcurrencySafe: () => true,
      async execute() {
        return service.status();
      },
    },
    {
      name: 'game_roll',
      description: 'Make an independent dice check using the deterministic in-state RNG. Does not change the scene or advance the turn. Do not recompute the result yourself.',
      parameters: {
        check: {
          type: 'object',
          required: true,
          description: 'DiceCheck: { dice: "NdM[+K]", difficulty: number, modifierAttr?: string, onSuccess?: Effect[], onFailure?: Effect[] }.',
        },
      },
      output: jsonOutput,
      isConcurrencySafe: () => false,
      async execute(args) {
        return service.roll(args.check);
      },
    },
  ];
}

/**
 * Register tools on a context effect.
 * @param ctx Host context with tools.register and effect
 * @param service GameService instance
 */
export function registerTools(ctx, service) {
  for (const definition of toolDefinitions(service)) {
    ctx.effect(() => ctx.tools.register(definition), `${NAME}: tool ${definition.name}`);
  }
}
