import { existsSync, statSync } from 'node:fs';
import { dirname, join, resolve, relative, isAbsolute, posix } from 'node:path';

const JS_EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
const INDEX_EXTS = ['index.ts', 'index.tsx', 'index.js', 'index.jsx'];
const PY_EXTS = ['.py'];

function tryFile(base, exts) {
  for (const ext of exts) {
    const p = base + ext;
    if (existsSync(p) && statSync(p).isFile()) return p;
  }
  if (existsSync(base) && statSync(base).isFile()) return base;
  return null;
}

function tryDir(base, indexFiles) {
  for (const idx of indexFiles) {
    const p = join(base, idx);
    if (existsSync(p) && statSync(p).isFile()) return p;
  }
  return null;
}

export function resolveJS(source, fromFile, projectRoot, aliases = {}) {
  const aliasKeys = Object.keys(aliases).sort((a, b) => b.length - a.length);
  for (const alias of aliasKeys) {
    if (source === alias || source.startsWith(alias + '/')) {
      const rel = source === alias ? '' : source.slice(alias.length + 1);
      const abs = resolve(projectRoot, aliases[alias], rel);
      return tryFile(abs, JS_EXTS) || tryDir(abs, INDEX_EXTS);
    }
  }
  if (source.startsWith('.') || source.startsWith('/') || isAbsolute(source)) {
    const baseDir = dirname(fromFile);
    const abs = resolve(baseDir, source);
    return tryFile(abs, JS_EXTS) || tryDir(abs, INDEX_EXTS);
  }
  if (source.startsWith('@/')) {
    const abs = resolve(projectRoot, source.slice(2));
    return tryFile(abs, JS_EXTS) || tryDir(abs, INDEX_EXTS);
  }
  return null;
}

export function resolvePython(source, fromFile, projectRoot) {
  if (!source) return null;
  const parts = source.split('.');
  const relBase = resolve(projectRoot, ...parts);
  const candidate = tryFile(relBase, PY_EXTS) || tryDir(relBase, ['__init__.py']);
  if (candidate) return candidate;
  if (source.startsWith('.')) {
    const dots = source.match(/^\.+/)[0].length;
    const rest = source.slice(dots).split('.').filter(Boolean);
    let dir = dirname(fromFile);
    for (let i = 1; i < dots; i++) dir = dirname(dir);
    const abs = resolve(dir, ...rest);
    return tryFile(abs, PY_EXTS) || tryDir(abs, ['__init__.py']);
  }
  return null;
}

