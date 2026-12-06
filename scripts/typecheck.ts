/**
 * `npm run typecheck`: type-check every area with its own tsconfig, so each area keeps its own
 * rules (src/engine has no DOM/Node/Workers types at all). Exits non-zero on any error.
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

export const PROJECTS = [
  'tsconfig.json',
  'src/engine/tsconfig.json',
  'src/worker/tsconfig.json',
  'functions/tsconfig.json',
  'src/web/tsconfig.json',
  'scripts/tsconfig.json',
  'test/engine/tsconfig.json',
  'test/worker/tsconfig.json',
  'test/web/tsconfig.json',
  'test/scripts/tsconfig.json',
] as const;

function main(): void {
  const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
  let failed = 0;
  for (const project of PROJECTS) {
    const result = spawnSync(process.execPath, [tsc, '-p', project, '--pretty'], { stdio: 'inherit' });
    if (result.status !== 0) {
      failed++;
      console.error(`typecheck failed: ${project}`);
    } else {
      console.log(`ok  ${project}`);
    }
  }
  if (failed > 0) process.exit(1);
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) main();
