const IMPORT_RE = /^\s{0,20}import\s+(?:(?:\{([^}]{0,2000})\}|(\*\s+as\s+\w{1,80})|(\w{1,80}))(?:\s*,\s*(?:\{([^}]{0,2000})\}|(\w{1,80})))?\s+from\s+)?['"]([^'"\n]{1,500})['"]/gm;
const REQUIRE_RE = /(?:^|[^.\w])require\s*\(\s*['"]([^'"\n]{1,500})['"]\s*\)/g;
const DYN_IMPORT_RE = /import\s*\(\s*['"]([^'"\n]{1,500})['"]\s*\)/g;

const FUNCTION_RE = /^\s{0,20}(export\s+(?:default\s+)?)?(async\s+)?function\s+\*?(\w{1,80})\s*\(([^)]{0,1000})\)/gm;
const ARROW_RE = /^\s{0,20}(export\s+(?:default\s+)?)?(?:const|let|var)\s+(\w{1,80})\s*(?::\s*[^=\n]{0,200})?\s*=\s*(async\s+)?\(([^)]{0,1000})\)\s*(?::\s*[^=\n]{0,200})?\s*=>/gm;
const CLASS_RE = /^\s{0,20}(export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+(\w{1,80})(?:\s+extends\s+(\w{1,80}))?/gm;
const TYPE_RE = /^\s{0,20}(export\s+)?(?:type|interface)\s+(\w{1,80})/gm;
const EXPORT_NAMED_RE = /^\s{0,20}export\s+\{([^}]{0,2000})\}/gm;
const EXPORT_DEFAULT_RE = /^\s{0,20}export\s+default\s+(\w{1,80})?/gm;

function lineFromIndex(content, idx) {
  let line = 1;
  for (let i = 0; i < idx && i < content.length; i++) {
    if (content[i] === '\n') line++;
  }
  return line;
}

function stripComments(content) {
  return content
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/^\s*\/\/.*$/gm, '');
}

export function parseJS(content) {
  const stripped = stripComments(content);
  const imports = [];
  const symbols = [];

  for (const m of stripped.matchAll(IMPORT_RE)) {
    const source = m[6];
    const names = [];
    if (m[1]) names.push(...m[1].split(',').map((s) => s.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean));
    if (m[3]) names.push(m[3]);
    if (m[4]) names.push(...m[4].split(',').map((s) => s.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean));
    if (m[5]) names.push(m[5]);
    imports.push({ source, names, line: lineFromIndex(stripped, m.index) });
  }
  for (const m of stripped.matchAll(REQUIRE_RE)) {
    imports.push({ source: m[1], names: [], line: lineFromIndex(stripped, m.index) });
  }
  for (const m of stripped.matchAll(DYN_IMPORT_RE)) {
    imports.push({ source: m[1], names: [], line: lineFromIndex(stripped, m.index) });
  }

  for (const m of stripped.matchAll(FUNCTION_RE)) {
    symbols.push({
      name: m[3],
      kind: 'function',
      exported: !!m[1],
      line: lineFromIndex(stripped, m.index),
      signature: `${m[2] || ''}function ${m[3]}(${m[4] || ''})`.trim(),
    });
  }
  for (const m of stripped.matchAll(ARROW_RE)) {
    symbols.push({
      name: m[2],
      kind: 'function',
      exported: !!m[1],
      line: lineFromIndex(stripped, m.index),
      signature: `const ${m[2]} = (${m[4] || ''}) => ...`,
    });
  }
  for (const m of stripped.matchAll(CLASS_RE)) {
    symbols.push({
      name: m[2],
      kind: 'class',
      exported: !!m[1],
      line: lineFromIndex(stripped, m.index),
      signature: m[3] ? `class ${m[2]} extends ${m[3]}` : `class ${m[2]}`,
    });
  }
  for (const m of stripped.matchAll(TYPE_RE)) {
    symbols.push({
      name: m[2],
      kind: 'type',
      exported: !!m[1],
      line: lineFromIndex(stripped, m.index),
    });
  }
  for (const m of stripped.matchAll(EXPORT_NAMED_RE)) {
    for (const raw of m[1].split(',')) {
      const name = raw.trim().split(/\s+as\s+/)[0].trim();
      if (name && !symbols.find((s) => s.name === name)) {
        symbols.push({ name, kind: 'export', exported: true, line: lineFromIndex(stripped, m.index) });
      } else if (name) {
        const existing = symbols.find((s) => s.name === name);
        if (existing) existing.exported = true;
      }
    }
  }

  return { imports, symbols };
}
