#!/usr/bin/env node
import { resolve, relative, isAbsolute } from 'node:path';
import { existsSync, statSync } from 'node:fs';
import { buildProject } from './builder.js';
import { projectSummary, blastRadius, reviewContext, deadCode } from './queries.js';

const [, , cmd, ...args] = process.argv;

function usage() {
  console.log(`codegraph <command> [options]

Commands:
  build <projectPath>              Index a project
  status <projectPath>             Show graph stats
  blast <projectPath> <file>...    Blast radius for changed files
  review <projectPath> <file>...   Review context for changed files
  dead <projectPath>               Find orphan files
`);
}

function resolveProject(p) {
  if (!p) { usage(); process.exit(1); }
  const abs = resolve(p);
  if (!existsSync(abs) || !statSync(abs).isDirectory()) {
    console.error(`Not a directory: ${abs}`);
    process.exit(1);
  }
  return abs;
}

function resolveInProject(projectRoot, filePath) {
  const abs = resolve(projectRoot, filePath);
  const rel = relative(projectRoot, abs);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    console.error(`filePath outside project root: ${filePath}`);
    process.exit(1);
  }
  return abs;
}

const project = args[0] ? resolveProject(args[0]) : null;

if (cmd === 'build' && project) {
  buildProject(project);
} else if (cmd === 'status' && project) {
  console.log(JSON.stringify(projectSummary(project), null, 2));
} else if (cmd === 'blast' && project) {
  const files = args.slice(1).map((f) => resolveInProject(project, f));
  console.log(JSON.stringify(blastRadius(project, files), null, 2));
} else if (cmd === 'review' && project) {
  const files = args.slice(1).map((f) => resolveInProject(project, f));
  console.log(JSON.stringify(reviewContext(project, files), null, 2));
} else if (cmd === 'dead' && project) {
  console.log(JSON.stringify(deadCode(project), null, 2));
} else {
  usage();
  process.exit(1);
}
