const ExcelJS = require('exceljs');
const fs = require('fs');

const { inferColumnMapping } = require('./batch_mapper');

function valueToString(value) {
  if (value == null) return '';
  if (typeof value === 'object') {
    if (value.hyperlink) return String(value.hyperlink);
    if (value.text) return String(value.text);
    if (Array.isArray(value.richText)) return value.richText.map((item) => item.text).join('');
    if (value.result != null) return String(value.result);
  }
  return String(value);
}

function worksheetToMatrix(sheet) {
  if (!sheet) return [];
  const matrix = [];
  sheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
    const values = [];
    row.eachCell({ includeEmpty: true }, (cell, columnNumber) => {
      values[columnNumber - 1] = valueToString(cell.value).trim();
    });
    matrix[rowNumber - 1] = values;
  });
  return matrix;
}

function matrixToJobs(matrix, mapping) {
  const jobs = [];
  for (const row of matrix.slice(mapping.header_row)) {
    const url = valueToString(row[mapping.url_column - 1]).trim();
    if (!/^https?:\/\//i.test(url)) continue;
    const read = (column) => column ? valueToString(row[column - 1]).trim() : '';
    jobs.push({
      title: read(mapping.title_column),
      org: read(mapping.company_column),
      location: read(mapping.location_column),
      id: read(mapping.id_column),
      url,
    });
  }
  return jobs;
}

async function loadJobsFromUpload(filePath, originalName) {
  const workbook = new ExcelJS.Workbook();
  const extension = originalName.toLowerCase().split('.').pop();
  let sheets;

  if (extension === 'csv') {
    const sheet = await workbook.csv.readFile(filePath);
    sheets = [sheet];
  } else {
    await workbook.xlsx.readFile(filePath);
    sheets = workbook.worksheets;
  }

  const candidates = sheets
    .map((sheet) => ({ sheet, matrix: worksheetToMatrix(sheet) }))
    .filter(({ matrix }) => matrix.some((row) => row.some((value) => /^https?:\/\//i.test(value))));

  if (!candidates.length) throw new Error('No HTTP/HTTPS job links were found anywhere in the workbook.');

  let best = null;
  for (const candidate of candidates) {
    const mapping = await inferColumnMapping(candidate.matrix);
    const jobs = matrixToJobs(candidate.matrix, mapping);
    if (!best || jobs.length > best.jobs.length) {
      best = { sheetName: candidate.sheet.name, mapping, jobs };
    }
  }

  if (!best?.jobs.length) throw new Error('A URL column was detected, but no valid job rows could be read.');
  return best;
}

function csvEscape(value) {
  const text = value == null ? '' : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function writeResultsCsv(filePath, rows) {
  const columns = [
    ['Job Title', 'title'],
    ['Job ID', 'id'],
    ['Company', 'org'],
    ['Location', 'location'],
    ['Metadata Audit', 'metadataAudit'],
    ['URL', 'url'],
    ['Decision', 'decision'],
    ['Strongest Label', 'label'],
    ['MAAS Score', 'score'],
    ['Status', 'status'],
    ['Red Flags', 'redFlags'],
    ['Rationale', 'rationale'],
    ['Job Description', 'jd'],
    ['JSON Output', 'json'],
  ];
  const lines = [columns.map(([header]) => csvEscape(header)).join(',')];
  for (const row of rows) {
    lines.push(columns.map(([, key]) => {
      const value = key === 'metadataAudit' && row[key] ? JSON.stringify(row[key]) : row[key];
      return csvEscape(value);
    }).join(','));
  }
  fs.writeFileSync(filePath, `${lines.join('\n')}\n`);
}

module.exports = {
  loadJobsFromUpload,
  matrixToJobs,
  valueToString,
  worksheetToMatrix,
  writeResultsCsv,
};
