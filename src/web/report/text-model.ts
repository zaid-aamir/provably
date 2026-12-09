/**
 * The text model (src/engine/text-model.json, ~200 KB) is loaded lazily, as its own file, so the
 * home page and the main bundle stay small. Same origin only (the CSP is 'self'). If it fails to
 * load, the report is still made, just without the text signal.
 */
import { decodeTextModel, type TextModel, type TextModelFile } from '../../engine/text-model';

let pending: Promise<TextModel | null> | null = null;

export function loadTextModel(): Promise<TextModel | null> {
  pending ??= import('../../engine/text-model.json')
    .then((m) => {
      const file = (m as { default: TextModelFile }).default;
      return file.version > 0 ? decodeTextModel(file) : null;
    })
    .catch(() => null);
  return pending;
}
