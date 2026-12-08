# aws-cost-audit

**100% ReadOnly · Local Execution · Zero Telemetry**

An open-source CLI that audits an AWS account in ~30 seconds using real CloudWatch metrics and Cost Explorer data, surfacing high-signal monthly cost savings across:

1. **Cost Explorer (30d)** — Top services, usage types, and high NAT Gateway data processing spend
2. **Aurora & RDS** — Aurora Serverless v2 `MaxCapacity` vs 14-day actual peak ACU; On-Demand production RDS instances missing Reserved Instances
3. **Lambda** — Non-prod Provisioned Concurrency and over-provisioned PC (14-day peak utilization < 35%)
4. **EventBridge** — Enabled `rate(1 minute)` / `rate(2 minutes)` high-frequency schedules (especially in non-prod)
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

## License

MIT
