import { createHash } from 'node:crypto';
import type { AuditReport, Finding } from './types.js';

function shortHash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 8);
}

function anonymizeFinding(f: Finding): Finding {
  const token = `${f.audit}-${shortHash(f.resource)}`;
  return {
    ...f,
    id: `${f.audit}-${shortHash(f.id)}`,
    resource: token,
    // Replace exact resource string occurrences inside detail if present
    detail: f.resource.length >= 4 ? f.detail.split(f.resource).join(token) : f.detail,
  };
}

export function anonymizeReport(report: AuditReport): AuditReport {
  return {
    ...report,
    accountId: `acct-${shortHash(report.accountId)}`,
    anonymized: true,
    results: report.results.map((r) => ({
      ...r,
      findings: r.findings.map(anonymizeFinding),
    })),
    findings: report.findings.map(anonymizeFinding),
  };
}
