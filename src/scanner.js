import { readdirSync, statSync, readFileSync, existsSync, realpathSync } from 'node:fs';
import { join, relative, resolve, sep, isAbsolute } from 'node:path';

const IGNORE_DIRS = new Set([
  'node_modules', '.git', '.next', 'dist', 'build', 'out', 'coverage',
  '.turbo', '.vercel', '.cache', '__pycache__', '.venv', 'venv', 'env',
  '.pytest_cache', '.mypy_cache', '.tox', 'target', '.idea', '.vscode',
  '.claude', '.cursor', '.DS_Store', 'tmp', 'temp', '.code-graph'
]);

const MAX_FILE_SIZE = 2 * 1024 * 1024;

const LANG_MAP = {
  '.ts': 'typescript', '.tsx': 'typescript',
  '.js': 'javascript', '.jsx': 'javascript',
  '.mjs': 'javascript', '.cjs': 'javascript',
  '.py': 'python',
};

export function detectLanguage(path) {
  const ext = path.slice(path.lastIndexOf('.')).toLowerCase();
  return LANG_MAP[ext] || null;
}

export function isTestFile(path) {
  const p = path.toLowerCase().replaceAll(sep, '/');
  return (
    /\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/.test(p) ||
    /(^|\/)tests?\//.test(p) ||
    /(^|\/)__tests__\//.test(p) ||
    /(^|\/)test_[^\/]+\.py$/.test(p) ||
    /[^\/]+_test\.py$/.test(p)
  );
}

export function isEntryFile(path, projectRoot) {
  const rel = relative(projectRoot, path).replaceAll(sep, '/');
  return (
    /^src\/app\/.+\/(page|route|layout)\.(ts|tsx|js|jsx)$/.test(rel) ||
    /^app\/.+\/(page|route|layout)\.(ts|tsx|js|jsx)$/.test(rel) ||
    /^pages\//.test(rel) ||
    /^src\/pages\//.test(rel) ||
    /^api\//.test(rel) ||
    /main\.(py|ts|js)$/.test(rel) ||
    /index\.(ts|tsx|js|jsx)$/.test(rel) && rel.split('/').length <= 2 ||
    /__main__\.py$/.test(rel)
  );
}

function isInside(root, candidate) {
  const rel = relative(root, candidate);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

export function walk(root, gitignorePatterns = []) {
  const results = [];
  let rootReal;
  try { rootReal = realpathSync(root); } catch { rootReal = root; }

  function walkDir(dir) {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') && IGNORE_DIRS.has(entry.name)) continue;
      if (IGNORE_DIRS.has(entry.name)) continue;
      if (entry.isSymbolicLink()) continue;
      const full = join(dir, entry.name);
      let realFull;
      try { realFull = realpathSync(full); } catch { continue; }
      if (!isInside(rootReal, realFull)) continue;
      if (entry.isDirectory()) {
        walkDir(full);
      } else if (entry.isFile()) {
        const lang = detectLanguage(full);
        if (!lang) continue;
        let size;
        try { size = statSync(full).size; } catch { continue; }
        if (size > MAX_FILE_SIZE) continue;
        results.push({ path: full, language: lang, size });
      }
    }
  }
  walkDir(root);
  return results;
}

export function readFileSafe(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}
