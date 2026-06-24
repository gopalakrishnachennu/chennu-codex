const { normalizeText } = require('./jd_quality');

const GENERIC_TITLE_PATTERNS = [
  /\blogo\b/i,
  /^(apply|careers?|jobs?|job details?|job description|overview|about us|about the team)$/i,
  /^(unknown|n\/a|na|null|undefined)$/i,
  /^(new|required|select|select\.\.\.|indicates a required field)$/i,
];

const GENERIC_COMPANY_PATTERNS = [
  /^(unknown company|unknown|company|organization|employer|n\/a|na|null|undefined)$/i,
  /^(the role|this role|the team|our team|business line|us|who we are)$/i,
  /^(required|select|select\.\.\.|indicates a required field)$/i,
  /\.(com|net|org|io|co)$/i,
];

const BAD_ID_VALUES = /^(required|field|required field|select|select\.\.\.|apply|new|unknown|n\/a|na|null|undefined)$/i;
const TITLE_KEYWORDS = /\b(engineer|developer|architect|administrator|analyst|specialist|consultant|lead|manager|director|sre|devops|platform|cloud|database|network|security|reliability|infrastructure)\b/i;
const SENTENCE_NOISE = /\b(builds?|thinks?|treats?|comfortable|raises?|covered|available|dependents|customers?|consumers?|medical|dental|vision|benefits?|compensation|salary|pto|401)\b/i;

function cleanValue(value) {
  return normalizeText(value)
    .replace(/\s*[•|]\s*$/, '')
    .replace(/\s+-\s+careers?$/i, '')
    .trim();
}

function titleCaseCompany(value) {
  const clean = cleanValue(value).replace(/[-_]+/g, ' ');
  if (!clean) return '';
  if (/^[A-Z0-9&.\s-]{2,}$/.test(clean)) return clean;
  return clean.split(/\s+/)
    .map((part) => part ? `${part[0].toUpperCase()}${part.slice(1)}` : '')
    .join(' ');
}

function isBadTitle(value) {
  const clean = cleanValue(value);
  return !clean
    || clean.length < 3
    || clean.length > 90
    || (clean.length > 55 && /[.!?]/.test(clean))
    || SENTENCE_NOISE.test(clean)
    || !TITLE_KEYWORDS.test(clean)
    || GENERIC_TITLE_PATTERNS.some((pattern) => pattern.test(clean));
}

function isBadCompany(value) {
  const clean = cleanValue(value);
  return !clean
    || clean.length < 2
    || clean.length > 60
    || /[.!?]/.test(clean)
    || SENTENCE_NOISE.test(clean)
    || GENERIC_COMPANY_PATTERNS.some((pattern) => pattern.test(clean));
}

function isBadRequirementId(value) {
  const clean = cleanValue(value);
  return !clean
    || clean.length < 3
    || clean.length > 80
    || BAD_ID_VALUES.test(clean)
    || /\s/.test(clean);
}

function addCandidate(candidates, field, value, source, confidence) {
  const clean = cleanValue(value);
  if (!clean) return;
  candidates[field].push({ value: clean, source, confidence });
}

function firstMatch(text, patterns) {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) return cleanValue(match[1]);
  }
  return '';
}

function labelMatch(lines, labels) {
  for (const line of lines) {
    for (const label of labels) {
      const pattern = new RegExp(`^${label}[ \\t]*[:#-][ \\t]*(.+)$`, 'i');
      const match = line.match(pattern);
      if (match?.[1]) return cleanValue(match[1]);
    }
  }
  return '';
}

