const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCHEMA_FILE = path.join(__dirname, 'column_mapping_schema.json');
const PROJECT_ROOT = path.resolve(__dirname, '..');

function text(value) {
  return String(value ?? '').trim();
}

function isUrl(value) {
  try {
    const parsed = new URL(text(value));
    return ['http:', 'https:'].includes(parsed.protocol);
  } catch {
    return false;
  }
}

function profileColumns(matrix, headerRow = 1) {
  const width = Math.max(0, ...matrix.map((row) => row.length));
  const dataRows = matrix.slice(headerRow, headerRow + 30);
  return Array.from({ length: width }, (_, index) => {
    const values = dataRows.map((row) => text(row[index])).filter(Boolean);
    const header = text(matrix[headerRow - 1]?.[index]);
    const ratio = (predicate) => values.length
      ? values.filter(predicate).length / values.length
      : 0;

    return {
      column: index + 1,
      header,
      samples: values.slice(0, 5),
      nonEmpty: values.length,
      urlRatio: ratio(isUrl),
      idRatio: ratio((value) => /^(?:REQ[-_ ]?)?[A-Z0-9_-]{4,25}$/i.test(value) && !isUrl(value)),
      locationRatio: ratio((value) => (
        /\b[A-Z][a-z]+,\s*[A-Z]{2}\b/.test(value)
        || /\b(remote|hybrid|on-site|onsite)\b/i.test(value)
      )),
      titleRatio: ratio((value) => (
        value.length >= 4
        && value.length <= 140
        && /\b(engineer|developer|architect|administrator|manager|lead|analyst|specialist|consultant|devops|platform|cloud|sre|director)\b/i.test(value)
      )),
      companyRatio: ratio((value) => (
        value.length >= 2
        && value.length <= 100
        && /\b(inc|llc|ltd|limited|corp|corporation|company|group|bank|technologies|systems|services)\b/i.test(value)
      )),
    };
  });
}

function headerScore(header, words) {
  const normalized = text(header).toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  return words.some((word) => normalized.includes(word)) ? 1 : 0;
}

function heuristicMapping(matrix) {
  const possibleHeaderRows = matrix.slice(0, 5).map((row, index) => {
    const populated = row.filter((value) => text(value)).length;
    const headerWords = row.filter((value) => /url|link|posting|apply|title|role|opportunity|position|company|organization|employer|customer|client|location|where|city|place|work type|id|reference|requisition|requirement|req/i.test(text(value))).length;
    const urlValues = row.filter((value) => isUrl(value)).length;
    return { row: index + 1, score: (headerWords * 3) + populated - (urlValues * 12) };
  });
  const headerRow = possibleHeaderRows.sort((a, b) => b.score - a.score)[0]?.row || 1;
  const profiles = profileColumns(matrix, headerRow);

  const choose = (score) => profiles
    .map((column) => ({ column: column.column, score: score(column) }))
    .sort((a, b) => b.score - a.score)[0];

  const url = choose((column) => (column.urlRatio * 10) + (headerScore(column.header, ['url', 'link', 'posting']) * 4));
  const title = choose((column) => (column.titleRatio * 5) + (headerScore(column.header, ['title', 'role', 'position', 'opportunity']) * 4));
  const company = choose((column) => (column.companyRatio * 4) + (headerScore(column.header, ['company', 'organization', 'employer', 'client', 'customer']) * 4));
  const location = choose((column) => (column.locationRatio * 5) + (headerScore(column.header, ['location', 'city', 'place', 'work type', 'where']) * 4));
  const id = choose((column) => (column.idRatio * 5) + (headerScore(column.header, ['id', 'requisition', 'requirement', 'req', 'reference']) * 4));

  return {
    header_row: headerRow,
    url_column: url?.score >= 3 ? url.column : 0,
    title_column: title?.score >= 2 ? title.column : 0,
    company_column: company?.score >= 2 ? company.column : 0,
    location_column: location?.score >= 2 ? location.column : 0,
    id_column: id?.score >= 2 ? id.column : 0,
    confidence: Math.min(95, Math.round((url?.score || 0) * 8)),
    reasoning: 'Initial mapping from header and cell-value profiling.',
    profiles,
  };
}

