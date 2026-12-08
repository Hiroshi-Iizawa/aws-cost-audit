import {
  DescribeAddressesCommand,
  DescribeVolumesCommand,
  EC2Client,
} from '@aws-sdk/client-ec2';
import type { AwsClientConfig } from '../aws-client.js';
import { isAccessDeniedError } from '../aws-client.js';
import type { AuditModuleResult, Finding } from '../types.js';

const EBS_PRICE_PER_GB: Record<string, number> = {
  gp3: 0.096,
  gp2: 0.12,
  io1: 0.142,
  io2: 0.142,
  st1: 0.054,
  sc1: 0.018,
};

export async function runEc2Audit(baseConfig: AwsClientConfig): Promise<AuditModuleResult> {
  const start = Date.now();
  const ec2 = new EC2Client(baseConfig);
  const findings: Finding[] = [];

  try {
    const [volRes, addrRes] = await Promise.all([
      ec2.send(
        new DescribeVolumesCommand({
          Filters: [{ Name: 'status', Values: ['available'] }],
        })
      ),
      ec2.send(new DescribeAddressesCommand({})),
    ]);

    const unattached = volRes.Volumes ?? [];
    if (unattached.length > 0) {
      const totalGb = unattached.reduce((acc, v) => acc + (v.Size ?? 0), 0);
      const monthlyUsd = unattached.reduce((acc, v) => {
        const rate = EBS_PRICE_PER_GB[v.VolumeType ?? 'gp3'] ?? 0.1;
        return acc + (v.Size ?? 0) * rate;
      }, 0);

      findings.push({
        id: 'ec2-unattached-ebs',
        audit: 'ec2',
        severity: monthlyUsd >= 20 ? 'medium' : 'low',
        resource: unattached.map((v) => v.VolumeId ?? 'vol-?').slice(0, 8).join(', '),
        title: `${unattached.length} unattached (available) EBS volume(s) totaling ${totalGb} GB`,
        detail: `Volumes are not attached to any EC2 instance and incur ~$${monthlyUsd.toFixed(2)}/mo.`,
        recommendation: 'Snapshot if needed and delete unused EBS volumes.',
        estimatedMonthlySavings: {
          minUsd: Math.round(monthlyUsd),
          maxUsd: Math.round(monthlyUsd),
        },
      });
    }

    const unusedEips = (addrRes.Addresses ?? []).filter((a) => !a.AssociationId);
    if (unusedEips.length > 0) {
      // AWS charges $0.005/hr (~$3.65/mo) per unused Elastic IP
      const monthlyUsd = Math.round(unusedEips.length * 3.65);
      findings.push({
        id: 'ec2-unused-eip',
        audit: 'ec2',
        severity: 'low',
        resource: unusedEips.map((a) => a.AllocationId ?? a.PublicIp ?? 'eip-?').join(', '),
        title: `${unusedEips.length} unassociated Elastic IP(s) incurring idle charges`,
        detail: `Unassociated Elastic IPs cost ~$3.65/mo each (~$${monthlyUsd}/mo total).`,
        recommendation: 'Release unassociated Elastic IPs if no longer required.',
        estimatedMonthlySavings: { minUsd: monthlyUsd, maxUsd: monthlyUsd },
      });
    }

    return {
      audit: 'ec2',
      status: 'ok',
      findings,
      durationMs: Date.now() - start,
    };
  } catch (err) {
    if (isAccessDeniedError(err)) {
      return {
        audit: 'ec2',
        status: 'skipped',
        message: 'Missing ec2:DescribeVolumes or ec2:DescribeAddresses permission',
        findings: [],
        durationMs: Date.now() - start,
      };
    }
    return {
      audit: 'ec2',
      status: 'error',
      message: err instanceof Error ? err.message : String(err),
      findings: [],
      durationMs: Date.now() - start,
    };
  }
}
