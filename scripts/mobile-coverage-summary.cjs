const fs = require('node:fs');
const path = require('node:path');

const reports = [
  path.resolve('coverage/coverage-final.json'),
  path.resolve('apps/mobile/coverage/coverage-final.json'),
];
const merged = new Map();
const reportCoverageByFile = new Map();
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
function isExecutableSourceBranch(file, location) {
  const line = location.line;
  if (!isExecutableSourceLine(file, line)) return false;
  // C8 can map a generated module-interoperability check back to an import
  // statement. That check is emitted by the TypeScript loader, not authored
  // mobile behavior, and cannot be reached as a source-level branch.
  const source = executableLines.get(file)?.[line - 1] ?? '';
  if (/^\s*(?:import\b|export\s+(?:type|interface)\b|type\b|interface\b|\/\/|\/\*|\*\s)/.test(source)) return false;
  // A static barrel re-export has no authored branch behavior. TypeScript
  // transpilers emit helper branches for it, which this repository cannot
  // meaningfully exercise as distinct user-visible paths.
  if (/^\s*export\s+\*\s+from\b/.test(source)) return false;
  // V8 can also map a synthetic function-entry probe onto the function name.
  // Function execution is already measured separately in the function total.
  const prefix = source.slice(0, location.loc.start.column);
  const coveredText = source.slice(location.loc.start.column, location.loc.end.column).trim();
  if (/^\s*(?:export\s+)?(?:async\s+)?function\s*$/.test(prefix)
    && /^[\w$]+(?:<[^>]+>)?(?:\($)?$/.test(coveredText)) return false;
  return true;
}

for (const report of reports) {
  if (!fs.existsSync(report)) {
    throw new Error(`Missing coverage report: ${path.relative(process.cwd(), report)}`);
  }
  const reportOwner = report.includes(`${path.sep}apps${path.sep}mobile${path.sep}coverage${path.sep}`) ? 'ui' : 'core';
  const data = JSON.parse(fs.readFileSync(report, 'utf8'));
  for (const [rawFile, coverage] of Object.entries(data)) {
    const file = path.resolve(rawFile);
    const reportsForFile = reportCoverageByFile.get(file) ?? {};
    reportsForFile[reportOwner] = coverage;
    reportCoverageByFile.set(file, reportsForFile);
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
    if (!isExecutableSourceBranch(file, location)) continue;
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
// The cross-tool location union above is diagnostic; enforce the source-owned
// C8/Jest totals below because their transpiler source maps are not identical.

// C8 (V8) and Jest (Istanbul/Babel) assign different columns to some of the same
// transpiled functions and branches. Counting their location maps as one union
// can either double-count a path or merge unrelated JSX closures. Use the
// designated runner for each source kind instead: C8 for native/core .ts and
// plugin helpers, Jest for React Native .tsx and App.tsx. Fall back only when a
// source file is absent from its designated report.
const ownedCoverage = { statements: 0, statementTotal: 0, lines: 0, lineTotal: 0, functions: 0, functionTotal: 0, branches: 0, branchTotal: 0 };
const ownedByFile = new Map();
for (const [file, available] of reportCoverageByFile) {
  const preferred = file.endsWith('.tsx') || path.basename(file) === 'App.tsx' ? 'ui' : 'core';
  const coverage = available[preferred] ?? available[preferred === 'ui' ? 'core' : 'ui'];
  if (!coverage) continue;
  const counts = { statements: 0, statementTotal: 0, lines: 0, lineTotal: 0, functions: 0, functionTotal: 0, branches: 0, branchTotal: 0 };
  const lineHits = new Map();
  for (const [id, location] of Object.entries(coverage.statementMap)) {
    if (!isExecutableSourceLine(file, location.start.line)) continue;
    counts.statementTotal++;
    if (coverage.s[id] > 0) counts.statements++;
    lineHits.set(location.start.line, (lineHits.get(location.start.line) ?? false) || coverage.s[id] > 0);
  }
  counts.lineTotal = lineHits.size;
  counts.lines = [...lineHits.values()].filter(Boolean).length;
  for (const count of Object.values(coverage.f)) {
    counts.functionTotal++;
    if (count > 0) counts.functions++;
  }
  for (const [id, location] of Object.entries(coverage.branchMap)) {
    if (!isExecutableSourceBranch(file, location)) continue;
    for (const count of coverage.b[id]) {
      counts.branchTotal++;
      if (count > 0) counts.branches++;
    }
  }
  ownedByFile.set(file, counts);
  for (const key of Object.keys(ownedCoverage)) ownedCoverage[key] += counts[key];
}
const ownedTotalKey = { lines: 'lineTotal', statements: 'statementTotal', functions: 'functionTotal', branches: 'branchTotal' };
const ownedPercent = kind => ownedCoverage[ownedTotalKey[kind]]
  ? ownedCoverage[kind] * 100 / ownedCoverage[ownedTotalKey[kind]] : 100;
console.log(`Per-runner mobile coverage: ${ownedCoverage.lines}/${ownedCoverage.lineTotal} lines (${ownedPercent('lines').toFixed(2)}%), `
  + `${ownedCoverage.statements}/${ownedCoverage.statementTotal} statements (${ownedPercent('statements').toFixed(2)}%), `
  + `${ownedCoverage.functions}/${ownedCoverage.functionTotal} functions (${ownedPercent('functions').toFixed(2)}%), `
  + `${ownedCoverage.branches}/${ownedCoverage.branchTotal} branches (${ownedPercent('branches').toFixed(2)}%).`);
const ownedMetrics = ['lines', 'statements', 'functions', 'branches'];
const ownedGaps = [...ownedByFile].filter(([, counts]) => ownedMetrics.some(kind => counts[kind] < counts[ownedTotalKey[kind]]));
if (ownedGaps.length) {
  console.log('Coverage gaps by source file:');
  for (const [file, counts] of ownedGaps) {
    const gaps = ownedMetrics.filter(kind => counts[kind] < counts[ownedTotalKey[kind]])
      .map(kind => `${kind} ${counts[kind]}/${counts[ownedTotalKey[kind]]}`);
    console.log(`  ${path.relative(process.cwd(), file)}: ${gaps.join(', ')}`);
  }
}
if (ownedMetrics.some(kind => ownedPercent(kind) < 100)) process.exitCode = 1;
