const { contentHash, normalizeText } = require('./jd_quality');
const { extractRequirementId } = require('./maas');

function normalizeUrl(value) {
  try {
    const parsed = new URL(String(value || '').trim());
    parsed.hash = '';
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^(utm_|fbclid$|gclid$|jr_id$)/i.test(key)) parsed.searchParams.delete(key);
    }
    return parsed.href.replace(/\/$/, '').toLowerCase();
  } catch {
    return normalizeText(value).toLowerCase();
  }
}

function normalizedKey(value) {
  return normalizeText(value).toLowerCase();
}

function jobSignature(record) {
  const url = normalizeUrl(record.url);
  const requirementId = normalizedKey(extractRequirementId(record));
  const company = normalizedKey(record.org);
  const title = normalizedKey(record.title);
  const location = normalizedKey(record.location);
  const titleCompanyLocation = [company, title, location].filter(Boolean).join('|');
  const jdHash = contentHash(record.jd);

  return {
    url,
    requirementId,
    company,
    title,
    location,
    titleCompanyLocation,
    jdHash,
  };
}

function sameDuplicateSignal(left, right) {
  if (left.url && right.url && left.url === right.url) return 'same original posting URL';
  if (left.requirementId && right.requirementId && left.requirementId === right.requirementId) {
    return 'same requirement ID';
  }
  if (left.jdHash && right.jdHash && left.jdHash === right.jdHash) return 'same JD content';
  if (
    left.titleCompanyLocation
    && right.titleCompanyLocation
    && left.titleCompanyLocation === right.titleCompanyLocation
  ) {
    return 'same company, title, and location';
  }
  return '';
}

function findLocalDuplicate(record, history, options = {}) {
  const current = jobSignature(record);
  const currentId = record.historyId || '';
  const candidates = history.filter((item) => {
    if (item.historyId && item.historyId === currentId) return false;
    if (options.onlySubmitted && !item.maasSubmission?.submitted) return false;
    if (options.onlyBlockingMaas) {
      const status = item.maasSubmission?.status || '';
      const blocks = item.maasSubmission?.submitted || ['duplicate', 'submitted'].includes(status);
      if (!blocks) return false;
    }
    return true;
  });

  for (const item of candidates) {
    const reason = sameDuplicateSignal(current, jobSignature(item));
    if (!reason) continue;
    return {
      duplicate: true,
      reason,
      historyId: item.historyId,
      title: item.title,
      org: item.org,
      maasStatus: item.maasSubmission?.status || '',
      submitted: Boolean(item.maasSubmission?.submitted),
    };
  }

  return { duplicate: false };
}

function submittedOrKnownDuplicate(record, history) {
  const duplicate = findLocalDuplicate(record, history, { onlyBlockingMaas: true });
  if (!duplicate.duplicate) return duplicate;
  return duplicate;
}

module.exports = {
  findLocalDuplicate,
  jobSignature,
  normalizeUrl,
  submittedOrKnownDuplicate,
};
