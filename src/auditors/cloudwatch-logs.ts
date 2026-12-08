import {
  CloudWatchLogsClient,
  DescribeLogGroupsCommand,
  type LogGroup,
} from '@aws-sdk/client-cloudwatch-logs';
import type { AwsClientConfig } from '../aws-client.js';
import { isAccessDeniedError } from '../aws-client.js';
import type { AuditModuleResult, Finding } from '../types.js';

const BYTES_PER_GB = 1024 ** 3;
// CloudWatch Logs storage ~$0.03/GB-month
const CW_LOGS_STORAGE_USD_PER_GB = 0.03;

export async function runCloudWatchLogsAudit(
  baseConfig: AwsClientConfig
): Promise<AuditModuleResult> {
  const start = Date.now();
  const logs = new CloudWatchLogsClient(baseConfig);
  const findings: Finding[] = [];

  try {
    const groups: LogGroup[] = [];
    let nextToken: string | undefined;
    do {
      const res = await logs.send(new DescribeLogGroupsCommand({ nextToken, limit: 50 }));
      groups.push(...(res.logGroups ?? []));
      nextToken = res.nextToken;
    } while (nextToken);

    const neverExpire = groups.filter((g) => g.retentionInDays === undefined);
    const totalNeverExpireBytes = neverExpire.reduce((acc, g) => acc + (g.storedBytes ?? 0), 0);
    const totalGb = totalNeverExpireBytes / BYTES_PER_GB;

    if (neverExpire.length > 0) {
      const topGroups = [...neverExpire]
        .sort((a, b) => (b.storedBytes ?? 0) - (a.storedBytes ?? 0))
        .slice(0, 5);
      const monthlyStorageUsd = totalGb * CW_LOGS_STORAGE_USD_PER_GB;

      findings.push({
        id: 'logs-never-expire',
        audit: 'logs',
        severity: monthlyStorageUsd >= 20 ? 'medium' : 'low',
        resource: `${neverExpire.length} log group(s) (top: ${topGroups.map((g) => g.logGroupName).join(', ')})`,
        title: `${neverExpire.length} CloudWatch Log Group(s) have NO retention policy (Never Expire) — ${totalGb.toFixed(1)} GB stored`,
        detail: `Top groups by size: ${topGroups.map((g) => `${g.logGroupName} (${((g.storedBytes ?? 0) / BYTES_PER_GB).toFixed(2)} GB)`).join(', ')}.`,
        recommendation:
          'Set retentionInDays (e.g., 14-30 days for non-prod, 90 days for prod) via Terraform/CDK to stop unbounded log storage growth.',
        estimatedMonthlySavings:
          monthlyStorageUsd >= 2
            ? {
                minUsd: Math.round(monthlyStorageUsd * 0.5),
                maxUsd: Math.round(monthlyStorageUsd * 0.85),
              }
            : undefined,
      });
    }

    return {
      audit: 'logs',
      status: 'ok',
      findings,
      durationMs: Date.now() - start,
    };
  } catch (err) {
    if (isAccessDeniedError(err)) {
      return {
        audit: 'logs',
        status: 'skipped',
        message: 'Missing logs:DescribeLogGroups permission',
        findings: [],
        durationMs: Date.now() - start,
      };
    }
    return {
      audit: 'logs',
      status: 'error',
      message: err instanceof Error ? err.message : String(err),
      findings: [],
      durationMs: Date.now() - start,
    };
  }
}
