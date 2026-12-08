import { describe, expect, it } from 'vitest';
import { anonymizeReport } from './anonymize.js';
import {
  estimateNonProdEventBridgeSavings,
  isHighFrequencySchedule,
} from './auditors/eventbridge.js';
import { formatMarkdown, formatTerminal, sortFindings } from './formatters.js';
import type { AuditReport } from './types.js';
import { isNonProdName } from './types.js';

describe('isNonProdName', () => {
  it('detects staging/dev/test naming conventions', () => {
    expect(isNonProdName('stg-aurora-cluster-v2')).toBe(true);
    expect(isNonProdName('my-app-dev-worker')).toBe(true);
    expect(isNonProdName('prod-webhook-ingress')).toBe(false);
    expect(isNonProdName('production-api')).toBe(false);
  });
});

describe('isHighFrequencySchedule & estimateNonProdEventBridgeSavings', () => {
  it('detects 1-2 minute rate and per-minute cron schedules', () => {
    expect(isHighFrequencySchedule('rate(1 minute)')).toBe(true);
    expect(isHighFrequencySchedule('rate(2 minutes)')).toBe(true);
    expect(isHighFrequencySchedule('cron(* * * * ? *)')).toBe(true);
    expect(isHighFrequencySchedule('rate(5 minutes)')).toBe(false);
    expect(isHighFrequencySchedule('cron(0 3 * * ? *)')).toBe(false);
  });

  it('estimates conservative downstream EventBridge savings', () => {
    expect(estimateNonProdEventBridgeSavings(2)).toEqual({ minUsd: 2, maxUsd: 10 });
    expect(estimateNonProdEventBridgeSavings(10)).toEqual({ minUsd: 10, maxUsd: 110 });
  });
});

describe('anonymizeReport & formatters', () => {
  const sampleReport: AuditReport = {
    generatedAt: '2026-12-08T12:00:00.000Z',
    accountId: '123456789012',
    region: 'ap-northeast-1',
    anonymized: false,
    costSummary: {
      periodStart: '2026-11-08',
      periodEnd: '2026-12-08',
      totalUsd: 1234.56,
      topServices: [{ service: 'Amazon Relational Database Service', usd: 500.12 }],
      topUsageTypes: [{ usageType: 'APN1-Aurora:ServerlessV2Usage', usd: 300.0 }],
    },
    results: [
      {
        audit: 'rds',
        status: 'ok',
        durationMs: 120,
        findings: [
          {
            id: 'rds-ri-opportunity-db.r6g.large',
            audit: 'rds',
            severity: 'high',
            resource: 'prod-aurora-writer',
            title: '1x db.r6g.large running On-Demand',
            detail: 'prod-aurora-writer has no active RI.',
            recommendation: 'Buy 1-Year RI.',
            estimatedMonthlySavings: { minUsd: 100, maxUsd: 140 },
          },
        ],
      },
    ],
    findings: [
      {
        id: 'rds-ri-opportunity-db.r6g.large',
        audit: 'rds',
        severity: 'high',
        resource: 'prod-aurora-writer',
        title: '1x db.r6g.large running On-Demand',
        detail: 'prod-aurora-writer has no active RI.',
        recommendation: 'Buy 1-Year RI.',
        estimatedMonthlySavings: { minUsd: 100, maxUsd: 140 },
      },
    ],
    totalEstimatedMonthlySavings: { minUsd: 100, maxUsd: 140 },
  };

  it('anonymizes accountId and resource identifiers deterministically', () => {
    const anon = anonymizeReport(sampleReport);
    expect(anon.anonymized).toBe(true);
    expect(anon.accountId).not.toContain('123456789012');
    expect(anon.findings[0]?.resource).not.toContain('prod-aurora-writer');
    expect(anon.findings[0]?.detail).not.toContain('prod-aurora-writer');
  });

  it('formats markdown and terminal output cleanly', () => {
    const md = formatMarkdown(sampleReport);
    expect(md).toContain('# AWS Cost Audit Report');
    expect(md).toContain('$100–$140/mo');

    const term = formatTerminal(sampleReport);
    expect(term).toContain('AWS Cost Audit');
    expect(term).toContain('[HIGH]');
  });

  it('sorts findings by severity then max savings', () => {
    const sorted = sortFindings([
      {
        id: 'low-1',
        audit: 'ec2',
        severity: 'low',
        resource: 'vol-1',
        title: 'Low',
        detail: '',
        recommendation: '',
        estimatedMonthlySavings: { minUsd: 50, maxUsd: 50 },
      },
      ...sampleReport.findings,
    ]);
    expect(sorted[0]?.severity).toBe('high');
    expect(sorted[1]?.severity).toBe('low');
  });
});
