import { fromIni } from '@aws-sdk/credential-providers';
import { GetCallerIdentityCommand, STSClient } from '@aws-sdk/client-sts';

export interface AwsClientConfig {
  region: string;
  maxAttempts: number;
  credentials?: ReturnType<typeof fromIni>;
}

export function buildAwsClientConfig(region: string, profile?: string): AwsClientConfig {
  if (profile) {
    return {
      region,
      maxAttempts: 6,
      credentials: fromIni({ profile }),
    };
  }
  return { region, maxAttempts: 6 };
}

export async function getAwsAccountId(config: AwsClientConfig): Promise<string> {
  const sts = new STSClient(config);
  const res = await sts.send(new GetCallerIdentityCommand({}));
  return res.Account ?? 'unknown';
}

export function isAccessDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String((err as { name?: unknown }).name) : '';
  const message = 'message' in err ? String((err as { message?: unknown }).message) : '';
  return (
    name.includes('AccessDenied') ||
    name.includes('Unauthorized') ||
    message.includes('is not authorized to perform')
  );
}
