const assert = require('node:assert/strict');
const test = require('node:test');

const { heuristicMapping, validateMapping } = require('../batch_mapper');
const { matrixToJobs } = require('../file_handler');

test('maps unusual headers using cell values as well as labels', () => {
  const matrix = [
    ['Export created by scraper', '', '', '', ''],
    ['Opportunity', 'Customer', 'Where', 'Apply Here', 'Reference'],
    ['Platform Engineer', 'Example Systems LLC', 'Chicago, IL — Hybrid', 'https://example.com/jobs/123', 'REQ-123'],
    ['SRE Lead', 'Other Bank', 'Remote', 'https://example.com/jobs/456', 'REQ-456'],
  ];
  const mapping = validateMapping(heuristicMapping(matrix), matrix);
  assert.equal(mapping.header_row, 2);
  assert.equal(mapping.url_column, 4);
  assert.equal(mapping.title_column, 1);
  assert.equal(mapping.location_column, 3);
  assert.equal(mapping.id_column, 5);
  assert.equal(matrixToJobs(matrix, mapping).length, 2);
});

test('detects a URL column even when its header is meaningless', () => {
  const matrix = [
    ['A', 'B', 'C'],
    ['Acme', 'Cloud Engineer', 'https://jobs.example.com/one'],
    ['Globex', 'DevOps Engineer', 'https://jobs.example.com/two'],
  ];
  const mapping = validateMapping(heuristicMapping(matrix), matrix);
  assert.equal(mapping.url_column, 3);
});

test('rejects a mapped URL column with no valid links', () => {
  assert.throws(() => validateMapping({
    header_row: 1,
    url_column: 2,
  }, [
    ['Role', 'Thing'],
    ['Engineer', 'not a URL'],
  ]), /no valid HTTP\/HTTPS/);
});
