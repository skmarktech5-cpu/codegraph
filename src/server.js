#!/usr/bin/env node
import { existsSync, statSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { McpServer } from './mcp.js';
import { buildProject, rebuildFile } from './builder.js';
import {
  blastRadius, reviewContext, querySymbol, fileSummary, deadCode, projectSummary,
} from './queries.js';
import { openDb, stats } from './db.js';
import { startWatcher } from './watcher.js';

const MAX_DEPTH = 10;
const MAX_CHANGED_FILES = 500;
const MAX_LIMIT = 1000;
const MAX_NAME_LEN = 200;

const activeWatchers = new Map();

function resolveProject(projectPath) {
  if (typeof projectPath !== 'string' || !projectPath.trim()) {
    throw new Error('projectPath is required and must be a string');
  }
  const abs = resolve(projectPath);
  if (!existsSync(abs) || !statSync(abs).isDirectory()) {
    throw new Error(`Not a directory: ${abs}`);
  }
  return abs;
}

function resolveInProject(projectRoot, filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new Error('filePath is required and must be a string');
  }
  const abs = resolve(projectRoot, filePath);
  const rel = relative(projectRoot, abs);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`filePath outside project root: ${filePath}`);
  }
  return abs;
}

function clampDepth(d, fallback = 3) {
  const n = Number(d);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(Math.floor(n), MAX_DEPTH);
}

function clampLimit(l, fallback = 50) {
  const n = Number(l);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(Math.floor(n), MAX_LIMIT);
}

function validateChangedFiles(arr) {
  if (!Array.isArray(arr)) throw new Error('changedFiles must be an array');
  if (arr.length === 0) throw new Error('changedFiles cannot be empty');
  if (arr.length > MAX_CHANGED_FILES) {
    throw new Error(`changedFiles exceeds max of ${MAX_CHANGED_FILES}`);
  }
  for (const f of arr) {
    if (typeof f !== 'string') throw new Error('changedFiles entries must be strings');
  }
  return arr;
}

function validateName(name) {
  if (typeof name !== 'string' || !name.trim()) {
    throw new Error('name is required');
  }
  if (name.length > MAX_NAME_LEN) {
    throw new Error(`name exceeds max length of ${MAX_NAME_LEN}`);
  }
  return name;
}

function ensureWatching(projectPath) {
  if (activeWatchers.has(projectPath)) return;
  const w = startWatcher(projectPath, { onUpdate: () => {} });
  activeWatchers.set(projectPath, w);
}

