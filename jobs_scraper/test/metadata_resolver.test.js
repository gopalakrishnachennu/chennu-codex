const assert = require('node:assert/strict');
const test = require('node:test');

const { extractFromJd, extractRequirementIdFromSources, resolveJobMetadata } = require('../metadata_resolver');

test('extracts requirement ID from URL or JD', () => {
  assert.deepEqual(
    extractRequirementIdFromSources({
      url: 'https://careers.example.com/jobs/REQ-7788?utm_source=x',
      jd: '',
    }),
    { value: 'REQ-7788', source: 'url' },
  );
  assert.deepEqual(
    extractRequirementIdFromSources({
      url: 'https://careers.example.com/opening',
      jd: 'Job Identification: 12308',
    }),
    { value: '12308', source: 'jd' },
  );
});

test('extracts company, title, and location from JD text', () => {
  const parsed = extractFromJd(`
    Job Title: Platform Engineer
    Company Name: Unqork
    Requirement ID: REQ-4455
    Location: New York, NY — Hybrid

    Responsibilities include Kubernetes platform automation.
    Qualifications include Terraform and AWS.
  `);
  assert.equal(parsed.title, 'Platform Engineer');
  assert.equal(parsed.company, 'Unqork');
  assert.equal(parsed.location, 'New York, NY — Hybrid');
});

test('cross-check prefers JD title over weak logo title and URL company fallback', () => {
  const job = {
    title: 'Unqork Logo',
    org: 'Unknown company',
    url: 'https://www.unqork.com/careers/job/REQ-9001',
    jd: `
      Platform Engineering Lead
      About the role
      Responsibilities include building a Kubernetes control plane.
      Qualifications include Terraform, Go, AWS, and production support.
    `,
  };
  const audit = resolveJobMetadata(job, { jd: job.jd });
  assert.equal(job.id, 'REQ-9001');
  assert.equal(job.title, 'Platform Engineering Lead');
  assert.equal(job.org, 'Unqork');
  assert.ok(audit.warnings.some((warning) => warning.includes('title cross-check')));
});

test('rejects application form noise and resolves Greenhouse Unqork metadata', () => {
  const job = {
    title: 'Builds for scale, not for headcount. Treats toil as a bug. Thinks of internal engineering teams as customers with real needs',
    id: 'required',
    org: 'covered medical, dental, and vision options available to you and your dependents',
    url: 'https://job-boards.greenhouse.io/embed/job_app?for=unqork&token=8577078002&utm_source=jobright',
    jd: `
      Unqork Logo
      New
      Senior DevOps Engineer
      United States (Remote)
      Unqork empowers enterprises to accelerate growth by rapidly building, testing, and running AI-powered applications.

      What Makes Someone Successful in This Role:
      Builds for scale, not for headcount. Treats toil as a bug. Thinks of internal engineering teams as customers with real needs.

      The Impact U will make:
      Build the next-generation control plane that provisions and manages Unqork's Kubernetes fleet.
      What U bring:
      5+ years operating production Kubernetes clusters.
      Apply for this job
      *
      indicates a required field
    `,
  };
  resolveJobMetadata(job, { jd: job.jd });
  assert.equal(job.id, '8577078002');
  assert.equal(job.title, 'Senior DevOps Engineer');
  assert.equal(job.org, 'Unqork');
  assert.equal(job.location, 'Remote');
});
