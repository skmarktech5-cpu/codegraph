import { openDb } from './db.js';
import { relative } from 'node:path';

export function blastRadius(projectRoot, changedFiles, { maxDepth = 3 } = {}) {
  const { db } = openDb(projectRoot);
  try {
    const fileByPath = new Map();
    const allRows = db.prepare('SELECT id, path, is_test, is_entry FROM files').all();
    for (const r of allRows) fileByPath.set(r.path, r);

    const seedIds = new Set();
    const notFound = [];
    for (const cf of changedFiles) {
      const row = fileByPath.get(cf);
      if (row) seedIds.add(row.id);
      else notFound.push(cf);
    }

    const reverseEdges = new Map();
    const forwardEdges = new Map();
    for (const e of db.prepare('SELECT src_file_id, dst_file_id FROM edges').all()) {
      if (!reverseEdges.has(e.dst_file_id)) reverseEdges.set(e.dst_file_id, new Set());
      reverseEdges.get(e.dst_file_id).add(e.src_file_id);
      if (!forwardEdges.has(e.src_file_id)) forwardEdges.set(e.src_file_id, new Set());
      forwardEdges.get(e.src_file_id).add(e.dst_file_id);
    }

    const levels = new Map();
    for (const id of seedIds) levels.set(id, 0);
    let frontier = new Set(seedIds);
    for (let depth = 1; depth <= maxDepth; depth++) {
      const next = new Set();
      for (const id of frontier) {
        const deps = reverseEdges.get(id);
        if (!deps) continue;
        for (const dep of deps) {
          if (!levels.has(dep)) {
            levels.set(dep, depth);
            next.add(dep);
          }
        }
      }
      if (next.size === 0) break;
      frontier = next;
    }

    const fanInCount = new Map();
    for (const [dst, srcSet] of reverseEdges) fanInCount.set(dst, srcSet.size);

    const filesById = new Map(allRows.map((r) => [r.id, r]));
    const nodes = [];
    for (const [id, depth] of levels) {
      const row = filesById.get(id);
      if (!row) continue;
      const fanIn = fanInCount.get(id) || 0;
      const fanOut = (forwardEdges.get(id) || new Set()).size;
      const baseRisk = depth === 0 ? 1.0 : 1.0 / (depth + 1);
      const riskScore = +(baseRisk * (1 + Math.log10(1 + fanIn))).toFixed(3);
      nodes.push({
        path: row.path,
        relPath: relative(projectRoot, row.path),
        depth,
        isTest: !!row.is_test,
        isEntry: !!row.is_entry,
        fanIn,
        fanOut,
        riskScore,
        kind: depth === 0 ? 'changed' : depth === 1 ? 'direct' : 'indirect',
      });
    }
    nodes.sort((a, b) => a.depth - b.depth || b.riskScore - a.riskScore);

    return {
      changed: changedFiles,
      notFound,
      totalAffected: nodes.length,
      nodes,
    };
  } finally {
    db.close();
  }
}

export function reviewContext(projectRoot, changedFiles, options = {}) {
  const radius = blastRadius(projectRoot, changedFiles, options);
  const readOrder = [];
  const direct = radius.nodes.filter((n) => n.kind === 'direct');
  const changed = radius.nodes.filter((n) => n.kind === 'changed');
  const tests = radius.nodes.filter((n) => n.isTest && n.kind !== 'changed');
  const indirect = radius.nodes.filter((n) => n.kind === 'indirect' && !n.isTest);
  const missingTests = changed.filter((n) => !hasTestCompanion(projectRoot, n.path, radius.nodes));
  for (const n of direct) readOrder.push({ ...n, reason: 'direct-dependency' });
  for (const n of changed) readOrder.push({ ...n, reason: 'changed' });
  for (const n of tests) readOrder.push({ ...n, reason: 'related-test' });
  for (const n of indirect.slice(0, 10)) readOrder.push({ ...n, reason: 'indirect-dependency' });
  return {
    summary: {
      changedFiles: changed.length,
      directDependents: direct.length,
      indirectDependents: indirect.length,
      relatedTests: tests.length,
      missingTests: missingTests.length,
    },
    readOrder,
    missingTests: missingTests.map((n) => n.relPath),
  };
}

