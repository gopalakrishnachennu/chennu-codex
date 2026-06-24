const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const PROMPT_FILE = path.join(__dirname, 'maas_rules.md');
const SCHEMA_FILE = path.join(__dirname, 'classification_schema.json');

function classifyWithCodex(job, jdText, onStatus = () => {}) {
  const outputFile = path.join(
    os.tmpdir(),
    `maas-classification-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`,
  );

  const classifierRules = fs.readFileSync(PROMPT_FILE, 'utf8');
  const prompt = [
    'You are a deterministic job-description classifier.',
    'Do not browse the web, run commands, inspect repository files, or modify files.',
    'Use only the classification rules and job description provided below.',
    'Return the classification only. The required JSON schema is enforced externally.',
    '',
    'JOB METADATA',
    `Title: ${job.title || ''}`,
    `Company: ${job.org || ''}`,
    `Location: ${job.location || ''}`,
    `URL: ${job.url || ''}`,
    '',
    'CLASSIFICATION RULES',
    classifierRules,
    '',
    'JOB DESCRIPTION',
    jdText,
  ].join('\n');

  return new Promise((resolve, reject) => {
    onStatus('Codex agent is classifying the job');

    const child = spawn(
      'codex',
      [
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
      ],
      {
        cwd: PROJECT_ROOT,
        stdio: ['pipe', 'ignore', 'pipe'],
        env: process.env,
      },
    );

    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (error) => {
      fs.rmSync(outputFile, { force: true });
      reject(new Error(`Could not start Codex CLI: ${error.message}`));
    });

    child.on('close', (code) => {
      try {
        if (code !== 0) {
          throw new Error(`Codex exited with code ${code}: ${stderr.slice(-800)}`);
        }
        const result = JSON.parse(fs.readFileSync(outputFile, 'utf8'));
        resolve(result);
      } catch (error) {
        reject(error);
      } finally {
        fs.rmSync(outputFile, { force: true });
      }
    });

    child.stdin.end(prompt);
  });
}

module.exports = { classifyWithCodex };
