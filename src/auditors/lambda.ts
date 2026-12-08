import { CloudWatchClient, GetMetricStatisticsCommand } from '@aws-sdk/client-cloudwatch';
import {
  LambdaClient,
  ListFunctionsCommand,
  ListProvisionedConcurrencyConfigsCommand,
  type FunctionConfiguration,
} from '@aws-sdk/client-lambda';
import type { AwsClientConfig } from '../aws-client.js';
import { isAccessDeniedError } from '../aws-client.js';
import type { AuditModuleResult, Finding } from '../types.js';
import { isNonProdName } from '../types.js';

// Provisioned Concurrency cost: ~$0.0000041667 / GB-second => ~$10.95 / GB-month (x86), ~$8.76 (arm64)
function estimatePcMonthlyUsd(memoryMb: number, pcCount: number, isArm64: boolean): number {
  const gb = memoryMb / 1024;
  const ratePerGbMonth = isArm64 ? 8.76 : 10.95;
  return Math.round(gb * pcCount * ratePerGbMonth);
}

export async function runLambdaAudit(baseConfig: AwsClientConfig): Promise<AuditModuleResult> {
  const start = Date.now();
  const lambda = new LambdaClient(baseConfig);
  const cw = new CloudWatchClient(baseConfig);
  const findings: Finding[] = [];

  try {
    const functions: FunctionConfiguration[] = [];
    let marker: string | undefined;
    do {
      const res = await lambda.send(new ListFunctionsCommand({ Marker: marker, MaxItems: 50 }));
      functions.push(...(res.Functions ?? []));
      marker = res.NextMarker;
    } while (marker);

    const now = new Date();
    const twoWeeksAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

    // Check Provisioned Concurrency in small batches to avoid Lambda API throttling
    const batchSize = 4;
    for (let i = 0; i < functions.length; i += batchSize) {
      const batch = functions.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async (fn) => {
          const fnName = fn.FunctionName;
          if (!fnName) return;
          const memoryMb = fn.MemorySize ?? 128;
          const isArm64 = (fn.Architectures ?? []).includes('arm64');

          const pcRes = await lambda.send(
            new ListProvisionedConcurrencyConfigsCommand({ FunctionName: fnName })
          );
          const configs = pcRes.ProvisionedConcurrencyConfigs ?? [];
          for (const cfg of configs) {
            const allocated = cfg.AllocatedProvisionedConcurrentExecutions ?? cfg.RequestedProvisionedConcurrentExecutions ?? 0;
            if (allocated <= 0) continue;

            const monthlyCost = estimatePcMonthlyUsd(memoryMb, allocated, isArm64);
            const nonProd = isNonProdName(fnName);

            const qualifier = cfg.FunctionArn?.split(':').pop();
            const dimensions =
              qualifier && qualifier !== fnName
                ? [
                    { Name: 'FunctionName', Value: fnName },
                    { Name: 'Resource', Value: `${fnName}:${qualifier}` },
                  ]
                : [{ Name: 'FunctionName', Value: fnName }];

            const utilRes = await cw.send(
              new GetMetricStatisticsCommand({
                Namespace: 'AWS/Lambda',
                MetricName: 'ProvisionedConcurrencyUtilization',
                Dimensions: dimensions,
                StartTime: twoWeeksAgo,
                EndTime: now,
                Period: 3600,
                Statistics: ['Maximum'],
              })
            );
            const points = utilRes.Datapoints ?? [];
            const peakUtil =
              points.length > 0 ? Math.max(...points.map((p) => p.Maximum ?? 0)) : 0;

            if (nonProd) {
              findings.push({
                id: `lambda-nonprod-pc-${fnName}`,
                audit: 'lambda',
                severity: monthlyCost >= 20 ? 'high' : 'medium',
                resource: fnName,
                title: `Non-prod Lambda has Provisioned Concurrency = ${allocated} (${memoryMb} MB)`,
                detail: `14d peak PC utilization=${(peakUtil * 100).toFixed(1)}%. Estimated PC idle cost ~$${monthlyCost}/mo.`,
                recommendation: 'Disable Provisioned Concurrency (set to 0) in non-prod environments.',
                estimatedMonthlySavings: {
                  minUsd: Math.round(monthlyCost * 0.85),
                  maxUsd: monthlyCost,
                },
              });
            } else if (allocated >= 2 && peakUtil < 0.35) {
              const target = Math.max(1, Math.ceil(allocated * Math.max(peakUtil, 0.25)));
              const savedUnits = allocated - target;
              if (savedUnits > 0) {
                const saveUsd = estimatePcMonthlyUsd(memoryMb, savedUnits, isArm64);
                findings.push({
                  id: `lambda-overprovisioned-pc-${fnName}`,
                  audit: 'lambda',
                  severity: saveUsd >= 25 ? 'high' : 'medium',
                  resource: fnName,
                  title: `Over-provisioned Lambda PC: ${allocated} allocated, 14d peak util ${(peakUtil * 100).toFixed(1)}%`,
                  detail: `Memory=${memoryMb} MB (${isArm64 ? 'arm64' : 'x86_64'}). Reducing PC from ${allocated} to ${target} keeps headroom while cutting idle spend.`,
                  recommendation: `Lower min/allocated Provisioned Concurrency from ${allocated} to ${target}.`,
                  estimatedMonthlySavings: {
                    minUsd: Math.round(saveUsd * 0.8),
                    maxUsd: saveUsd,
                  },
                });
              }
            }
          }
        })
      );
    }

    return {
      audit: 'lambda',
      status: 'ok',
      findings,
      durationMs: Date.now() - start,
    };
  } catch (err) {
    if (isAccessDeniedError(err)) {
      return {
        audit: 'lambda',
        status: 'skipped',
        message: 'Missing lambda:List* or cloudwatch:GetMetricStatistics permission',
        findings: [],
        durationMs: Date.now() - start,
      };
    }
    return {
      audit: 'lambda',
      status: 'error',
      message: err instanceof Error ? err.message : String(err),
      findings: [],
      durationMs: Date.now() - start,
    };
  }
}
