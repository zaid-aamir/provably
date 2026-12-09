/**
 * The analysis engine and its text model (src/engine/text-model.json, ~170 KB) load lazily, as
 * their own files, so the home page and the main bundle stay small (the 44 kB budget). Same origin
 * only (the CSP is 'self'). If the text model fails to load, the report is still made, just
 * without the text signal; if the engine fails to load, loadEngine resolves to null.
 */
import type { analyze } from '../../engine/analyze';
import type { TextModel, TextModelFile } from '../../engine/text-model';

let pendingModel: Promise<TextModel | null> | null = null;

export function loadTextModel(): Promise<TextModel | null> {
  pendingModel ??= Promise.all([import('../../engine/text-model'), import('../../engine/text-model.json')])
    .then(([code, m]) => {
      const file = (m as { default: TextModelFile }).default;
      return file.version > 0 ? code.decodeTextModel(file) : null;
    })
    .catch(() => null);
  return pendingModel;
}

export interface LoadedEngine {
  analyze: typeof analyze;
  textModel: TextModel | null;
}

/** The engine's analyze() with the text model, or null when the engine could not be loaded. */
export function loadEngine(): Promise<LoadedEngine | null> {
  return Promise.all([import('../../engine/analyze'), loadTextModel()])
    .then(([engine, textModel]) => ({ analyze: engine.analyze, textModel }))
    .catch(() => null);
}
