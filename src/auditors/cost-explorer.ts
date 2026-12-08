import { CostExplorerClient, GetCostAndUsageCommand } from '@aws-sdk/client-cost-explorer';
import type { AwsClientConfig } from '../aws-client.js';
import { isAccessDeniedError } from '../aws-client.js';
import type { AuditModuleResult, CostSummary, Finding } from '../types.js';

function isoDateDaysAgo(daysAgo: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

export async function runCostExplorerAudit(
  baseConfig: AwsClientConfig,
  lookbackDays = 30
): Promise<AuditModuleResult> {
  const start = Date.now();
  // Cost Explorer endpoint lives in us-east-1
  const client = new CostExplorerClient({ ...baseConfig, region: 'us-east-1' });
  const periodStart = isoDateDaysAgo(lookbackDays);
  const periodEnd = isoDateDaysAgo(0);

  try {
    const [byServiceRes, byUsageRes] = await Promise.all([
      client.send(
        new GetCostAndUsageCommand({
          TimePeriod: { Start: periodStart, End: periodEnd },
          Granularity: 'MONTHLY',
          Metrics: ['UnblendedCost'],
          GroupBy: [{ Type: 'DIMENSION', Key: 'SERVICE' }],
        })
      ),
      client.send(
        new GetCostAndUsageCommand({
          TimePeriod: { Start: periodStart, End: periodEnd },
          Granularity: 'MONTHLY',
          Metrics: ['UnblendedCost'],
          GroupBy: [{ Type: 'DIMENSION', Key: 'USAGE_TYPE' }],
        })
      ),
    ]);

    const serviceTotals = new Map<string, number>();
    for (const period of byServiceRes.ResultsByTime ?? []) {
      for (const group of period.Groups ?? []) {
        const key = group.Keys?.[0] ?? 'Other';
        const amount = Number(group.Metrics?.UnblendedCost?.Amount ?? 0);
        if (amount > 0.01) {
          serviceTotals.set(key, (serviceTotals.get(key) ?? 0) + amount);
        }
      }
    }

    const usageTotals = new Map<string, number>();
    for (const period of byUsageRes.ResultsByTime ?? []) {
      for (const group of period.Groups ?? []) {
        const key = group.Keys?.[0] ?? 'Other';
        const amount = Number(group.Metrics?.UnblendedCost?.Amount ?? 0);
        if (amount > 0.01) {
          usageTotals.set(key, (usageTotals.get(key) ?? 0) + amount);
        }
      }
    }

    const topServices = [...serviceTotals.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([service, usd]) => ({ service, usd: Number(usd.toFixed(2)) }));

    const topUsageTypes = [...usageTotals.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([usageType, usd]) => ({ usageType, usd: Number(usd.toFixed(2)) }));

    const totalUsd = Number(
      [...serviceTotals.values()].reduce((acc, v) => acc + v, 0).toFixed(2)
    );

    const costSummary: CostSummary = {
      periodStart,
      periodEnd,
      totalUsd,
      topServices,
      topUsageTypes,
    };

    const findings: Finding[] = [];
    // Flag NAT Gateway data processing if it's a significant share of cost
    const natBytesUsd = [...usageTotals.entries()]
      .filter(([k]) => k.includes('NatGateway-Bytes'))
      .reduce((acc, [, v]) => acc + v, 0);
    if (natBytesUsd >= 30) {
      findings.push({
        id: 'cost-nat-gateway-data',
        audit: 'cost',
        severity: natBytesUsd >= 100 ? 'high' : 'medium',
        resource: 'NAT Gateway (NatGateway-Bytes)',
        title: `NAT Gateway data processing cost is $${natBytesUsd.toFixed(2)} / ${lookbackDays}d`,
        detail: `Traffic through NAT Gateway accounts for $${natBytesUsd.toFixed(2)} over the last ${lookbackDays} days.`,
        recommendation:
          'Add S3 / DynamoDB Gateway VPC Endpoints (free) and review ECR / CloudWatch / Secrets Manager traffic.',
        estimatedMonthlySavings: {
          minUsd: Math.round(natBytesUsd * 0.25),
          maxUsd: Math.round(natBytesUsd * 0.6),
        },
      });
    }

    return {
      audit: 'cost',
      status: 'ok',
      findings,
      costSummary,
      durationMs: Date.now() - start,
    };
  } catch (err) {
    if (isAccessDeniedError(err)) {
      return {
        audit: 'cost',
        status: 'skipped',
        message: 'Missing ce:GetCostAndUsage permission',
        findings: [],
        durationMs: Date.now() - start,
      };
    }
    return {
      audit: 'cost',
      status: 'error',
      message: err instanceof Error ? err.message : String(err),
      findings: [],
      durationMs: Date.now() - start,
    };
  }
}
