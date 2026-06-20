// excel_handler.js
// Reads Sheet1 + Data sheet from the input Excel
// Builds job list and writes APPLY sheet to output file

const ExcelJS = require('exceljs');
const path = require('path');

const INPUT_FILE = path.resolve(__dirname, '../dataset_workday-jobs-api_2026-06-19_14-50-51-683.xlsx');
const OUTPUT_FILE = path.resolve(__dirname, '../results_APPLY.xlsx');

/**
 * Load all jobs from the Excel file.
 * Merges Sheet1 (url, title, org, location) with Data sheet (id).
 * Returns array of { id, title, org, location, url }
 */
async function loadJobs() {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(INPUT_FILE);

  const sheet1 = wb.getWorksheet('Sheet1');
  const dataSheet = wb.getWorksheet('Data');

  if (!sheet1) throw new Error('Sheet1 not found in Excel file');

  // Build URL → id map from Data sheet
  const urlToId = {};
  if (dataSheet) {
    const headers = {};
    dataSheet.getRow(1).eachCell((cell, colNum) => {
      headers[cell.value] = colNum;
    });
    const idCol = headers['id'];
    const urlCol = headers['url'];

    dataSheet.eachRow((row, rowNum) => {
      if (rowNum === 1) return;
      const id  = row.getCell(idCol).value;
      const rawU = row.getCell(urlCol).value;
      const url  = (rawU && typeof rawU === 'object' && rawU.hyperlink)
                     ? rawU.hyperlink : String(rawU || '');
      if (url && id) urlToId[url] = String(id);
    });
  }

  // Read Sheet1
  const jobs = [];
  sheet1.eachRow((row, rowNum) => {
    if (rowNum === 1) return; // skip header
    const titleRaw = row.getCell(1).value;
    const orgRaw   = row.getCell(2).value;
    const title    = (titleRaw && typeof titleRaw === 'object') ? String(titleRaw.text || titleRaw) : String(titleRaw || '');
    const org      = (orgRaw   && typeof orgRaw   === 'object') ? String(orgRaw.text   || orgRaw)   : String(orgRaw   || '');
    const locFull  = row.getCell(3).value || '';
    const locAlt   = row.getCell(4).value || '';
    // ExcelJS may return hyperlink objects { text, hyperlink } — extract string
    const rawUrl   = row.getCell(5).value;
    const url      = (rawUrl && typeof rawUrl === 'object' && rawUrl.hyperlink)
                       ? rawUrl.hyperlink
                       : String(rawUrl || '');

    const location = String(locAlt || locFull || '');
    const id = urlToId[url] || extractIdFromUrl(url);

    if (url) {
      jobs.push({ id, title: String(title), org: String(org), location: String(location), url: String(url) });
    }
  });

  console.log(`✅ Loaded ${jobs.length} jobs from Excel`);
  return jobs;
}

/**
 * Extract job ID from URL as fallback (e.g. R0115882 from the URL path)
 */
function extractIdFromUrl(url) {
  const match = url.match(/_([A-Z0-9-]+)(?:\?|$)/);
  return match ? match[1] : 'N/A';
}

/**
 * Write the APPLY sheet to output Excel.
 * applyRows: [{ id, title, org, location, url, jd, jsonOutput }]
 */
async function writeApplySheet(applyRows) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('APPLY');

  // Define columns
  ws.columns = [
    { header: 'Job Title',    key: 'title',      width: 40 },
    { header: 'Job ID',       key: 'id',         width: 15 },
    { header: 'URL',          key: 'url',        width: 80 },
    { header: 'Location',     key: 'location',   width: 30 },
    { header: 'JD',           key: 'jd',         width: 80 },
    { header: 'Company Name', key: 'org',        width: 25 },
    { header: 'JSON Output',  key: 'jsonOutput', width: 100 },
  ];

  // Style header row
  const headerRow = ws.getRow(1);
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F6FEB' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
  });
  headerRow.height = 22;

  // Add data rows
  for (const row of applyRows) {
    const dataRow = ws.addRow({
      title:      row.title,
      id:         row.id,
      url:        row.url,
      location:   row.location,
      jd:         row.jd,
      org:        row.org,
      jsonOutput: typeof row.jsonOutput === 'object'
                    ? JSON.stringify(row.jsonOutput, null, 2)
                    : String(row.jsonOutput),
    });
    dataRow.alignment = { wrapText: true, vertical: 'top' };
  }

  await wb.xlsx.writeFile(OUTPUT_FILE);
  console.log(`\n✅ Output Excel saved: ${OUTPUT_FILE}`);
  console.log(`   → ${applyRows.length} jobs in APPLY sheet`);
}

module.exports = { loadJobs, writeApplySheet, OUTPUT_FILE };