const tools = [
  {
    name: 'graph_build',
    description: 'Index a project: parse all supported files and build the dependency graph. Run this once per project before using other tools.',
    inputSchema: {
      type: 'object',
      properties: {
        projectPath: { type: 'string', description: 'Absolute path to the project root' },
        watch: { type: 'boolean', description: 'Start watching the project for file changes', default: true },
      },
      required: ['projectPath'],
    },
    handler: async ({ projectPath, watch = true }) => {
      const abs = resolveProject(projectPath);
      const result = buildProject(abs);
      if (watch) ensureWatching(abs);
      return {
        projectPath: abs,
        dbPath: result.dbPath,
        parsed: result.parsed,
        skipped: result.skipped,
        totalFiles: result.fileCount,
        totalSymbols: result.symbolCount,
        totalEdges: result.edgeCount,
        byLanguage: result.byLang,
        watching: watch,
      };
    },
  },
  {
    name: 'graph_status',
    description: 'Report what is currently indexed: file count, symbols, edges, language breakdown, entry points, hotspots.',
    inputSchema: {
      type: 'object',
      properties: {
        projectPath: { type: 'string', description: 'Absolute path to the project root' },
      },
      required: ['projectPath'],
    },
    handler: async ({ projectPath }) => {
      const abs = resolveProject(projectPath);
      return projectSummary(abs);
    },
  },
  {
    name: 'graph_blast_radius',
    description: 'Given a list of changed files, return all direct and indirect dependents with depth and risk scores. Use this to understand what breaks if you change a file.',
    inputSchema: {
      type: 'object',
      properties: {
        projectPath: { type: 'string' },
        changedFiles: { type: 'array', items: { type: 'string' }, description: 'Absolute paths of changed files' },
        maxDepth: { type: 'number', default: 3 },
      },
      required: ['projectPath', 'changedFiles'],
    },
    handler: async ({ projectPath, changedFiles, maxDepth = 3 }) => {
      const abs = resolveProject(projectPath);
      validateChangedFiles(changedFiles);
      const resolved = changedFiles.map((f) => resolveInProject(abs, f));
      return blastRadius(abs, resolved, { maxDepth: clampDepth(maxDepth, 3) });
    },
  },
  {
    name: 'graph_review_context',
    description: 'MOST IMPORTANT TOOL. Given changed files, returns the exact list of files Claude should read (in order) to understand a change. Includes dependents, related tests, missing test alerts. Replaces manual Grep/Glob/Read for change review.',
    inputSchema: {
      type: 'object',
      properties: {
        projectPath: { type: 'string' },
        changedFiles: { type: 'array', items: { type: 'string' } },
        maxDepth: { type: 'number', default: 2 },
      },
      required: ['projectPath', 'changedFiles'],
    },
    handler: async ({ projectPath, changedFiles, maxDepth = 2 }) => {
      const abs = resolveProject(projectPath);
      validateChangedFiles(changedFiles);
      const resolved = changedFiles.map((f) => resolveInProject(abs, f));
      return reviewContext(abs, resolved, { maxDepth: clampDepth(maxDepth, 2) });
    },
  },
  {
    name: 'graph_query_symbol',
    description: 'Search for a symbol (function, class, type) by name across the indexed project. Returns location, signature, and export status.',
    inputSchema: {
      type: 'object',
      properties: {
        projectPath: { type: 'string' },
        name: { type: 'string', description: 'Symbol name (partial match supported)' },
        kind: { type: 'string', enum: ['function', 'class', 'type', 'method', 'export'], description: 'Optional filter' },
        limit: { type: 'number', default: 50 },
      },
      required: ['projectPath', 'name'],
    },
    handler: async ({ projectPath, name, kind, limit = 50 }) => {
      const abs = resolveProject(projectPath);
      validateName(name);
      return querySymbol(abs, name, { kind, limit: clampLimit(limit, 50) });
    },
  },
  {
    name: 'graph_file_summary',
    description: 'Get a structural summary of one file: all symbols, imports, and which other files depend on it. Use instead of Read for structural questions.',
    inputSchema: {
      type: 'object',
      properties: {
        projectPath: { type: 'string' },
        filePath: { type: 'string' },
      },
      required: ['projectPath', 'filePath'],
    },
    handler: async ({ projectPath, filePath }) => {
      const abs = resolveProject(projectPath);
      const fileAbs = resolveInProject(abs, filePath);
      const summary = fileSummary(abs, fileAbs);
      if (!summary) return { error: 'File not in graph. Run graph_build first.' };
      return summary;
    },
  },
  {
    name: 'graph_dead_code',
    description: 'Find files that nothing imports (potential dead code). Excludes entry points and test files.',
    inputSchema: {
      type: 'object',
      properties: {
        projectPath: { type: 'string' },
        limit: { type: 'number', default: 50 },
      },
      required: ['projectPath'],
    },
    handler: async ({ projectPath, limit = 50 }) => {
      const abs = resolveProject(projectPath);
      return deadCode(abs, { limit: clampLimit(limit, 50) });
    },
  },
  {
    name: 'graph_refresh_file',
    description: 'Re-parse a single file on demand (use when you have just edited a file and need the graph updated immediately).',
    inputSchema: {
      type: 'object',
      properties: {
        projectPath: { type: 'string' },
        filePath: { type: 'string' },
      },
      required: ['projectPath', 'filePath'],
    },
    handler: async ({ projectPath, filePath }) => {
      const abs = resolveProject(projectPath);
      const fileAbs = resolveInProject(abs, filePath);
      return rebuildFile(abs, fileAbs);
    },
  },
];

const server = new McpServer({ name: 'codegraph', version: '1.0.0', tools });
server.start();

process.on('SIGTERM', () => {
  for (const w of activeWatchers.values()) w.stop();
  process.exit(0);
});
