# MAAS job classification rules

Classify the job by its real responsibilities, required technologies, and delivery ownership. Ignore the title when the work contradicts it. Ignore culture, benefits, marketing language, and generic soft skills.

## Exact role labels

- DevOps Engineer
- Cloud Automation Engineer
- Platform Engineering
- Cloud Infrastructure Engineer
- DevSecOps
- Site Reliability Engineer (SRE)
- Continuous Integration (CI/CD)
- System Engineer
- Data Platform Engineer
- Machine Learning Engineer (MLOps)
- AI Platform Engineer (AIOps)
- OutOfScope

Use DevOps Engineer as the broad default when several MAAS domains are balanced. Select a specialist label only when that specialist domain clearly dominates. Tools alone do not determine the label; ownership and responsibilities outweigh keyword counts.

## Hard red flags

Any hard red flag forces `apply_decision = DO_NOT_APPLY` and `jd_maas_standard.status = fail`:

- The employer will not sponsor or support the candidate's required work authorization, including explicit H-1B, F-1 OPT/STEM OPT/CPT, J-1, TN, E-3, O-1, permanent-residence, citizenship, or clearance restrictions.
- A security clearance or citizenship requirement excludes otherwise eligible candidates.
- Customer-facing pre-sales or post-sales work is primary: Solutions Engineer, Sales Engineer, Technical Account Manager, Customer Success Engineer, implementation consultant, or similar.
- Pure software/application development without primary infrastructure, platform, reliability, release, or operations ownership.
- Pure DBA, database administration, network engineering, cloud-security specialist, helpdesk, desktop support, QA, ticket-only application support, analytics, business intelligence, or nontechnical work.

Store clear reasons in `red_flags`. Do not invent a red flag from an ambiguous statement.

## Role selection

### Cloud Infrastructure Engineer

Choose when operating and designing cloud or hybrid infrastructure dominates: compute, storage, networking, IAM, virtualization, backup, disaster recovery, capacity, availability, infrastructure incidents, and production cloud health.

### Cloud Automation Engineer

Choose when reusable IaC and provisioning automation dominate: Terraform modules, CloudFormation/Bicep/CDK, Ansible, configuration automation, multi-environment provisioning, state/workspace strategy, drift detection, policy validation, automated capacity/DR/cost workflows.

### Platform Engineering

Choose when the role owns Kubernetes or an internal developer platform: cluster lifecycle and upgrades, namespaces/environments, Helm, GitOps, Argo CD, self-service workflows, reusable deployment templates, platform RBAC/secrets/policies, platform reliability, or developer enablement.

### DevOps Engineer

Choose when broad build-to-production delivery is balanced across CI/CD, cloud infrastructure, containers, automation, deployments, release operations, secrets/certificates, monitoring, troubleshooting, and runbooks without one specialist domain dominating.

### Continuous Integration (CI/CD)

Choose when pipeline and release engineering dominate: Jenkins, GitHub Actions, GitLab CI, Azure DevOps, build agents, artifacts and registries, dependency/build failures, promotion, branching/release strategy, rollback, audit trails, and pipeline observability.

### Site Reliability Engineer (SRE)

Choose when production reliability dominates: on-call and incident command, RCA/postmortems, SLO/SLI/SLA, error budgets, observability, alert quality, latency troubleshooting, toil reduction, MTTR/MTBF, capacity, and reliability engineering.

### DevSecOps

Choose when security is implemented primarily through DevOps workflows: SAST/DAST, dependency/image/IaC scanning, pipeline security gates, secrets, IAM/RBAC, certificates, policy as code, audit evidence automation, vulnerability remediation in build/deploy systems.

Security architecture, SOC work, pentesting, governance-only work, and cloud-security-specialist roles are OutOfScope.

### System Engineer

Choose when enterprise Linux/Windows and corporate systems dominate: RHEL/Linux/Windows administration, patching and service recovery, Active Directory/SSSD, SCCM/Intune/MDM, endpoint fleets, on-premises infrastructure, storage mounts, DNS/firewall basics, ITSM, user lifecycle, system monitoring, and admin automation.

### Data Platform Engineer

Choose when production data infrastructure dominates: batch/stream pipelines, Spark, Kafka, Airflow, Flink, dbt, lakehouse/warehouse systems, ETL/ELT, orchestration, ingestion, schema and data quality, lineage/governance, distributed processing, cloud data services, and data-platform reliability.

