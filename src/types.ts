export type AuditId = 'cost' | 'rds' | 'lambda' | 'eventbridge' | 'logs' | 'ec2';

export type Severity = 'high' | 'medium' | 'low' | 'info';

export interface MonthlySavingsEstimate {
  minUsd: number;
  maxUsd: number;
}

export interface Finding {
  id: string;
  audit: AuditId;
  severity: Severity;
  resource: string;
  title: string;
  detail: string;
  recommendation: string;
  estimatedMonthlySavings?: MonthlySavingsEstimate;
}

export interface CostSummary {
  periodStart: string;
  periodEnd: string;
  totalUsd: number;
  topServices: Array<{ service: string; usd: number }>;
  topUsageTypes: Array<{ usageType: string; usd: number }>;
}

export interface AuditModuleResult {
  audit: AuditId;
  status: 'ok' | 'skipped' | 'error';
  message?: string;
  findings: Finding[];
  costSummary?: CostSummary;
  durationMs: number;
}

export interface AuditReport {
  generatedAt: string;
  accountId: string;
  region: string;
  anonymized: boolean;
  costSummary?: CostSummary;
  results: AuditModuleResult[];
  findings: Finding[];
  totalEstimatedMonthlySavings: MonthlySavingsEstimate;
}

export interface AuditOptions {
  profile?: string;
  region: string;
  only?: AuditId[];
  anonymize?: boolean;
  lookbackDays?: number;
}

export const ALL_AUDITS: readonly AuditId[] = [
  'cost',
  'rds',
  'lambda',
  'eventbridge',
  'logs',
  'ec2',
] as const;

export function isNonProdName(name: string): boolean {
  return /(^|[-_/])(stg|staging|dev|development|test|qa|sandbox|preview|demo)([-_/]|$)/i.test(
    name
  );
}
