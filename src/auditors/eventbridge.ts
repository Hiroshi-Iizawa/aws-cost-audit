import { EventBridgeClient, ListRulesCommand, type Rule } from '@aws-sdk/client-eventbridge';
import type { AwsClientConfig } from '../aws-client.js';
import { isAccessDeniedError } from '../aws-client.js';
import type { AuditModuleResult, Finding } from '../types.js';
import { isNonProdName } from '../types.js';

export function isHighFrequencySchedule(expr?: string): boolean {
  if (!expr) return false;
  const trimmed = expr.trim().toLowerCase();
  if (/^rate\(\s*[12]\s+minutes?\s*\)$/.test(trimmed)) return true;
  // cron(* * * * ? *) or cron(0/1 * * * ? *)
  if (/^cron\(\s*(\*|0\/1|\*\/1)\s+\*\s+\*\s+\*\s+\?\s+\*\s*\)$/.test(trimmed)) return true;
  return false;
}

export function estimateNonProdEventBridgeSavings(ruleCount: number): {
  minUsd: number;
  maxUsd: number;
} {
  // EventBridge rule invocations themselves are negligible; real savings come from
  // downstream Lambda compute + CloudWatch Logs ingestion (~$1-$5/rule/mo) plus
  // avoiding non-prod DB (e.g., Aurora Serverless v2) idle wakeups (~$50-$80/mo non-linear).
  const minUsd = ruleCount * 1;
  const maxUsd = ruleCount * 5 + (ruleCount >= 3 ? 60 : 0);
  return { minUsd, maxUsd };
}

export async function runEventBridgeAudit(
  baseConfig: AwsClientConfig
): Promise<AuditModuleResult> {
  const start = Date.now();
  const eb = new EventBridgeClient(baseConfig);
  const findings: Finding[] = [];

  try {
    const rules: Rule[] = [];
    let nextToken: string | undefined;
    do {
      const res = await eb.send(new ListRulesCommand({ NextToken: nextToken }));
      rules.push(...(res.Rules ?? []));
      nextToken = res.NextToken;
    } while (nextToken);

    const highFreqNonProd: Rule[] = [];
    const highFreqProd: Rule[] = [];

    for (const rule of rules) {
      if (rule.State !== 'ENABLED') continue;
      if (!isHighFrequencySchedule(rule.ScheduleExpression)) continue;
      const name = rule.Name ?? 'unknown-rule';
      if (isNonProdName(name)) {
        highFreqNonProd.push(rule);
      } else {
        highFreqProd.push(rule);
      }
    }

    if (highFreqNonProd.length > 0) {
      const { minUsd, maxUsd } = estimateNonProdEventBridgeSavings(highFreqNonProd.length);
      findings.push({
        id: 'eventbridge-nonprod-high-freq',
        audit: 'eventbridge',
        severity: highFreqNonProd.length >= 3 ? 'high' : 'medium',
        resource: highFreqNonProd.map((r) => r.Name ?? 'unknown').join(', '),
        title: `${highFreqNonProd.length} enabled high-frequency EventBridge schedule(s) in non-prod`,
        detail: `EventBridge itself is cheap, but ${highFreqNonProd.length} rule(s) running every 1-2 minutes (~${(highFreqNonProd.length * 43200).toLocaleString('en-US')} triggers/mo) drive downstream Lambda compute, CloudWatch Logs ingestion, and prevent non-prod DBs (e.g. Aurora Serverless v2) from scaling down idle. Rules: ${highFreqNonProd.map((r) => `${r.Name} [${r.ScheduleExpression}]`).join('; ')}.`,
        recommendation:
          'Relax non-prod schedules from rate(1 minute) to rate(5 minutes) or rate(10 minutes) to cut downstream Lambda/Logs/DB wakeups by 80%+.',
        estimatedMonthlySavings: { minUsd, maxUsd },
      });
    }

    if (highFreqProd.length > 0) {
      findings.push({
        id: 'eventbridge-prod-high-freq',
        audit: 'eventbridge',
        severity: 'info',
        resource: highFreqProd.map((r) => r.Name ?? 'unknown').join(', '),
        title: `${highFreqProd.length} enabled 1-2 minute EventBridge schedule(s) in prod/untagged`,
        detail: `Rules: ${highFreqProd.map((r) => `${r.Name} [${r.ScheduleExpression}]`).join('; ')}.`,
        recommendation:
          'Verify whether 1-minute polling is strictly required or can be switched to event-driven SQS/EventBridge or rate(5 minutes).',
      });
    }

    return {
      audit: 'eventbridge',
      status: 'ok',
      findings,
      durationMs: Date.now() - start,
    };
  } catch (err) {
    if (isAccessDeniedError(err)) {
      return {
        audit: 'eventbridge',
        status: 'skipped',
        message: 'Missing events:ListRules permission',
        findings: [],
        durationMs: Date.now() - start,
      };
    }
    return {
      audit: 'eventbridge',
      status: 'error',
      message: err instanceof Error ? err.message : String(err),
      findings: [],
      durationMs: Date.now() - start,
    };
  }
}
