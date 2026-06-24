const assert = require('node:assert/strict');
const test = require('node:test');

const { bestCandidate, contentScore, trimJobContent } = require('../workday');

test('prefers a complete job page over a long introductory description', () => {
  const introduction = `
    About Citco
    Citco is a global leader in fund services.
    This role builds enterprise Jenkins pipeline infrastructure.
  `.repeat(12);

  const complete = `
    Senior Lead DevOps Engineer – Jenkins
    Job Description
    ${introduction}
    Responsibilities
    Build a scalable Jenkins platform.
    Define CI/CD strategy and deployment automation.
    Lead incident response and root cause analysis.
    Qualifications
    Jenkins, Octopus Deploy, Kubernetes, Docker, Terraform, Python, AWS, and Azure.
    Experience automating infrastructure deployment.
    Benefits
    Medical, dental, and retirement benefits.
    Job Info
    Job Identification 12308
  `;

  assert.ok(contentScore(complete) > contentScore(introduction));
  assert.equal(bestCandidate([
    { name: 'description', text: introduction },
    { name: 'main', text: complete },
  ]).name, 'main');
});

test('trims navigation and hidden UI after the complete job content', () => {
  const text = `
    Careers
    Senior Lead DevOps Engineer – Jenkins
    Job Description
    About Citco
    Responsibilities
    Build Jenkins infrastructure.
    Qualifications
    Terraform and AWS.
    Job Info
    Job Identification 12308
    Similar Jobs
    Senior AI Engineer
    Work Summary
    End Session
  `;

  const trimmed = trimJobContent(text, 'Senior Lead DevOps Engineer – Jenkins');
  assert.match(trimmed, /^Senior Lead DevOps Engineer/);
  assert.match(trimmed, /Job Identification 12308/);
  assert.doesNotMatch(trimmed, /Similar Jobs|Work Summary|End Session/);
});