function hasTestCompanion(projectRoot, changedPath, allNodes) {
  const base = changedPath.replace(/\.(ts|tsx|js|jsx|mjs|cjs|py)$/, '');
  const tests = allNodes.filter((n) => n.isTest);
  return tests.some((t) => t.path.includes(base) || t.path.replace(/test_|_test|\.test|\.spec/, '').includes(base));
}

export function querySymbol(projectRoot, name, { kind = null, limit = 50 } = {}) {
  const { db } = openDb(projectRoot);
  try {
    let sql = `SELECT s.name, s.kind, s.line, s.exported, s.signature, f.path
               FROM symbols s JOIN files f ON f.id = s.file_id
               WHERE s.name LIKE ?`;
    const args = [`%${name}%`];
    if (kind) { sql += ' AND s.kind = ?'; args.push(kind); }
    sql += ' ORDER BY s.exported DESC, s.name LIMIT ?';
    args.push(limit);
    const rows = db.prepare(sql).all(...args);
    return rows.map((r) => ({ ...r, relPath: relative(projectRoot, r.path), exported: !!r.exported }));
  } finally {
    db.close();
  }
}

export function fileSummary(projectRoot, filePath) {
  const { db } = openDb(projectRoot);
  try {
    const file = db.prepare('SELECT * FROM files WHERE path = ?').get(filePath);
    if (!file) return null;
    const symbols = db.prepare('SELECT name, kind, line, exported, signature FROM symbols WHERE file_id = ? ORDER BY line').all(file.id);
    const imports = db.prepare('SELECT source, resolved_path, imported_names, line FROM imports WHERE file_id = ? ORDER BY line').all(file.id);
    const dependents = db.prepare(`
      SELECT f.path FROM edges e JOIN files f ON f.id = e.src_file_id WHERE e.dst_file_id = ?
    `).all(file.id);
    return {
      path: file.path,
      relPath: relative(projectRoot, file.path),
      language: file.language,
      isTest: !!file.is_test,
      isEntry: !!file.is_entry,
      symbols: symbols.map((s) => ({ ...s, exported: !!s.exported })),
      imports: imports.map((i) => ({ ...i, names: JSON.parse(i.imported_names || '[]') })),
      dependents: dependents.map((d) => relative(projectRoot, d.path)),
    };
  } finally {
    db.close();
  }
}

export function deadCode(projectRoot, { limit = 50 } = {}) {
  const { db } = openDb(projectRoot);
  try {
    const rows = db.prepare(`
      SELECT f.id, f.path, f.is_entry, f.is_test,
             (SELECT COUNT(*) FROM edges e WHERE e.dst_file_id = f.id) as fan_in
      FROM files f
      WHERE f.is_entry = 0 AND f.is_test = 0
    `).all();
    const orphans = rows.filter((r) => r.fan_in === 0)
      .map((r) => ({ path: r.path, relPath: relative(projectRoot, r.path) }))
      .slice(0, limit);
    return { count: orphans.length, files: orphans };
  } finally {
    db.close();
  }
}

export function projectSummary(projectRoot) {
  const { db } = openDb(projectRoot);
  try {
    const proj = db.prepare('SELECT path, indexed_at FROM project WHERE id=1').get();
    const fileCount = db.prepare('SELECT COUNT(*) as c FROM files').get().c;
    const symbolCount = db.prepare('SELECT COUNT(*) as c FROM symbols').get().c;
    const edgeCount = db.prepare('SELECT COUNT(*) as c FROM edges').get().c;
    const byLang = db.prepare('SELECT language, COUNT(*) as c FROM files GROUP BY language').all();
    const entries = db.prepare('SELECT path FROM files WHERE is_entry = 1 ORDER BY path LIMIT 20').all();
    const hotspots = db.prepare(`
      SELECT f.path, COUNT(e.id) as fan_in
      FROM files f LEFT JOIN edges e ON e.dst_file_id = f.id
      GROUP BY f.id ORDER BY fan_in DESC LIMIT 10
    `).all();
    return {
      project: proj,
      fileCount, symbolCount, edgeCount,
      byLanguage: byLang,
      entryPoints: entries.map((e) => relative(projectRoot, e.path)),
      hotspots: hotspots.filter((h) => h.fan_in > 0).map((h) => ({ path: relative(projectRoot, h.path), fanIn: h.fan_in })),
    };
  } finally {
    db.close();
  }
}
