/**
 * `npx tsx scripts/estimate/guard-rails.ts`: the site's AI likelihood (proof included, as a report shows
 * it) for the big repos of the 50-repo check, from the item-score dumps (ITEMSCORES_DIR) and the
 * shipped model. Guard rails: kubernetes, node, angular, rust under 70%; vscode, bun 70% or more.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { estimateFromParts, scoreDistribution, type Features, type ProofSummary } from '../../src/engine/index';

const DIR = process.env.ITEMSCORES_DIR ?? '.cache/estimate/itemscores';
export const GUARD_NOT_AI = ['kubernetes/kubernetes', 'nodejs/node', 'angular/angular', 'rust-lang/rust'];
export const GUARD_AI = ['microsoft/vscode', 'oven-sh/bun'];
const SHOW = [...GUARD_NOT_AI, ...GUARD_AI, 'django/django', 'facebook/react', 'fastapi/fastapi', 'astral-sh/uv', 'sst/opencode'];

for (const repo of SHOW) {
  const f = join(DIR, `${repo.replace('/', '__')}.json`);
  if (!existsSync(f)) {
    console.log(`${repo}: no dump`);
    continue;
  }
  const d = JSON.parse(readFileSync(f, 'utf8')) as { features: Features; proof: ProofSummary; commits: Array<[number, string, string]>; prs: Array<[number, string]>; declared: number };
  const dist = scoreDistribution(d.commits.map((c) => ({ score: c[0], date: c[1], author: c[2] })), d.prs.map((p) => ({ score: p[0], date: p[1] })));
  const features: Features = { ...d.features, values: { ...d.features.values, ...dist } };
  const e = estimateFromParts(features, { ...d.proof, configFiles: d.proof.configFiles }, undefined);
  const rail = GUARD_NOT_AI.includes(repo) ? (e.percent < 70 ? ' OK' : ' FAIL') : GUARD_AI.includes(repo) ? (e.percent >= 70 ? ' OK' : ' FAIL') : '';
  console.log(`${repo}: ${String(e.percent)}%${rail} (declared ${String(Math.round(d.declared * 100))}%) | ${e.reasons.map((r) => `${r.direction === 'up' ? '+' : '-'}${r.text}`).join(' | ')}`);
}
