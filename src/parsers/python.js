const IMPORT_RE = /^\s{0,20}(?:from\s+([\w.]{1,200})\s+)?import\s+([\w.*,\s()]{1,500})$/gm;
const FUNCTION_RE = /^(\s{0,40})(async\s+)?def\s+(\w{1,80})\s*\(([^)]{0,1000})\)/gm;
const CLASS_RE = /^(\s{0,40})class\s+(\w{1,80})(?:\(([^)]{0,500})\))?/gm;

function lineFromIndex(content, idx) {
  let line = 1;
  for (let i = 0; i < idx && i < content.length; i++) {
    if (content[i] === '\n') line++;
  }
  return line;
}

function stripPyComments(content) {
  return content
    .replace(/"""[\s\S]*?"""/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/'''[\s\S]*?'''/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/^\s*#.*$/gm, '');
}

export function parsePython(content) {
  const stripped = stripPyComments(content);
  const imports = [];
  const symbols = [];

  for (const m of stripped.matchAll(IMPORT_RE)) {
    const from = m[1];
    const namesRaw = (m[2] || '').replace(/[()]/g, '').trim();
    const names = namesRaw.split(',').map((s) => s.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean);
    const source = from || names[0] || '';
    imports.push({
      source,
      names: from ? names : [],
      line: lineFromIndex(stripped, m.index),
    });
  }

  for (const m of stripped.matchAll(FUNCTION_RE)) {
    const indent = m[1].length;
    const name = m[3];
    symbols.push({
      name,
      kind: indent > 0 ? 'method' : 'function',
      exported: !name.startsWith('_'),
      line: lineFromIndex(stripped, m.index),
      signature: `def ${name}(${m[4] || ''})`,
    });
  }

  for (const m of stripped.matchAll(CLASS_RE)) {
    const name = m[2];
    symbols.push({
      name,
      kind: 'class',
      exported: !name.startsWith('_'),
      line: lineFromIndex(stripped, m.index),
      signature: m[3] ? `class ${name}(${m[3]})` : `class ${name}`,
    });
  }

  return { imports, symbols };
}
