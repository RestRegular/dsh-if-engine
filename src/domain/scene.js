/**
 * Scene graph helpers. Pure layer.
 * Contract: docs/contracts.md §2 (Scene / Choice).
 */

/** Return the scene definition or undefined. */
export function getScene(definition, sceneId) {
  return definition?.scenes?.[sceneId];
}

/** Find a choice by id in a scene. */
export function findChoice(scene, choiceId) {
  return scene?.choices?.find((c) => c.id === choiceId);
}

/** List choice summaries (id + label) for a scene. */
export function listChoices(scene) {
  return (scene?.choices ?? []).map(({ id, label }) => ({ id, label }));
}

/** Resolve an optional toSceneId; null when absent. */
export function nextSceneId(choice) {
  return choice?.toSceneId ?? null;
}
