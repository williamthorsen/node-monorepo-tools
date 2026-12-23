import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';

import { findMonorepoRoot, getWorkspacePackageDirs } from '@williamthorsen/nmr/workspace';
import semver from 'semver';
import { describe, expect, it } from 'vitest';

import { isRecord } from '../packages/nmr-core/src/portable/isRecord.ts';

const README_FLOOR_PATTERN = /^Requires Node\.js (\S+) or later\.$/m;

const packages = getWorkspacePackageDirs(findMonorepoRoot(import.meta.dirname)).map(readPackage);

const dependencyEdges = packages.flatMap((pkg) =>
  pkg.dependencies.map((dependency) => ({
    dependency,
    dependencyFloor: readEnginesNode(realpathSync(path.join(pkg.dir, 'node_modules', dependency))) ?? '*',
    name: pkg.name,
    packageFloor: pkg.floor,
  })),
);

const readmeFloors = packages.flatMap((pkg) => {
  const readmePath = path.join(pkg.dir, 'README.md');
  const stated = existsSync(readmePath) ? README_FLOOR_PATTERN.exec(readFileSync(readmePath, 'utf8'))?.[1] : undefined;

  return stated === undefined ? [] : { floor: pkg.floor, name: pkg.name, stated };
});

/**
 * Holds each package's `engines.node` to what a consumer can run: A floor that admits a Node version which a runtime
 * dependency excludes is a claim that installing the package disproves. Raise the package's floor to fix a failure.
 */
describe("every package's engines.node floor admits only versions that its runtime dependencies support", () => {
  it('finds dependency edges to check', () => {
    expect(dependencyEdges.length).toBeGreaterThan(0);
  });

  it.each(dependencyEdges)(
    '$name ($packageFloor) -> $dependency ($dependencyFloor)',
    ({ dependencyFloor, packageFloor }) => {
      expect(semver.subset(packageFloor, dependencyFloor)).toBe(true);
    },
  );
});

describe("every README's stated Node floor matches its manifest", () => {
  it('finds READMEs that state a floor', () => {
    expect(readmeFloors.length).toBeGreaterThan(0);
  });

  it.each(readmeFloors)('$name states $stated for $floor', ({ floor, stated }) => {
    expect(semver.coerce(stated)?.version).toBe(semver.minVersion(floor)?.version);
  });
});

// region | Helpers

interface WorkspacePackage {
  dependencies: string[];
  dir: string;
  floor: string;
  name: string;
}

/** Reads the `engines.node` range of the package in `dir`, or `undefined` when it declares none. */
function readEnginesNode(dir: string): string | undefined {
  const parsed = readManifest(dir);
  const engines = parsed['engines'];
  const node = isRecord(engines) ? engines['node'] : undefined;

  return typeof node === 'string' ? node : undefined;
}

/** Reads the package.json in `dir` as a record. */
function readManifest(dir: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
  if (!isRecord(parsed)) {
    throw new Error(`${dir} does not contain a package.json object`);
  }

  return parsed;
}

/** Reads the name, floor, and runtime dependencies of the workspace package in `dir`. */
function readPackage(dir: string): WorkspacePackage {
  const manifest = readManifest(dir);
  const name = manifest['name'];
  const floor = readEnginesNode(dir);
  if (typeof name !== 'string' || floor === undefined) {
    throw new Error(`${dir} does not contain a package.json that declares a name and engines.node`);
  }
  const dependencies = manifest['dependencies'];

  return { dependencies: isRecord(dependencies) ? Object.keys(dependencies) : [], dir, floor, name };
}

// endregion | Helpers
