import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';

const DB_ROOT = join(homedir(), '.claude', 'code-graph');

function projectKey(projectPath) {
  return createHash('sha256').update(projectPath).digest('hex').slice(0, 16);
}

export function openDb(projectPath) {
  mkdirSync(DB_ROOT, { recursive: true });
  const key = projectKey(projectPath);
  const dbPath = join(DB_ROOT, `${key}.db`);
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  initSchema(db);
  upsertProject(db, projectPath);
  return { db, dbPath, key };
}

function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS project (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      path TEXT NOT NULL,
      indexed_at INTEGER,
      file_count INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS files (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      path TEXT UNIQUE NOT NULL,
      language TEXT,
      hash TEXT,
      size INTEGER,
      parsed_at INTEGER,
      is_test INTEGER DEFAULT 0,
      is_entry INTEGER DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_files_path ON files(path);
    CREATE INDEX IF NOT EXISTS idx_files_lang ON files(language);

    CREATE TABLE IF NOT EXISTS symbols (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      file_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      line INTEGER,
      exported INTEGER DEFAULT 0,
      signature TEXT,
      FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_symbols_file ON symbols(file_id);
    CREATE INDEX IF NOT EXISTS idx_symbols_name ON symbols(name);
    CREATE INDEX IF NOT EXISTS idx_symbols_kind ON symbols(kind);

    CREATE TABLE IF NOT EXISTS imports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      file_id INTEGER NOT NULL,
      source TEXT NOT NULL,
      resolved_path TEXT,
      imported_names TEXT,
      line INTEGER,
      FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_imports_file ON imports(file_id);
    CREATE INDEX IF NOT EXISTS idx_imports_resolved ON imports(resolved_path);

    CREATE TABLE IF NOT EXISTS edges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      src_file_id INTEGER NOT NULL,
      dst_file_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      FOREIGN KEY (src_file_id) REFERENCES files(id) ON DELETE CASCADE,
      FOREIGN KEY (dst_file_id) REFERENCES files(id) ON DELETE CASCADE,
      UNIQUE (src_file_id, dst_file_id, kind)
    );
    CREATE INDEX IF NOT EXISTS idx_edges_src ON edges(src_file_id);
    CREATE INDEX IF NOT EXISTS idx_edges_dst ON edges(dst_file_id);
  `);
}

function upsertProject(db, projectPath) {
  db.prepare(`
    INSERT INTO project (id, path, indexed_at)
    VALUES (1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET path = excluded.path
  `).run(projectPath, Date.now());
}

export function hashContent(content) {
  return createHash('sha256').update(content).digest('hex');
}

export function upsertFile(db, { path, language, hash, size, isTest, isEntry }) {
  const existing = db.prepare('SELECT id, hash FROM files WHERE path = ?').get(path);
  if (existing && existing.hash === hash) {
    return { id: existing.id, changed: false };
  }
  if (existing) {
    db.prepare(`
      UPDATE files SET language=?, hash=?, size=?, parsed_at=?, is_test=?, is_entry=?
      WHERE id=?
    `).run(language, hash, size, Date.now(), isTest ? 1 : 0, isEntry ? 1 : 0, existing.id);
    db.prepare('DELETE FROM symbols WHERE file_id=?').run(existing.id);
    db.prepare('DELETE FROM imports WHERE file_id=?').run(existing.id);
    db.prepare('DELETE FROM edges WHERE src_file_id=?').run(existing.id);
    return { id: existing.id, changed: true };
  }
  const result = db.prepare(`
    INSERT INTO files (path, language, hash, size, parsed_at, is_test, is_entry)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(path, language, hash, size, Date.now(), isTest ? 1 : 0, isEntry ? 1 : 0);
  return { id: Number(result.lastInsertRowid), changed: true };
}

export function insertSymbols(db, fileId, symbols) {
  const stmt = db.prepare(`
    INSERT INTO symbols (file_id, name, kind, line, exported, signature)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  for (const s of symbols) {
    stmt.run(fileId, s.name, s.kind, s.line || 0, s.exported ? 1 : 0, s.signature || null);
  }
}

export function insertImports(db, fileId, imports) {
  const stmt = db.prepare(`
    INSERT INTO imports (file_id, source, resolved_path, imported_names, line)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const i of imports) {
    stmt.run(fileId, i.source, i.resolvedPath || null, JSON.stringify(i.names || []), i.line || 0);
  }
}

export function rebuildEdges(db) {
  db.exec('DELETE FROM edges');
  const insert = db.prepare(`
    INSERT OR IGNORE INTO edges (src_file_id, dst_file_id, kind)
    VALUES (?, ?, 'imports')
  `);
  const rows = db.prepare(`
    SELECT i.file_id as src, f.id as dst
    FROM imports i
    JOIN files f ON f.path = i.resolved_path
    WHERE i.resolved_path IS NOT NULL
  `).all();
  for (const r of rows) insert.run(r.src, r.dst);
}

export function deleteFile(db, path) {
  db.prepare('DELETE FROM files WHERE path = ?').run(path);
}

export function allFiles(db) {
  return db.prepare('SELECT id, path, language, hash, is_test, is_entry FROM files').all();
}

export function stats(db) {
  const fileCount = db.prepare('SELECT COUNT(*) as c FROM files').get().c;
  const symbolCount = db.prepare('SELECT COUNT(*) as c FROM symbols').get().c;
  const edgeCount = db.prepare('SELECT COUNT(*) as c FROM edges').get().c;
  const project = db.prepare('SELECT path, indexed_at FROM project WHERE id=1').get();
  const byLang = db.prepare('SELECT language, COUNT(*) as c FROM files GROUP BY language').all();
  return { fileCount, symbolCount, edgeCount, project, byLang };
}
