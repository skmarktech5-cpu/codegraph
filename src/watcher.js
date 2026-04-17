import { watch } from 'node:fs';
import { join, sep, relative, isAbsolute, resolve } from 'node:path';
import { detectLanguage } from './scanner.js';
import { rebuildFile } from './builder.js';

const IGNORE_DIRS = new Set([
  'node_modules', '.git', '.next', 'dist', 'build', 'out', 'coverage',
  '.turbo', '.vercel', '.cache', '__pycache__', '.venv', 'venv', '.code-graph'
]);

export function startWatcher(projectRoot, { debounceMs = 300, onUpdate = () => {} } = {}) {
  const pending = new Map();
  const watchers = [];
  let closed = false;

  function handleChange(filePath) {
    if (closed) return;
    if (!detectLanguage(filePath)) return;
    if (pending.has(filePath)) clearTimeout(pending.get(filePath));
    pending.set(filePath, setTimeout(() => {
      pending.delete(filePath);
      try {
        const result = rebuildFile(projectRoot, filePath);
        onUpdate({ filePath, result });
      } catch (err) {
        onUpdate({ filePath, error: err.message });
      }
    }, debounceMs));
  }

  try {
    const w = watch(projectRoot, { recursive: true }, (eventType, filename) => {
      if (!filename) return;
      const parts = filename.split(sep);
      if (parts.some((p) => IGNORE_DIRS.has(p))) return;
      const full = resolve(projectRoot, filename);
      const rel = relative(projectRoot, full);
      if (rel.startsWith('..') || isAbsolute(rel)) return;
      handleChange(full);
    });
    watchers.push(w);
  } catch (err) {
    console.error('[codegraph] watcher unavailable:', err.message);
  }

  return {
    stop() {
      closed = true;
      for (const w of watchers) { try { w.close(); } catch {} }
      for (const t of pending.values()) clearTimeout(t);
      pending.clear();
    },
  };
}
