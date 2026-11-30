/**
 * dsh-if-engine — Host half. DSH bundle entry.
 *
 * Registers the GameService, four Agent tools, four session commands and the
 * session projection inside ctx.effect scopes, returning nothing (ctx.effect
 * itself owns cleanup). Contract: docs/contracts.md v1.0.
 *
 * TODO(inspection): Client entry (ctx.remote.commands.execute signature and
 * Slots.listSubTree for GamePanel) remains unverified; see contract §9/§11.
 * lead裁决 Q6: do not block P0 on inspection.
 */

import { GameService } from './src/host/service.js';
import { registerTools } from './src/host/tools.js';
import { registerCommands } from './src/host/commands.js';
import { createGameProjection } from './src/host/projection.js';

export const name = 'dsh-if-engine';
export const inject = ['tools', 'commands', 'sessionProjections'];

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {Record<string, unknown>} config
 */
export function apply(ctx, config) {
  const service = new GameService();

  // Agent tools and UI commands share the one GameService (H6).
  registerTools(ctx, service);
  registerCommands(ctx, service);

  // Durable projection: replays game_* tool calls from session events (H3/H7).
  // Resolution fills the built-in definition for game_start replay (lead #5).
  ctx.effect(() => {
    const projections = ctx.sessionProjections;
    if (!projections || typeof projections.register !== 'function') return () => {};
    const definition = createGameProjection((id) => service.definitions.get(id));
    let disposed = false;
    void projections.register(definition).then((handle) => {
      if (disposed) {
        void handle?.dispose?.();
        return;
      }
      ctx.effect(() => () => {
        void handle?.dispose?.();
      }, 'dsh-if-engine projection dispose');
    }).catch((error) => {
      ctx.logger?.warn?.(`[dsh-if-engine] projection registration failed: ${error?.message ?? error}`);
    });
    return () => { disposed = true; };
  }, 'dsh-if-engine projection');

  // A per-plugin shared provider so the Client half (if mounted) can reach the
  // same service without folding events itself. Optional: skip when absent.
  ctx.inject(['dshIfEngine'], (scope) => {
    scope.effect(() => {
      if (!scope.dshIfEngine?.register) return () => {};
      try { return scope.dshIfEngine.register(service); }
      catch (error) {
        scope.logger?.warn?.(`[dsh-if-engine] provider already registered: ${error?.message ?? error}`);
        return () => {};
      }
    }, 'dsh-if-engine provider');
  });

  ctx.logger?.info?.('[dsh-if-engine] Host ready: tools, commands and projection registered');

  // ctx.effect registrations own their cleanup; no manual disposer needed.
  return () => {};
}
