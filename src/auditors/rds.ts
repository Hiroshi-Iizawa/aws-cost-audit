import { CloudWatchClient, GetMetricStatisticsCommand } from '@aws-sdk/client-cloudwatch';
import {
  CostExplorerClient,
  GetReservationCoverageCommand,
} from '@aws-sdk/client-cost-explorer';
import {
  DescribeDBClustersCommand,
  DescribeDBInstancesCommand,
  DescribeReservedDBInstancesCommand,
  RDSClient,
} from '@aws-sdk/client-rds';
import type { AwsClientConfig } from '../aws-client.js';
import { isAccessDeniedError } from '../aws-client.js';
import type { AuditModuleResult, Finding } from '../types.js';
import { isNonProdName } from '../types.js';

// Rough ap-northeast-1 / us-east-1 blended On-Demand hourly estimates for common RDS classes
const RDS_INSTANCE_HOURLY_USD: Record<string, number> = {
  'db.t4g.micro': 0.021,
  'db.t4g.small': 0.042,
  'db.t4g.medium': 0.084,
  'db.t4g.large': 0.168,
  'db.t3.micro': 0.022,
  'db.t3.small': 0.044,
  'db.t3.medium': 0.088,
  'db.r6g.large': 0.32,
  'db.r6g.xlarge': 0.64,
  'db.r6g.2xlarge': 1.28,
  'db.r6i.large': 0.35,
  'db.r6i.xlarge': 0.7,
  'db.r7g.large': 0.34,
  'db.r7g.xlarge': 0.68,
  'db.m6g.large': 0.24,
  'db.m6g.xlarge': 0.48,
};

function estimateMonthlyOnDemand(instanceClass: string, multiAz: boolean): number {
  const hourly = RDS_INSTANCE_HOURLY_USD[instanceClass] ?? 0.25;
  return Math.round(hourly * 730 * (multiAz ? 2 : 1));
}

async function getRdsRiCoveragePercent(baseConfig: AwsClientConfig): Promise<number | undefined> {
  try {
    const ce = new CostExplorerClient({ ...baseConfig, region: 'us-east-1' });
    const now = new Date();
    const end = now.toISOString().slice(0, 10);
    const startDate = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const res = await ce.send(
      new GetReservationCoverageCommand({
        TimePeriod: { Start: startDate, End: end },
        Filter: {
          Dimensions: {
            Key: 'SERVICE',
            Values: ['Amazon Relational Database Service'],
          },
        },
      })
    );
    const pctStr = res.Total?.CoverageHours?.CoverageHoursPercentage;
    if (!pctStr) return undefined;
    const pct = Number(pctStr);
    return Number.isFinite(pct) ? pct : undefined;
  } catch {
    return undefined;
  }
}

