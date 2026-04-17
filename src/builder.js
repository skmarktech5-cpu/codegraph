import { walk, detectLanguage, isTestFile, isEntryFile, readFileSafe } from './scanner.js';
import { parseJS } from './parsers/js.js';
import { parsePython } from './parsers/python.js';
import { resolveJS, resolvePython } from './resolver.js';
import {
  openDb, hashContent, upsertFile, insertSymbols, insertImports,
  rebuildEdges, deleteFile, allFiles, stats
} from './db.js';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const TSCONFIG_MAX_BYTES = 256 * 1024;

function stripJsonc(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
    .replace(/,(\s*[}\]])/g, '$1');
}

function loadAliases(projectRoot) {
  const aliases = {};
  const tsconfig = join(projectRoot, 'tsconfig.json');
  if (!existsSync(tsconfig)) return aliases;
  try {
    const size = existsSync(tsconfig) ? readFileSync(tsconfig).length : 0;
    if (size > TSCONFIG_MAX_BYTES) return aliases;
    const raw = readFileSync(tsconfig, 'utf8');
    const json = JSON.parse(stripJsonc(raw));
    const paths = json?.compilerOptions?.paths || {};
    const baseUrl = json?.compilerOptions?.baseUrl || '.';
    for (const [k, v] of Object.entries(paths)) {
      if (Array.isArray(v) && v.length > 0) {
        const alias = k.replace(/\/\*$/, '');
        const target = String(v[0]).replace(/\/\*$/, '');
        aliases[alias] = join(baseUrl, target);
      }
    }
  } catch {}
  return aliases;
}

function parseFile(path, language) {
  const content = readFileSafe(path);
  if (content === null) return null;
  let parsed;
  if (language === 'typescript' || language === 'javascript') {
    parsed = parseJS(content);
  } else if (language === 'python') {
    parsed = parsePython(content);
  } else {
    return null;
  }
  return { content, ...parsed };
}

function resolveImports(imports, fromFile, language, projectRoot, aliases) {
  return imports.map((imp) => {
    let resolved = null;
    if (language === 'typescript' || language === 'javascript') {
      resolved = resolveJS(imp.source, fromFile, projectRoot, aliases);
    } else if (language === 'python') {
      resolved = resolvePython(imp.source, fromFile, projectRoot);
    }
    return { ...imp, resolvedPath: resolved };
  });
}

export function buildProject(projectRoot, { quiet = false } = {}) {
  const { db, dbPath } = openDb(projectRoot);
  const aliases = loadAliases(projectRoot);
  const files = walk(projectRoot);
  if (!quiet) console.error(`[codegraph] scanning ${files.length} files in ${projectRoot}`);
  let parsed = 0, skipped = 0;
  const existing = new Map(allFiles(db).map((f) => [f.path, f]));
  const seen = new Set();
  db.exec('BEGIN');
  try {
    for (const f of files) {
      seen.add(f.path);
      const content = readFileSafe(f.path);
      if (content === null) continue;
      const hash = hashContent(content);
      const prev = existing.get(f.path);
      if (prev && prev.hash === hash) { skipped++; continue; }
      const p = parseFile(f.path, f.language);
      if (!p) continue;
      const isTest = isTestFile(f.path);
      const isEntry = isEntryFile(f.path, projectRoot);
      const { id } = upsertFile(db, {
        path: f.path, language: f.language, hash, size: f.size, isTest, isEntry,
      });
      insertSymbols(db, id, p.symbols);
      const resolved = resolveImports(p.imports, f.path, f.language, projectRoot, aliases);
      insertImports(db, id, resolved);
      parsed++;
    }
    for (const oldPath of existing.keys()) {
      if (!seen.has(oldPath)) deleteFile(db, oldPath);
    }
    rebuildEdges(db);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  const s = stats(db);
  db.close();
  if (!quiet) console.error(`[codegraph] parsed=${parsed} skipped=${skipped} total=${s.fileCount} edges=${s.edgeCount}`);
  return { dbPath, parsed, skipped, ...s };
}

export function rebuildFile(projectRoot, filePath) {
  const { db } = openDb(projectRoot);
  const aliases = loadAliases(projectRoot);
  const language = detectLanguage(filePath);
  if (!language) { db.close(); return { ok: false, reason: 'unsupported' }; }
  const content = readFileSafe(filePath);
  if (content === null) {
    deleteFile(db, filePath);
    rebuildEdges(db);
    db.close();
    return { ok: true, deleted: true };
  }
  const hash = hashContent(content);
  const p = parseFile(filePath, language);
  if (!p) { db.close(); return { ok: false, reason: 'parse-failed' }; }
  const isTest = isTestFile(filePath);
  const isEntry = isEntryFile(filePath, projectRoot);
  db.exec('BEGIN');
  try {
    const { id, changed } = upsertFile(db, {
      path: filePath, language, hash, size: content.length, isTest, isEntry,
    });
    if (changed) {
      insertSymbols(db, id, p.symbols);
      const resolved = resolveImports(p.imports, filePath, language, projectRoot, aliases);
      insertImports(db, id, resolved);
      rebuildEdges(db);
    }
    db.exec('COMMIT');
    db.close();
    return { ok: true, changed };
  } catch (e) {
    db.exec('ROLLBACK');
    db.close();
    throw e;
  }
}
