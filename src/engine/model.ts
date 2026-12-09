/**
 * The estimate's public constants and the shipped pattern model: the small part of the estimate
 * the pages need (labels, thresholds, the model's accuracy). Kept apart from estimate.ts so the
 * main bundle does not carry the whole engine, which loads only when a report is made
 * (src/web/report/text-model.ts). estimate.ts re-exports all of it.
 */
import model from './estimate-model.json';
import type { RepoKind } from './estimate';

/** The share of the repo the estimate is about: "30% or more was built with AI". */
export const ESTIMATE_SHARE = 0.3;

/** Verdict thresholds on the chance. */
export const VERDICT_THRESHOLDS = {
  /** chance >= likelyAi -> "Likely AI-built". */
  likelyAi: 0.7,
  /** chance >= partlyAi (and below likelyAi) -> "Partly AI-built"; below -> "No clear signs of AI". */
  partlyAi: 0.4,
} as const;

/**
 * 'likely-human' is worded "No clear signs of AI": the absence of signs is not proof a person
 * wrote it. 'cant-tell': the data cannot support a call (see CANT_TELL).
 */
export type Verdict = 'likely-ai' | 'partly-ai' | 'likely-human' | 'cant-tell';

export const VERDICT_LABEL: Readonly<Record<Verdict, string>> = {
  'likely-ai': 'Likely AI-built',
  'partly-ai': 'Partly AI-built',
  'likely-human': 'No clear signs of AI',
  'cant-tell': "Can't tell",
};

export const FEATURE_IDS = [
  'quickSuccession',
  'burstShare',
  'commitsPerDay',
  'hourSpread',
  'bodyShare',
  'bulletBodies',
  'bodyLines',
  'subjectLength',
  'subjectUniformity',
  'conventional',
  'agentWords',
  'imperativeTitles',
  'prTemplate',
  'prBullets',
  'prBodyLength',
  'bigCommits',
  'firstCommitSize',
  'singleDrop',
  'textCommits',
  'textPrs',
  'shiftText',
  'shiftLength',
  'shiftPace',
  'adoptionShift',
  'aiShare',
  'codeComments',
  'codeLineLength',
  'codeConditionals',
  'codeBroadCatch',
  'codeIdentLength',
  // Round 2: the distribution of the text model's item scores (src/engine/score-dist.ts).
  'cMedian',
  'cP75',
  'cP90',
  'cLogit',
  'cOver50',
  'cOver70',
  'cOver85',
  'cTopAuthor',
  'cAgentAuthors',
  'cTrend',
  'pMedian',
  'pP75',
  'pLogit',
  'pOver50',
  'pOver70',
  'pOver85',
  'pTrend',
] as const;

/** The code check's signals (null unless the visitor switched the code check on). */
export const CODE_FEATURES: readonly FeatureId[] = ['codeComments', 'codeLineLength', 'codeConditionals', 'codeBroadCatch', 'codeIdentLength'];

/**
 * The code check is offered only when the shipped model uses its signals. December 2026: it did
 * not help on held-out repos (76% with and without), so it ships switched off (train.ts CODE=0).
 */
export function codeCheckAvailable(m: EstimateModel = MODEL): boolean {
  return CODE_FEATURES.some((id) => ((m.features[id] as FeatureWeights | undefined)?.weight ?? 0) !== 0);
}

export type FeatureId = (typeof FEATURE_IDS)[number];

export interface FeatureWeights {
  mean: number;
  std: number;
  weight: number;
}

export interface EstimateModel {
  version: number;
  intercept: number;
  features: Record<FeatureId, FeatureWeights>;
  /** Held-out accuracy of the pattern model alone (signatures hidden); null before tuning. */
  accuracy: number | null;
  testRepos: number;
  trainRepos: number;
  /**
   * Cap pattern-only verdicts at "Partly AI-built" when there is almost no AI on the record (see
   * LOW_PROOF). train.ts turns it on while the model is not yet accurate enough on modern repos
   * with little declared AI use.
   */
  lowProofCap: boolean;
  /** Held-out accuracy by kind of repo (patterns alone), shown on the report. */
  accuracyByKind?: Partial<Record<RepoKind, { accuracy: number; repos: number }>>;
  /**
   * Turns the regression's raw log-odds into the AI likelihood (round 2): raw `t` is 50% (the site's
   * operating point, chosen on training repos), and each side has its own slope, fitted so the
   * likelihood matches how often repos at that level were AI-heavy (calibrated logit =
   * slope * (raw - t)). Missing = no calibration (raw log-odds).
   */
  calibration?: { t: number; lo: number; hi: number };
  /**
   * Held-out results at the 50% point (patterns alone, test repos never trained on): share of
   * AI-heavy repos caught and of modern human-made, mixed and pre-2021 repos flagged.
   */
  heldOut?: { aiCaught: number; modernFlagged: number; mixedFlagged: number; oldFlagged: number };
}

export const MODEL: EstimateModel = model;

/**
 * The low-proof cap (on while MODEL.lowProofCap is true): when under `share` of sampled commits
 * and of merged PRs carry AI signatures or declarations, and under `branchShare` of PRs come from
 * agent-named branches, the verdict rests on patterns alone, so the chance is held at `chance`
 * ("Partly AI-built" at most).
 */
export const LOW_PROOF = { share: 0.05, branchShare: 0.1, chance: 0.69 } as const;
