import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { findPackageRoot, isRecord } from '@williamthorsen/nmr-core';
import { Ajv } from 'ajv';
import { assert, describe, expect, it } from 'vitest';

import { KNOWN_OVERRIDE_FIELDS, OVERRIDE_KEY_PATTERN, validateChangelogOverrides } from '../loadChangelogOverrides.ts';

const schemaPath = resolve(findPackageRoot(import.meta.url), 'schemas', 'changelog-overrides.json');

const FULL_HASH = '1ce3d2f915d39eba52f1792b44ad02d21deafba5';

/** Inputs paired with the verdict that the schema and the loader each return; `true` means accepted. */
const VERDICT_FIXTURES: Array<{ fixture: string; input: unknown; schema: boolean; loader: boolean }> = [
  { fixture: 'an empty file', input: {}, schema: true, loader: true },
  { fixture: 'a full-hash key', input: { [FULL_HASH]: { audience: 'skip' } }, schema: true, loader: true },
  { fixture: 'a short-prefix key', input: { '1ce3d2f': { audience: 'skip' } }, schema: true, loader: true },
  { fixture: 'an ordinal key', input: { '1ce3d2f:2': { audience: 'skip' } }, schema: true, loader: true },
  { fixture: 'a `description` alone', input: { '1ce3d2f': { description: 'Adds x' } }, schema: true, loader: true },
  { fixture: 'a `body` alone', input: { '1ce3d2f': { body: 'Details' } }, schema: true, loader: true },
  { fixture: 'a `breaking` alone', input: { '1ce3d2f': { breaking: false } }, schema: true, loader: true },
  {
    fixture: 'every field',
    input: { '1ce3d2f': { audience: 'skip', description: 'Adds x', body: 'Details', breaking: true } },
    schema: true,
    loader: true,
  },
  {
    fixture: 'a `$schema` string',
    input: { $schema: '../schema.json', '1ce3d2f': { audience: 'skip' } },
    schema: true,
    loader: true,
  },
  { fixture: 'an uppercase key', input: { '1CE3D2F': { audience: 'skip' } }, schema: false, loader: false },
  { fixture: 'a non-hex key', input: { main: { audience: 'skip' } }, schema: false, loader: false },
  { fixture: 'a `:0` ordinal', input: { '1ce3d2f:0': { audience: 'skip' } }, schema: false, loader: false },
  { fixture: 'a `:01` ordinal', input: { '1ce3d2f:01': { audience: 'skip' } }, schema: false, loader: false },
  { fixture: 'an unknown field', input: { '1ce3d2f': { audience: 'skip', scope: 'x' } }, schema: false, loader: false },
  { fixture: 'an empty entry', input: { '1ce3d2f': {} }, schema: false, loader: false },
  { fixture: 'a non-object entry', input: { '1ce3d2f': 'skip' }, schema: false, loader: false },
  { fixture: 'an unknown `audience`', input: { '1ce3d2f': { audience: 'public' } }, schema: false, loader: false },
  { fixture: 'a non-string `description`', input: { '1ce3d2f': { description: 1 } }, schema: false, loader: false },
  { fixture: 'a non-string `body`', input: { '1ce3d2f': { body: 1 } }, schema: false, loader: false },
  { fixture: 'a non-boolean `breaking`', input: { '1ce3d2f': { breaking: 'yes' } }, schema: false, loader: false },
  { fixture: 'a non-string `$schema`', input: { $schema: 42 }, schema: false, loader: false },
  { fixture: 'a non-object file', input: ['1ce3d2f'], schema: false, loader: false },
  // The file format reserves these audiences, which the loader does not yet support.
  { fixture: "audience 'all'", input: { '1ce3d2f': { audience: 'all' } }, schema: true, loader: false },
  { fixture: "audience 'dev'", input: { '1ce3d2f': { audience: 'dev' } }, schema: true, loader: false },
];

describe('changelog-overrides.json schema', () => {
  const schema: unknown = JSON.parse(readFileSync(schemaPath, 'utf8'));

  it('declares draft-07 as its meta-schema', () => {
    // eslint-disable-next-line unicorn/prefer-https -- draft-07's meta-schema $id is canonically http; it identifies the schema, it is not fetched
    expect(schema).toMatchObject({ $schema: 'http://json-schema.org/draft-07/schema#' });
  });

  it('allows a `$schema` string and rejects every other non-override key', () => {
    expect(schema).toMatchObject({
      type: 'object',
      additionalProperties: false,
      properties: { $schema: { type: 'string' } },
    });
  });

  it("keys overrides by the loader's key pattern alone", () => {
    expect(Object.keys(readPatternProperties(schema))).toStrictEqual([OVERRIDE_KEY_PATTERN.source]);
  });

  it("declares exactly the loader's override fields, and at least one of them", () => {
    const overrideSchema = readPatternProperties(schema)[OVERRIDE_KEY_PATTERN.source];
    expect(overrideSchema).toMatchObject({ type: 'object', additionalProperties: false, minProperties: 1 });
    assert(isRecord(overrideSchema) && isRecord(overrideSchema['properties']));
    expect(Object.keys(overrideSchema['properties']).toSorted()).toStrictEqual([...KNOWN_OVERRIDE_FIELDS].toSorted());
  });

  it('types each field as the loader does', () => {
    expect(readPatternProperties(schema)[OVERRIDE_KEY_PATTERN.source]).toMatchObject({
      properties: {
        audience: { enum: ['all', 'dev', 'skip'] },
        description: { type: 'string' },
        body: { type: 'string' },
        breaking: { type: 'boolean' },
      },
    });
  });
});

describe('changelog-overrides.json schema and the loader', () => {
  const validateWithSchema = new Ajv({ strict: true }).compile(JSON.parse(readFileSync(schemaPath, 'utf8')));

  it.each(VERDICT_FIXTURES)('return the expected verdicts for $fixture', ({ input, schema, loader }) => {
    const verdicts = {
      schema: validateWithSchema(input),
      loader: validateChangelogOverrides(input).errors.length === 0,
    };

    expect(verdicts).toStrictEqual({ schema, loader });
  });
});

// region | Helpers

/** Returns the schema's `patternProperties`, failing the test when it is not an object. */
function readPatternProperties(schema: unknown): Record<string, unknown> {
  assert(isRecord(schema) && isRecord(schema['patternProperties']));
  return schema['patternProperties'];
}

// endregion | Helpers
