# aws-cost-audit

**100% ReadOnly · Local Execution · Zero Telemetry**

English | [日本語](./README.ja.md)

An open-source CLI that audits your AWS account locally in ~15–30 seconds using real CloudWatch metrics and Cost Explorer data, surfacing high-signal monthly cost savings across:

1. **Cost Explorer (30d)** — Top services, usage types, and high NAT Gateway data processing spend
2. **Aurora & RDS** — Aurora Serverless v2 `MaxCapacity` vs 14-day actual peak ACU; On-Demand production RDS instances missing Reserved Instances
3. **Lambda** — Non-prod Provisioned Concurrency and over-provisioned PC (14-day peak utilization < 35%)
4. **EventBridge** — Enabled `rate(1 minute)` / `rate(2 minutes)` / per-minute cron schedules (especially in non-prod)
5. **CloudWatch Logs** — Log groups with `Never Expire` retention sorted by stored bytes
6. **EC2 / EBS / EIP** — Unattached (`available`) EBS volumes and unassociated Elastic IPs

## Quick Start

```bash
# Run against your local AWS profile (100% ReadOnly)
npx aws-cost-audit --profile my-profile --region ap-northeast-1

# Output a Markdown report ready for Slack / GitHub / internal review
npx aws-cost-audit --profile my-profile --format markdown --out audit-report.md

# Anonymize account ID & resource names before sharing externally
npx aws-cost-audit --profile my-profile --format markdown --anonymize --out audit-report-anon.md
```

## Example Output

```text
================================================================
  AWS Cost Audit (100% ReadOnly · Local Execution)
================================================================
Account : acct-8f2a19c4 (anonymized)   Region: ap-northeast-1
Spend   : $5905.92 (2026-11-08 ~ 2026-12-08)
Savings : $280–$420/mo  (~$3360–$5040/yr)

Top Services (30d):
  - Amazon Relational Database Service         $  1966.31
  - Amazon Elastic Compute Cloud - Compute     $  1640.83
  - AWS Lambda                                 $   377.06
  - AmazonCloudWatch                           $   368.26
  - Amazon Elastic Container Service           $   307.04
  - EC2 - Other                                $   303.74

Findings (4):
  [HIGH] (eventbridge) 10 enabled high-frequency EventBridge schedule(s) in non-prod [Est: $100–$200/mo]
         Resource: eventbridge-41c89d20
         Action  : Relax non-prod schedules from rate(1 minute) to rate(5 minutes) or rate(10 minutes) to cut invocations & Aurora wakeups by 80%+.
  [MED ] (rds) 1x db.r6g.large running On-Demand without active RDS Reserved Instance [Est: $66–$89/mo]
         Resource: rds-9b04e117
         Action  : Purchase 1-Year No-Upfront Reserved Instance(s) for steady-state db.r6g.large workloads (~30-38% savings).
  [MED ] (lambda) Non-prod Lambda has Provisioned Concurrency = 1 (2048 MB) [Est: $15–$18/mo]
         Resource: lambda-7e22c5a1
         Action  : Disable Provisioned Concurrency (set to 0) in non-prod environments.
  [LOW ] (logs) 50 CloudWatch Log Group(s) have NO retention policy (Never Expire) — 60.1 GB stored
         Resource: logs-3d18fa02
         Action  : Set retentionInDays (e.g., 14-30 days for non-prod, 90 days for prod) via Terraform/CDK to stop unbounded log storage growth.
================================================================
```

## Security & Minimum IAM Permissions

- Runs **100% locally** using your existing AWS CLI credentials (`AWS_PROFILE` / default credential chain).
- Sends **zero telemetry** and makes **zero mutating API calls**.
- See [`iam-readonly-policy.json`](./iam-readonly-policy.json) for the exact minimal ReadOnly IAM policy. If any permission is missing, that individual check is gracefully skipped.

## Options

| Flag | Description |
|---|---|
| `--profile <name>` | AWS CLI profile name |
| `--region <region>` | Target AWS region (default: `AWS_REGION \|\| ap-northeast-1`) |
| `--format <type>` | `terminal` (default) \| `markdown` \| `json` |
| `--out <path>` | Write report to file |
| `--only <list>` | Run subset: `cost,rds,lambda,eventbridge,logs,ec2` |
| `--days <n>` | Cost Explorer lookback days (default: `30`) |
| `--anonymize` | Deterministically hash account ID & resource names |

## Need help implementing the fixes safely?

If you want hands-on help turning an audit report into safe, measured Terraform / CDK / GitHub Actions PRs (including staging validation & fallback design), feel free to reach out via [GitHub Issues / Discussions](https://github.com/Hiroshi-Iizawa/aws-cost-audit/issues) with an `--anonymize` report attached.

## License

MIT © [Hiroshi Iizawa](./LICENSE)
