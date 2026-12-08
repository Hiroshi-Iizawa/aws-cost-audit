import { anonymizeReport } from './anonymize.js';
import { runCloudWatchLogsAudit } from './auditors/cloudwatch-logs.js';
import { runCostExplorerAudit } from './auditors/cost-explorer.js';
import { runEc2Audit } from './auditors/ec2.js';
import { runEventBridgeAudit } from './auditors/eventbridge.js';
import { runLambdaAudit } from './auditors/lambda.js';
import { runRdsAudit } from './auditors/rds.js';
import { buildAwsClientConfig, getAwsAccountId } from './aws-client.js';
import { sortFindings } from './formatters.js';
import type { AuditId, AuditModuleResult, AuditOptions, AuditReport } from './types.js';
import { ALL_AUDITS } from './types.js';

export async function runAudit(options: AuditOptions): Promise<AuditReport> {
  const config = buildAwsClientConfig(options.region, options.profile);
  const selected: AuditId[] =
    options.only && options.only.length > 0 ? options.only : [...ALL_AUDITS];

  const accountId = await getAwsAccountId(config).catch(() => 'unknown');

  const runners: Record<AuditId, () => Promise<AuditModuleResult>> = {
    cost: () => runCostExplorerAudit(config, options.lookbackDays ?? 30),
    rds: () => runRdsAudit(config),
    lambda: () => runLambdaAudit(config),
    eventbridge: () => runEventBridgeAudit(config),
    logs: () => runCloudWatchLogsAudit(config),
    ec2: () => runEc2Audit(config),
  };

  const results = await Promise.all(selected.map((id) => runners[id]()));
  const findings = sortFindings(results.flatMap((r) => r.findings));
  const costSummary = results.find((r) => r.costSummary)?.costSummary;

  const totalMin = findings.reduce((sum, f) => sum + (f.estimatedMonthlySavings?.minUsd ?? 0), 0);
  const totalMax = findings.reduce((sum, f) => sum + (f.estimatedMonthlySavings?.maxUsd ?? 0), 0);

  const report: AuditReport = {
    generatedAt: new Date().toISOString(),
    accountId,
    region: options.region,
    anonymized: false,
    costSummary,
    results,
    findings,
    totalEstimatedMonthlySavings: {
      minUsd: totalMin,
      maxUsd: totalMax,
    },
  };

  return options.anonymize ? anonymizeReport(report) : report;
}