function validateMapping(mapping, matrix) {
  const width = Math.max(0, ...matrix.map((row) => row.length));
  const validColumn = (value, required = false) => {
    const number = Number(value || 0);
    if (!number && !required) return 0;
    return Number.isInteger(number) && number >= 1 && number <= width ? number : 0;
  };
  const headerRow = Math.max(1, Math.min(Number(mapping.header_row) || 1, Math.min(matrix.length, 10)));
  const urlColumn = validColumn(mapping.url_column, true);
  if (!urlColumn) throw new Error('No valid job URL column could be identified.');

  const usableUrls = matrix
    .slice(headerRow)
    .map((row) => row[urlColumn - 1])
    .filter(isUrl);
  if (!usableUrls.length) {
    throw new Error(`Column ${urlColumn} was mapped as URL but contains no valid HTTP/HTTPS job links.`);
  }

  return {
    header_row: headerRow,
    url_column: urlColumn,
    title_column: validColumn(mapping.title_column),
    company_column: validColumn(mapping.company_column),
    location_column: validColumn(mapping.location_column),
    id_column: validColumn(mapping.id_column),
    confidence: Math.max(0, Math.min(100, Number(mapping.confidence) || 0)),
    reasoning: text(mapping.reasoning),
  };
}

function mapWithCodex(matrix, heuristic) {
  const outputFile = path.join(os.tmpdir(), `chenn-columns-${process.pid}-${Date.now()}.json`);
  const sample = matrix.slice(0, 21).map((row) => row.slice(0, 20).map((value) => text(value).slice(0, 220)));
  const prompt = [
    'Map a spreadsheet containing job records to semantic fields.',
    'Use both header meaning and actual sampled cell values. Headers may be missing, misleading, abbreviated, or located after introductory rows.',
    'Column numbers and header_row are 1-based. Use 0 for optional fields that cannot be identified.',
    'url_column is mandatory and must contain actual HTTP/HTTPS job posting links.',
    'Do not map a field merely because its header sounds plausible when its values contradict the field.',
    'Job title values usually look like role names. Company values usually look like organizations. Location values look like cities/regions or Remote/Hybrid. IDs look like requisition identifiers, not row numbers.',
    '',
    `Heuristic proposal: ${JSON.stringify(heuristic)}`,
    `Rows sample: ${JSON.stringify(sample)}`,
  ].join('\n');

  return new Promise((resolve, reject) => {
    const child = spawn('codex', [
      'exec',
      '--ephemeral',
      '--ignore-user-config',
      '--ignore-rules',
      '--sandbox',
      'read-only',
      '--output-schema',
      SCHEMA_FILE,
      '--output-last-message',
      outputFile,
      '-',
    ], {
      cwd: PROJECT_ROOT,
      stdio: ['pipe', 'ignore', 'pipe'],
      env: process.env,
    });

    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      try {
        if (code !== 0) throw new Error(`Codex column mapping failed: ${stderr.slice(-500)}`);
        resolve(JSON.parse(fs.readFileSync(outputFile, 'utf8')));
      } catch (error) {
        reject(error);
      } finally {
        fs.rmSync(outputFile, { force: true });
      }
    });
    child.stdin.end(prompt);
  });
}

async function inferColumnMapping(matrix) {
  const heuristic = heuristicMapping(matrix);
  try {
    const codex = await mapWithCodex(matrix, {
      ...heuristic,
      profiles: heuristic.profiles.map(({ samples, ...profile }) => profile),
    });
    return { ...validateMapping(codex, matrix), method: 'Codex + data profiling' };
  } catch (error) {
    const fallback = validateMapping(heuristic, matrix);
    return {
      ...fallback,
      method: 'Data profiling fallback',
      reasoning: `${fallback.reasoning} Codex review was unavailable, so the validated data-profile mapping was used.`,
    };
  }
}

module.exports = {
  heuristicMapping,
  inferColumnMapping,
  isUrl,
  profileColumns,
  validateMapping,
};
