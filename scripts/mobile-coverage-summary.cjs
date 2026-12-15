const fs = require('node:fs');
const path = require('node:path');

const reports = [
  path.resolve('coverage/coverage-final.json'),
  path.resolve('apps/mobile/coverage/coverage-final.json'),
];
const merged = new Map();
const getFile = file => {
  if (!merged.has(file)) merged.set(file, { lines: new Map(), statements: new Map(), branches: new Map(), functions: new Map() });
  return merged.get(file);
};
const executableLines = new Map();
function isExecutableSourceLine(file, line) {
  if (!executableLines.has(file)) {
    try { executableLines.set(file, fs.readFileSync(file, 'utf8').split(/\r?\n/)); }
    catch { executableLines.set(file, null); }
  }
  const source = executableLines.get(file)?.[line - 1];
  // V8/source-map versions can assign a synthetic statement to a closing brace.
  // Braces alone are syntax, so they are not executable coverage obligations.
  return source === undefined || !/^\s*[}\])]+[;,]?\s*$/.test(source);
}

for (const report of reports) {
  if (!fs.existsSync(report)) {
    throw new Error(`Missing coverage report: ${path.relative(process.cwd(), report)}`);
  }
  const data = JSON.parse(fs.readFileSync(report, 'utf8'));
  for (const [rawFile, coverage] of Object.entries(data)) {
    const file = path.resolve(rawFile);
    const target = getFile(file);
    for (const [id, location] of Object.entries(coverage.statementMap)) {
      if (!isExecutableSourceLine(file, location.start.line)) continue;
      const key = `${location.start.line}:${location.start.column}-${location.end.line}:${location.end.column}`;
      target.statements.set(key, (target.statements.get(key) ?? false) || coverage.s[id] > 0);
      const line = location.start.line;
      target.lines.set(line, (target.lines.get(line) ?? false) || coverage.s[id] > 0);
    }
    for (const [id, location] of Object.entries(coverage.fnMap)) {
      const key = `${location.loc.start.line}:${location.loc.start.column}`;
      target.functions.set(key, (target.functions.get(key) ?? false) || coverage.f[id] > 0);
    }
    for (const [id, location] of Object.entries(coverage.branchMap)) {
      const key = `${location.type}:${location.line}:${location.loc.start.column}-${location.loc.end.column}`;
      const previous = target.branches.get(key) ?? [];
      const counts = coverage.b[id];
      target.branches.set(key, counts.map((count, index) => (previous[index] ?? false) || count > 0));
    }
  }
}

function summarize(kind) {
  const counts = [...merged.values()].flatMap(file => [...file[kind].values()].flat());
  const covered = counts.filter(Boolean).length;
  return { covered, total: counts.length, percent: counts.length ? covered * 100 / counts.length : 100 };
}

const statementCoverage = summarize('statements');
const lineCoverage = summarize('lines');
const functionCoverage = summarize('functions');
const branchCoverage = summarize('branches');
console.log(`Combined mobile coverage: ${lineCoverage.covered}/${lineCoverage.total} lines (${lineCoverage.percent.toFixed(2)}%), `
  + `${statementCoverage.covered}/${statementCoverage.total} statements (${statementCoverage.percent.toFixed(2)}%), `
  + `${functionCoverage.covered}/${functionCoverage.total} functions (${functionCoverage.percent.toFixed(2)}%), `
  + `${branchCoverage.covered}/${branchCoverage.total} branches (${branchCoverage.percent.toFixed(2)}%).`);
if (lineCoverage.percent < 100 || statementCoverage.percent < 100) process.exitCode = 1;