export async function runRdsAudit(baseConfig: AwsClientConfig): Promise<AuditModuleResult> {
  const start = Date.now();
  const rds = new RDSClient(baseConfig);
  const cw = new CloudWatchClient(baseConfig);
  const findings: Finding[] = [];

  try {
    const [clustersRes, instancesRes, reservedRes, ceRiCoveragePct] = await Promise.all([
      rds.send(new DescribeDBClustersCommand({})),
      rds.send(new DescribeDBInstancesCommand({})),
      rds.send(new DescribeReservedDBInstancesCommand({})),
      getRdsRiCoveragePercent(baseConfig),
    ]);

    const now = new Date();
    const twoWeeksAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

    // 1. Aurora Serverless v2 MaxCapacity vs actual peak ACU
    for (const cluster of clustersRes.DBClusters ?? []) {
      const id = cluster.DBClusterIdentifier ?? 'unknown-cluster';
      const v2 = cluster.ServerlessV2ScalingConfiguration;
      if (!v2 || v2.MaxCapacity === undefined) continue;

      const metricRes = await cw.send(
        new GetMetricStatisticsCommand({
          Namespace: 'AWS/RDS',
          MetricName: 'ServerlessDatabaseCapacity',
          Dimensions: [{ Name: 'DBClusterIdentifier', Value: id }],
          StartTime: twoWeeksAgo,
          EndTime: now,
          Period: 3600,
          Statistics: ['Maximum', 'Average'],
        })
      );

      const points = metricRes.Datapoints ?? [];
      if (points.length === 0) continue;

      const peakAcu = Math.max(...points.map((p) => p.Maximum ?? 0));
      const avgAcu =
        points.reduce((sum, p) => sum + (p.Average ?? 0), 0) / Math.max(points.length, 1);
      const maxCap = v2.MaxCapacity;
      const nonProd = isNonProdName(id);

      if (maxCap >= 4 && peakAcu < maxCap * 0.5) {
        const suggestedMax = Math.max(2, Math.ceil(peakAcu * 1.5));
        findings.push({
          id: `rds-serverless-v2-max-cap-${id}`,
          audit: 'rds',
          severity: nonProd ? 'medium' : 'low',
          resource: id,
          title: `Aurora Serverless v2 MaxCapacity (${maxCap} ACU) far exceeds 14d peak (${peakAcu.toFixed(2)} ACU)`,
          detail: `14-day average=${avgAcu.toFixed(2)} ACU, peak=${peakAcu.toFixed(2)} ACU, configured Min=${v2.MinCapacity ?? '?'} / Max=${maxCap} ACU.`,
          recommendation: `Lower MaxCapacity from ${maxCap} to ${suggestedMax} ACU to cap runaway scaling spikes${nonProd ? ' (non-prod cluster)' : ''}.`,
          estimatedMonthlySavings: {
            minUsd: Math.round(Math.max(10, (avgAcu - Math.min(avgAcu, suggestedMax)) * 0.15 * 730)),
            maxUsd: Math.round(Math.max(25, (maxCap - suggestedMax) * 0.15 * 60)),
          },
        });
      }
    }

    // 2. Provisioned RDS instances without active Reserved Instances
    const activeReservedByClass = new Map<string, number>();
    for (const ri of reservedRes.ReservedDBInstances ?? []) {
      if ((ri.State === 'active' || ri.State === 'payment-pending') && ri.DBInstanceClass) {
        activeReservedByClass.set(
          ri.DBInstanceClass,
          (activeReservedByClass.get(ri.DBInstanceClass) ?? 0) + (ri.DBInstanceCount ?? 1)
        );
      }
    }

    const uncoveredByClass = new Map<string, Array<{ id: string; multiAz: boolean }>>();
    for (const inst of instancesRes.DBInstances ?? []) {
      const id = inst.DBInstanceIdentifier ?? 'unknown-instance';
      const cls = inst.DBInstanceClass ?? '';
      if (!cls || cls === 'db.serverless' || inst.DBInstanceStatus !== 'available') continue;
      if (isNonProdName(id)) continue;

      const list = uncoveredByClass.get(cls) ?? [];
      list.push({ id, multiAz: Boolean(inst.MultiAZ) });
      uncoveredByClass.set(cls, list);
    }

    // Skip RI finding if Cost Explorer already reports >=80% RDS RI coverage
    // (covers RIs purchased in an AWS Organizations payer/management account).
    const coveredByOrgRi = ceRiCoveragePct !== undefined && ceRiCoveragePct >= 80;

    for (const [cls, instances] of uncoveredByClass.entries()) {
      if (coveredByOrgRi) continue;
      const reservedCount = activeReservedByClass.get(cls) ?? 0;
      const unreservedCount = Math.max(0, instances.length - reservedCount);
      if (unreservedCount === 0) continue;

      const sample = instances[0];
      const monthlyPerInst = estimateMonthlyOnDemand(cls, sample?.multiAz ?? false);
      const totalMonthly = monthlyPerInst * unreservedCount;
      // 1-Year No-Upfront RI saves ~30-38% on RDS/Aurora
      const minSave = Math.round(totalMonthly * 0.28);
      const maxSave = Math.round(totalMonthly * 0.38);
      const coverageNote =
        ceRiCoveragePct !== undefined
          ? ` 7d RDS RI coverage=${ceRiCoveragePct.toFixed(1)}%.`
          : ' (Note: if RIs are purchased in an AWS Organizations payer account, verify coverage there.)';

      findings.push({
        id: `rds-ri-opportunity-${cls}`,
        audit: 'rds',
        severity: minSave >= 80 ? 'high' : 'medium',
        resource: instances.map((i) => i.id).join(', '),
        title: `${unreservedCount}x ${cls} running On-Demand without active RDS Reserved Instance`,
        detail: `Found ${instances.length} available production-like ${cls} instance(s) vs ${reservedCount} active local RI(s). Est. On-Demand ~$${totalMonthly}/mo.${coverageNote}`,
        recommendation: `Purchase 1-Year No-Upfront Reserved Instance(s) for steady-state ${cls} workloads (~30-38% savings).`,
        estimatedMonthlySavings: { minUsd: minSave, maxUsd: maxSave },
      });
    }

    return {
      audit: 'rds',
      status: 'ok',
      findings,
      durationMs: Date.now() - start,
    };
  } catch (err) {
    if (isAccessDeniedError(err)) {
      return {
        audit: 'rds',
        status: 'skipped',
        message: 'Missing rds:Describe* or cloudwatch:GetMetricStatistics permission',
        findings: [],
        durationMs: Date.now() - start,
      };
    }
    return {
      audit: 'rds',
      status: 'error',
      message: err instanceof Error ? err.message : String(err),
      findings: [],
      durationMs: Date.now() - start,
    };
  }
}
