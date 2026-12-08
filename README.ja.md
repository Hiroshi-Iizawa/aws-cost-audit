# aws-cost-audit

**100% ReadOnly · ローカル完結 · 外部送信ゼロ**

[English](./README.md) | 日本語

手元の AWS CLI 認証情報を使って **15〜30 秒** で AWS アカウントを診断し、CloudWatch の実測メトリクスと Cost Explorer から「今すぐ削れる月額コスト」を洗い出すオープンソース CLI です。

### 診断できる 6 項目

1. **Cost Explorer（直近 30 日）** — サービス別 / UsageType 別 Top 10、NAT Gateway データ転送料の肥大化
2. **Aurora & RDS** — Aurora Serverless v2 の 14 日実測ピーク ACU vs `MaxCapacity`、本番 On-Demand RDS の RI 未カバー検知
3. **Lambda** — 非本番（stg/dev）の Provisioned Concurrency や、14 日ピーク稼働率 < 35% の過剰 PC 検知
4. **EventBridge** — `rate(1 minute)` / `rate(2 minutes)` / 毎分 cron の高頻度スケジュール（特に非本番の常時起動ロス）
5. **CloudWatch Logs** — 保持期間無期限（`Never Expire`）ロググループの容量集計
6. **EC2 / EBS / EIP** — 未アタッチ（`available`）EBS ボリューム、未割り当て Elastic IP

## クイックスタート

```bash
# 手元の AWS プロファイルに対して 100% ReadOnly 実行
npx aws-cost-audit --profile my-profile --region ap-northeast-1

# Slack / GitHub / 社内共有用の Markdown レポートを出力
npx aws-cost-audit --profile my-profile --format markdown --out audit-report.md

# アカウント ID やリソース名をハッシュ化して外部共有できる形式で出力
npx aws-cost-audit --profile my-profile --format markdown --anonymize --out audit-report-anon.md
```

## 実行出力イメージ

```text
================================================================
  AWS Cost Audit (100% ReadOnly · Local Execution)
================================================================
Account : acct-8f2a19c4 (anonymized)   Region: ap-northeast-1
Spend   : $5905.92 (2026-11-08 ~ 2026-12-08)
Savings : $280–$420/mo  (~$3360–$5040/yr)

Findings (4):
  [HIGH] (eventbridge) 10 enabled high-frequency EventBridge schedule(s) in non-prod [Est: $100–$200/mo]
         Action  : Relax non-prod schedules from rate(1 minute) to rate(5 minutes) or rate(10 minutes) to cut invocations & Aurora wakeups by 80%+.
  [MED ] (rds) 1x db.r6g.large running On-Demand without active RDS Reserved Instance [Est: $66–$89/mo]
         Action  : Purchase 1-Year No-Upfront Reserved Instance(s) for steady-state db.r6g.large workloads (~30-38% savings).
  [MED ] (lambda) Non-prod Lambda has Provisioned Concurrency = 1 (2048 MB) [Est: $15–$18/mo]
         Action  : Disable Provisioned Concurrency (set to 0) in non-prod environments.
  [LOW ] (logs) 50 CloudWatch Log Group(s) have NO retention policy (Never Expire) — 60.1 GB stored
         Action  : Set retentionInDays (e.g., 14-30 days for non-prod, 90 days for prod) via Terraform/CDK to stop unbounded log storage growth.
================================================================
```

## セキュリティと最小 IAM 権限

- **100% ローカル実行**: 認証情報や診断結果が外部サーバーに送信されることは一切ありません（テレメトリなし）。
- **100% ReadOnly**: 変更系 API は一切呼び出しません。必要な最小権限ポリシーは [`iam-readonly-policy.json`](./iam-readonly-policy.json) を参照してください。一部権限が不足している場合は、その項目のみ安全にスキップされます。

## オプション一覧

| オプション | 説明 |
|---|---|
| `--profile <name>` | AWS CLI のプロファイル名 |
| `--region <region>` | 対象リージョン（既定: `AWS_REGION \|\| ap-northeast-1`） |
| `--format <type>` | `terminal`（既定） \| `markdown` \| `json` |
| `--out <path>` | レポートをファイルへ保存 |
| `--only <list>` | 対象項目を絞る: `cost,rds,lambda,eventbridge,logs,ec2` |
| `--days <n>` | Cost Explorer の集計日数（既定: `30`） |
| `--anonymize` | アカウント ID とリソース名を決定的にハッシュ化 |

## 修正 PR の作成・安全な削減スプリントのご相談

診断結果（`--anonymize` 付きレポート）をもとに、Terraform / CDK / GitHub Actions の修正 PR 作成からステージング検証・安全適用まで伴走する **2 週間コスト削減スプリント** のご相談も受け付けています。お気軽に [GitHub Issues](https://github.com/Hiroshi-Iizawa/aws-cost-audit/issues) からご連絡ください。

## ライセンス

MIT © [Hiroshi Iizawa](./LICENSE)