function extractRequirementIdFromSources({ id, url, jd }) {
  const sources = [
    { source: 'provided_id', text: id },
    { source: 'url', text: url },
    { source: 'jd', text: jd },
  ].filter((item) => item.text).map((item) => ({ ...item, text: String(item.text) }));

  const patterns = [
    /\b(REQ[-_ ]?[A-Z0-9]{3,})\b/i,
    /\b(?:job identification|job id|job requisition id|requisition id|requirement id|req id|posting id)[ \t]*[:#-][ \t]*([A-Z0-9_-]{3,})\b/i,
    /[?&](?:jobId|job_id|req|reqId|requisitionId|job|jobNumber)=([A-Z0-9_-]{3,})\b/i,
    /\/(?:job|jobs|requisition|requisitions|posting|postings)\/([A-Z0-9_-]{3,})\b/i,
    /[?&]token=([A-Z0-9_-]{5,})\b/i,
  ];

  for (const source of sources) {
    const value = firstMatch(source.text, patterns);
    if (value && !isBadRequirementId(value)) return { value, source: source.source };
  }
  return { value: '', source: '' };
}

function extractCompanyFromUrl(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    const blocked = ['oraclecloud', 'workdayjobs', 'myworkdayjobs', 'greenhouse', 'lever', 'ashbyhq', 'smartrecruiters'];
    const greenhouseCompany = url.match(/[?&]for=([^&#]+)/i)?.[1];
    if (greenhouseCompany) return titleCaseCompany(decodeURIComponent(greenhouseCompany));
    const parts = host.split('.').filter(Boolean);
    const candidate = parts.find((part) => !['www', 'careers', 'jobs', 'job', 'fa', 'hcmui'].includes(part)
      && !blocked.some((blockedPart) => part.includes(blockedPart)));
    return candidate ? titleCaseCompany(candidate) : '';
  } catch {
    return '';
  }
}

function extractFromJd(jd) {
  const text = String(jd || '');
  const lines = text.split(/\r?\n/)
    .map(cleanValue)
    .filter(Boolean)
    .slice(0, 80);
  const joined = lines.join('\n');
  const nextAfterLabel = (labels) => {
    const index = lines.findIndex((line) => labels.some((label) => new RegExp(`^${label}$`, 'i').test(line)));
    return index >= 0 ? lines[index + 1] || '' : '';
  };

  const explicitTitle = labelMatch(lines, ['job title', 'position title', 'position', 'role'])
    || firstMatch(joined, [
      /\bloaded\s+job\s+title[ \t]*[:#-]?[ \t]*([^\n|•]{3,90})/i,
    ]);
  const title = (!isBadTitle(explicitTitle) ? explicitTitle : '')
    || lines.slice(0, 30).find((line) => !isBadTitle(line)
    && /\b(engineer|developer|architect|administrator|analyst|specialist|consultant|lead|manager|sre|devops|platform|cloud|database|network|security)\b/i.test(line)
    && !/\b(responsibilities|requirements|qualifications|about|company|location)\b/i.test(line)) || '';

  const rawCompany = labelMatch(lines, ['company name', 'company', 'employer', 'organization'])
    || firstMatch(joined, [
    /\babout\s+([A-Z][A-Za-z0-9&.,' -]{2,50})\b/i,
    /\bat\s+([A-Z][A-Za-z0-9&.,' -]{2,50}),?\s+(?:we|you|our)\b/i,
  ]) || nextAfterLabel(['company', 'company name', 'employer', 'organization']);
  const company = isBadCompany(rawCompany) ? '' : rawCompany;

  const location = labelMatch(lines, ['location', 'job location', 'locations']) || firstMatch(joined, [
    /\b((?:remote|hybrid|on-site|onsite)(?:\s*[-—,]\s*[A-Za-z ,]+)?)/i,
    /\b([A-Z][A-Za-z .'-]+,\s*[A-Z]{2}(?:\s*[-—]\s*(?:remote|hybrid|on-site|onsite))?)\b/,
  ]) || nextAfterLabel(['location', 'job location', 'locations']);

  return { title, company, location };
}

function selectCandidate(field, candidates) {
  const filtered = candidates
    .map((candidate) => ({ ...candidate, value: cleanValue(candidate.value) }))
    .filter((candidate) => {
      if (field === 'title') return !isBadTitle(candidate.value);
      if (field === 'company') return !isBadCompany(candidate.value);
      if (field === 'id') return !isBadRequirementId(candidate.value);
      return Boolean(candidate.value);
    })
    .sort((left, right) => right.confidence - left.confidence);

  return filtered[0] || { value: '', source: '', confidence: 0 };
}

function conflictingValues(candidates, selected) {
  const selectedNorm = selected.value.toLowerCase();
  return candidates
    .filter((candidate) => candidate.value && candidate.value.toLowerCase() !== selectedNorm)
    .map((candidate) => `${candidate.source}: ${candidate.value}`)
    .slice(0, 4);
}

function resolveJobMetadata(job, options = {}) {
  const scraped = options.scrapedMetadata || {};
  const jd = options.jd || job.jd || '';
  const candidates = { id: [], title: [], company: [], location: [] };

  addCandidate(candidates, 'title', job.title, 'provided/file/ui', 70);
  addCandidate(candidates, 'company', job.org, 'provided/file/ui', 70);
  addCandidate(candidates, 'location', job.location, 'provided/file/ui', 70);

  addCandidate(candidates, 'title', scraped.title, 'scraped_page_metadata', 65);
  addCandidate(candidates, 'company', scraped.company, 'scraped_page_metadata', 65);
  addCandidate(candidates, 'location', scraped.location, 'scraped_page_metadata', 65);

  const jdFields = extractFromJd(jd);
  addCandidate(candidates, 'title', jdFields.title, 'jd_text', 90);
  addCandidate(candidates, 'company', jdFields.company, 'jd_text', 88);
  addCandidate(candidates, 'location', jdFields.location, 'jd_text', 80);

  const requirement = extractRequirementIdFromSources({ id: job.id, url: job.url, jd });
  addCandidate(candidates, 'id', requirement.value, requirement.source || 'derived', requirement.source === 'provided_id' ? 95 : 90);
  addCandidate(candidates, 'company', extractCompanyFromUrl(job.url), 'url_domain', 45);

  const selected = {
    id: selectCandidate('id', candidates.id),
    title: selectCandidate('title', candidates.title),
    company: selectCandidate('company', candidates.company),
    location: selectCandidate('location', candidates.location),
  };

  const warnings = [];
  for (const field of ['id', 'title', 'company', 'location']) {
    const conflicts = conflictingValues(candidates[field], selected[field]);
    if (conflicts.length) {
      warnings.push(`${field} cross-check chose "${selected[field].value || 'blank'}" from ${selected[field].source || 'none'}; ignored ${conflicts.join('; ')}`);
    }
  }

  job.id = selected.id.value || job.id || '';
  job.title = selected.title.value || job.title || '';
  job.org = selected.company.value || job.org || '';
  job.location = selected.location.value || job.location || '';
  job.metadataAudit = { selected, candidates, warnings };
  return job.metadataAudit;
}

module.exports = {
  extractFromJd,
  extractRequirementIdFromSources,
  resolveJobMetadata,
};
