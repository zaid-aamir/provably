/**
 * There is no GitHub token in CI or on the dev machine, so the Worker's queries are checked
 * offline against a copy of GitHub's PUBLIC schema (test/fixtures/github/schema.graphql,
 * descriptions stripped). This catches misspelled fields, wrong argument types and
 * missing variables before the first live run.
 */
import { readFileSync } from 'node:fs';
import { buildSchema, parse, validate, type GraphQLSchema } from 'graphql';
import { beforeAll, describe, expect, it } from 'vitest';
import { QUERIES } from '../../src/worker/scan';

let schema: GraphQLSchema;

beforeAll(() => {
  schema = buildSchema(readFileSync('test/fixtures/github/schema.graphql', 'utf8'), {
    assumeValid: true,
    assumeValidSDL: true,
  });
});

describe('GitHub GraphQL queries', () => {
  for (const [name, query] of Object.entries(QUERIES)) {
    it(`${name} is valid against GitHub's public schema`, () => {
      const errors = validate(schema, parse(query)).map((e) => e.message);
      expect(errors).toEqual([]);
    });

    it(`${name} takes every value as a variable (no string literals in the query)`, () => {
      expect(query).not.toMatch(/"/);
    });
  }
});