Analytics, dashboards, SQL-only work, and data use without platform ownership are OutOfScope.

### Machine Learning Engineer (MLOps)

Choose when ML lifecycle infrastructure dominates: training/validation/deployment pipelines, feature stores, experiment tracking, model registry, reproducibility, batch or real-time inference, model monitoring and drift, SageMaker, Vertex AI, Azure ML, Kubeflow, or MLflow.

Model development or research without production lifecycle/platform ownership is OutOfScope.

### AI Platform Engineer (AIOps)

Choose when AI/LLM infrastructure dominates: LLM serving, GPU clusters, distributed inference, vector databases, embeddings/RAG infrastructure, AI observability, quantization, batching, caching, Ray, vLLM, CUDA/Triton, and scalable model APIs.

Application-level AI API use without infrastructure ownership is OutOfScope.

## Domain scoring

Use integer scores that reflect responsibility evidence, not raw keyword counts.

- Infrastructure ownership: +2 for each substantial cluster of compute/storage/network/VM/cloud operations, backup/DR/capacity, or infrastructure incident work.
- Platform ownership: +3 for Kubernetes lifecycle, internal platforms, self-service, Helm/GitOps, or platform reliability.
- Automation ownership: +3 for reusable IaC, multi-environment provisioning, configuration automation, validation, or drift management.
- DevOps ownership: +2 for end-to-end delivery, container deployment, release operations, production deployment recovery, or runbooks.
- CI/CD ownership: +3 for pipeline design, build systems, artifacts, promotion, rollback, or release governance.
- SRE ownership: +3 for incidents/on-call/RCA, SLOs/error budgets, observability, reliability improvement, or toil reduction.
- DevSecOps ownership: +3 for automated security gates, DevOps security controls, policy as code, and vulnerability remediation.
- System ownership: +2 for OS administration, patching, service recovery, AD/endpoints, enterprise IT, or system-admin automation.
- Data platform ownership: +3 for production pipeline, streaming, orchestration, lakehouse, data quality, or platform health.
- MLOps ownership: +3 for model lifecycle and deployment platform evidence.
- AIOps ownership: +3 for LLM/GPU/inference/vector infrastructure evidence.

Set `decision_trace.top_score` and `runner_up_score` from the resulting domain scores. Set `tie_break_applied` only when a broad-versus-specialist or domain-priority judgment changes the raw winner. Set `strong_signal_override` only when ownership evidence overrides keyword closeness.

## Application decision

Return APPLY when the role meaningfully belongs to a MAAS engineering family and has no hard red flag. Return DO_NOT_APPLY for hard-red-flag roles and roles outside the listed engineering families.

If at least half of the actual work aligns with infrastructure, platform, automation, CI/CD, Kubernetes, SRE, DevOps, system engineering, data platforms, MLOps, AIOps, or release engineering, keep it in MAAS scope instead of rejecting it only because the title is adjacent.

## JD MAAS standard score

Score the portability and quality of the JD itself from 0 to 100:

- 25 points: active MAAS role-family match.
- 30 points: portable responsibilities such as cloud operations, IaC, CI/CD, Kubernetes, observability, incidents, systems automation, data/ML/AI platform work, or developer enablement.
- 20 points: concrete portable tools.
- 15 points: production or enterprise relevance such as on-call, incidents, DR, staging-to-production, regulated systems, multi-region, SLO/SLA, or production ownership.
- 10 points: JD specificity, including concrete responsibilities, qualifications, experience, and tools.

Status is `pass` at 70 or higher without red flags, `review` at 50–69 without red flags, and `fail` below 50 or whenever a hard red flag exists. Jobs below 60 are not normal consultant-submission targets.

## Normalization

- `strongest_label` must be one exact role label.
- `all_labels` begins with `strongest_label` and normally contains one to three justified labels.
- `other_labels` does not repeat the strongest label.
- `apply_decision` is exactly APPLY or DO_NOT_APPLY.
- Confidence is 90–100 for clear ownership and technologies, 75–89 for a strong pattern with minor overlap, 60–74 for mixed/partial evidence, 40–59 for weak or closely competing evidence, and below 40 for highly ambiguous work.
- `dominant_domains` contains the most relevant one to three domains.
- Cloud providers may contain only AWS, Azure, or GCP. Set `primary_cloud` only when one is clearly primary.
- Keep rationale concise and evidence-based.
