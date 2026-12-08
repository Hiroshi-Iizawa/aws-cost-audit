import { writeFileSync } from 'node:fs';
import { formatJson, formatMarkdown, formatTerminal } from './formatters.js';
import { runAudit } from './runner.js';
import type { AuditId } from './types.js';
import { ALL_AUDITS } from './types.js';

type OutputFormat = 'terminal' | 'markdown' | 'json';

interface ParsedArgs {
  profile?: string;
  region: string;
  format: OutputFormat;
  out?: string;
  only?: AuditId[];
  anonymize: boolean;
  days: number;
  help: boolean;
}

function printHelp(): void {
  console.log(`
aws-cost-audit — 100% ReadOnly AWS cost diagnostic CLI (local execution, zero telemetry)

Usage:
  aws-cost-audit [options]

Options:
  --profile <name>          AWS CLI profile name (defaults to AWS_PROFILE / default chain)
  --region <region>         AWS region (default: AWS_REGION || ap-northeast-1)
  --format <type>           Output format: terminal | markdown | json (default: terminal)
  --out <path>              Write report to file (stdout still prints summary)
  --only <list>             Comma-separated audits: ${ALL_AUDITS.join(',')}
  --days <n>                Cost Explorer lookback days (default: 30)
  --anonymize               Hash account ID and resource names before outputting
  -h, --help                Show this help
`.trim());
}

export function parseArgs(argv: string[]): ParsedArgs {
  const args: ParsedArgs = {
    profile: process.env.AWS_PROFILE,
    region: process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'ap-northeast-1',
    format: 'terminal',
    anonymize: false,
    days: 30,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '-h' || token === '--help') {
      args.help = true;
    } else if (token === '--anonymize') {
      args.anonymize = true;
    } else if (token === '--profile' && argv[i + 1]) {
      args.profile = argv[++i];
    } else if (token === '--region' && argv[i + 1]) {
      args.region = argv[++i]!;
    } else if (token === '--format' && argv[i + 1]) {
      const val = argv[++i] as OutputFormat;
      if (!['terminal', 'markdown', 'json'].includes(val)) {
        throw new Error(`Invalid --format "${val}". Use terminal, markdown, or json.`);
      }
      args.format = val;
    } else if (token === '--out' && argv[i + 1]) {
      args.out = argv[++i];
    } else if (token === '--days' && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (!Number.isFinite(n) || n < 1 || n > 365) {
        throw new Error('--days must be between 1 and 365.');
      }
      args.days = Math.floor(n);
    } else if (token === '--only' && argv[i + 1]) {
      const parts = argv[++i]!.split(',').map((s) => s.trim()) as AuditId[];
      for (const p of parts) {
        if (!ALL_AUDITS.includes(p)) {
          throw new Error(`Unknown audit "${p}". Valid: ${ALL_AUDITS.join(', ')}`);
        }
      }
      args.only = parts;
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }
  return args;
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help) {
    printHelp();
    return;
  }

  process.stderr.write(
    `Running aws-cost-audit (region=${parsed.region}${parsed.profile ? `, profile=${parsed.profile}` : ''})...\n`
  );

  const report = await runAudit({
    profile: parsed.profile,
    region: parsed.region,
    only: parsed.only,
    anonymize: parsed.anonymize,
    lookbackDays: parsed.days,
  });

  const output =
    parsed.format === 'json'
      ? formatJson(report)
      : parsed.format === 'markdown'
        ? formatMarkdown(report)
        : formatTerminal(report);

  if (parsed.out) {
    writeFileSync(parsed.out, output + '\n', 'utf8');
    process.stderr.write(`Report written to ${parsed.out}\n`);
  } else {
    console.log(output);
  }
}

main().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  process.stderr.write(`Error: ${msg}\n`);
  process.exit(1);
});
