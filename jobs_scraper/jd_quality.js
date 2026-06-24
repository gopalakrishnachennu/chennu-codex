const crypto = require('crypto');

const BLOCKED_PATTERNS = [
  /\b(access denied|forbidden|unauthorized|not authorized)\b/i,
  /\b(sign in|log in|login) (?:to|is required|required|first)\b/i,
  /\b(captcha|verify you are human|robot check|unusual traffic)\b/i,
  /\b(enable javascript|javascript is disabled)\b/i,
  /\b(page not found|404|job not found|job was not found)\b/i,
  /\b(no longer available|posting has expired|no longer accepting applications|position has been filled)\b/i,
];

const JD_SECTION_PATTERNS = [
  /\b(responsibilities|what you(?:'|’)ll do|role responsibilities|key responsibilities)\b/i,
  /\b(requirements|qualifications|minimum qualifications|basic qualifications|preferred qualifications)\b/i,
  /\b(skills|must[- ]?have|nice[- ]?to[- ]?have|technical skills)\b/i,
  /\b(about the role|job description|position summary|overview)\b/i,
  /\b(experience|years of experience|hands[- ]?on)\b/i,
];

function normalizeText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function contentHash(value) {
  const normalized = normalizeText(value).toLowerCase();
  if (!normalized) return '';
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

function assessJobDescriptionQuality(jdText, options = {}) {
  const text = normalizeText(jdText);
  const source = options.source || 'scrape';
  const minLength = source === 'paste' ? 300 : 600;
  const reasons = [];

  if (text.length < minLength) {
    reasons.push(`JD text is too short (${text.length} chars; expected at least ${minLength}).`);
  }

  for (const pattern of BLOCKED_PATTERNS) {
    const match = text.match(pattern);
    if (match) reasons.push(`Page looks blocked/unavailable: "${match[0]}".`);
  }

  const sectionSignals = JD_SECTION_PATTERNS.filter((pattern) => pattern.test(text)).length;
  if (text.length >= minLength && sectionSignals === 0) {
    reasons.push('JD does not contain recognizable responsibilities, qualifications, skills, or role sections.');
  }

  const repeatedWhitespaceNoise = (String(jdText || '').match(/\n\s*\n\s*\n/g) || []).length;
  if (text.length < 1200 && repeatedWhitespaceNoise > 8) {
    reasons.push('Scrape output looks like sparse page/navigation text instead of a full JD.');
  }

  return {
    ok: reasons.length === 0,
    reasons,
    length: text.length,
    sectionSignals,
    hash: contentHash(text),
  };
}

module.exports = {
  assessJobDescriptionQuality,
  contentHash,
  normalizeText,
};
