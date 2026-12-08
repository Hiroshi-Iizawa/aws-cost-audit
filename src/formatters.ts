import type { AuditReport, Finding, Severity } from './types.js';

const SEVERITY_ORDER: Record<Severity, number> = {
  high: 0,
  medium: 1,
  low: 2,
  info: 3,
};

const SEVERITY_BADGE: Record<Severity, string> = {
  high: 'HIGH',
  medium: 'MED',
  low: 'LOW',
  info: 'INFO',
};

export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => {
    const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (sevDiff !== 0) return sevDiff;
    const aMax = a.estimatedMonthlySavings?.maxUsd ?? 0;
    const bMax = b.estimatedMonthlySavings?.maxUsd ?? 0;
    return bMax - aMax;
  });
}

function formatSavings(minUsd: number, maxUsd: number): string {
  if (minUsd === 0 && maxUsd === 0) return '-';
  if (minUsd === maxUsd) return `$${minUsd}/mo`;
  return `$${minUsd}–$${maxUsd}/mo`;
}

export function formatMarkdown(report: AuditReport): string {
  const lines: string[] = [];
  const sorted = sortFindings(report.findings);
  const { minUsd, maxUsd } = report.totalEstimatedMonthlySavings;

  lines.push('# AWS Cost Audit Report');
  lines.push('');
  lines.push(
    `- **Account**: \`${report.accountId}\`${report.anonymized ? ' (anonymized)' : ''}`
  );
  lines.push(`- **Region**: \`${report.region}\``);
  lines.push(`- **Generated**: ${report.generatedAt}`);
  if (report.costSummary) {
    lines.push(
      `- **Recent Spend (${report.costSummary.periodStart} ~ ${report.costSummary.periodEnd})**: **$${report.costSummary.totalUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}**`
    );
  }
  lines.push(
    `- **Estimated Monthly Savings Potential**: **${formatSavings(minUsd, maxUsd)}** (Annual: ~$${(minUsd * 12).toLocaleString('en-US')}–$${(maxUsd * 12).toLocaleString('en-US')}/yr)`
  );
  lines.push('');

  if (report.costSummary && report.costSummary.topServices.length > 0) {
    lines.push('## Top AWS Services (30d)');
    lines.push('');
    lines.push('| Service | Spend (USD) |');
    lines.push('|---|---:|');
    for (const s of report.costSummary.topServices.slice(0, 8)) {
      lines.push(`| ${s.service} | $${s.usd.toFixed(2)} |`);
    }
    lines.push('');
  }

  lines.push(`## Findings (${sorted.length})`);
  lines.push('');
  if (sorted.length === 0) {
    lines.push('No major cost-optimization findings detected in the checked audits.');
    lines.push('');
  } else {
    lines.push('| Severity | Audit | Finding | Est. Savings |');
    lines.push('|---|---|---|---|');
    for (const f of sorted) {
      const sav = f.estimatedMonthlySavings
        ? formatSavings(f.estimatedMonthlySavings.minUsd, f.estimatedMonthlySavings.maxUsd)
        : '-';
      lines.push(`| **${SEVERITY_BADGE[f.severity]}** | \`${f.audit}\` | ${f.title} | ${sav} |`);
    }
    lines.push('');
    lines.push('### Details & Recommendations');
    lines.push('');
    for (const f of sorted) {
      lines.push(`#### [${SEVERITY_BADGE[f.severity]}] ${f.title}`);
      lines.push(`- **Resource**: \`${f.resource}\``);
      lines.push(`- **Detail**: ${f.detail}`);
      lines.push(`- **Recommendation**: ${f.recommendation}`);
      if (f.estimatedMonthlySavings) {
        lines.push(
          `- **Est. Monthly Savings**: ${formatSavings(f.estimatedMonthlySavings.minUsd, f.estimatedMonthlySavings.maxUsd)}`
        );
      }
      lines.push('');
    }
  }

  const skippedOrErr = report.results.filter((r) => r.status !== 'ok');
  if (skippedOrErr.length > 0) {
    lines.push('## Skipped / Errored Audits');
    lines.push('');
    for (const r of skippedOrErr) {
      lines.push(`- \`${r.audit}\` (${r.status}): ${r.message ?? 'unknown error'}`);
    }
    lines.push('');
  }

  lines.push('---');
  lines.push('*Generated locally by `aws-cost-audit` (100% ReadOnly, zero external telemetry).*');
  return lines.join('\n');
}

export function formatTerminal(report: AuditReport): string {
  const lines: string[] = [];
  const sorted = sortFindings(report.findings);
  const { minUsd, maxUsd } = report.totalEstimatedMonthlySavings;

  lines.push('================================================================');
  lines.push('  AWS Cost Audit (100% ReadOnly · Local Execution)');
  lines.push('================================================================');
  lines.push(
    `Account : ${report.accountId}${report.anonymized ? ' (anonymized)' : ''}   Region: ${report.region}`
  );
  if (report.costSummary) {
    lines.push(
      `Spend   : $${report.costSummary.totalUsd.toFixed(2)} (${report.costSummary.periodStart} ~ ${report.costSummary.periodEnd})`
    );
  }
  lines.push(
    `Savings : ${formatSavings(minUsd, maxUsd)}  (~$${minUsd * 12}–$${maxUsd * 12}/yr)`
  );
  lines.push('');

  if (report.costSummary && report.costSummary.topServices.length > 0) {
    lines.push('Top Services (30d):');
    for (const s of report.costSummary.topServices.slice(0, 6)) {
      lines.push(`  - ${s.service.padEnd(42)} $${s.usd.toFixed(2).padStart(9)}`);
    }
    lines.push('');
  }

  lines.push(`Findings (${sorted.length}):`);
  if (sorted.length === 0) {
    lines.push('  No major findings detected.');
  } else {
    for (const f of sorted) {
      const sav = f.estimatedMonthlySavings
        ? ` [Est: ${formatSavings(f.estimatedMonthlySavings.minUsd, f.estimatedMonthlySavings.maxUsd)}]`
        : '';
      lines.push(`  [${SEVERITY_BADGE[f.severity].padEnd(4)}] (${f.audit}) ${f.title}${sav}`);
      lines.push(`         Resource: ${f.resource}`);
      lines.push(`         Action  : ${f.recommendation}`);
    }
  }

  const skippedOrErr = report.results.filter((r) => r.status !== 'ok');
  if (skippedOrErr.length > 0) {
    lines.push('');
    lines.push('Skipped / Errored Audits:');
    for (const r of skippedOrErr) {
      lines.push(`  - ${r.audit} (${r.status}): ${r.message ?? 'unknown'}`);
    }
  }

  lines.push('================================================================');
  return lines.join('\n');
}

export function formatJson(report: AuditReport): string {
  return JSON.stringify(report, null, 2);
}
