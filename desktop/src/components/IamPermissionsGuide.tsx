import React, { useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, ShieldCheck } from 'lucide-react';

interface Props {
  defaultExpanded?: boolean;
}

export const IamPermissionsGuide: React.FC<Props> = ({ defaultExpanded = false }) => {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [includeRoute53, setIncludeRoute53] = useState(true);
  const [includeDomainTester, setIncludeDomainTester] = useState(true);
  const [includeEc2Instances, setIncludeEc2Instances] = useState(true);
  const [includeEc2, setIncludeEc2] = useState(true);
  const [includeS3, setIncludeS3] = useState(true);
  const [includeIamBucketUsers, setIncludeIamBucketUsers] = useState(true);
  const [includeSes, setIncludeSes] = useState(true);
  const [includeSesForwarder, setIncludeSesForwarder] = useState(true);
  const [includeSesSmtpUsers, setIncludeSesSmtpUsers] = useState(true);
  const [includeIotWebhooks, setIncludeIotWebhooks] = useState(true);
  const [includeCost, setIncludeCost] = useState(true);
  const [includeNotifications, setIncludeNotifications] = useState(true);
  const [readOnly, setReadOnly] = useState(false);
  const [copied, setCopied] = useState(false);

  const policyJson = useMemo(() => {
    const statements: Record<string, unknown>[] = [];
    const wildcardActions: string[] = [];

    if (includeRoute53) {
      wildcardActions.push('route53:ListHostedZones');
    }

    if (includeDomainTester) {
      wildcardActions.push(
        ...(readOnly
          ? [
              'route53domains:CheckDomain*',
              'route53domains:GetDomain*',
              'route53domains:List*',
            ]
          : [
              'route53domains:CheckDomain*',
              'route53domains:GetDomain*',
              'route53domains:List*',
              'route53domains:RegisterDomain',
            ])
      );
    }

    if (includeCost) {
      wildcardActions.push(
        'ce:GetCost*',
        'invoicing:ListInvoiceSummaries',
        'invoicing:GetInvoicePDF'
      );
    }

    if (includeNotifications) {
      wildcardActions.push('notifications:List*', 'notifications:Get*');
    }

    if (includeEc2Instances) {
      wildcardActions.push(
        ...(readOnly
          ? [
              'ec2:DescribeInstances',
              'ec2:DescribeAddresses',
              'ec2:DescribeAddressesAttribute',
            ]
          : [
              'ec2:DescribeInstances',
              'ec2:DescribeAddresses',
              'ec2:RebootInstances',
              'ec2:StartInstances',
              'ec2:StopInstances',
              'ec2:*Tags',
              'ec2:*Address',
              'ec2:*Address*Attribute',
            ])
      );
    }

    if (includeEc2) {
      wildcardActions.push(
        ...(readOnly
          ? ['ec2:DescribeSecurityGroup*']
          : [
              'ec2:DescribeSecurityGroup*',
              'ec2:*SecurityGroupIngress',
            ])
      );
    }

    if (includeS3) {
      wildcardActions.push('s3:ListAllMyBuckets');
    }

    if ((includeIamBucketUsers || includeSesSmtpUsers || includeIotWebhooks) && !readOnly) {
      wildcardActions.push('iam:ListUsers');
    }

    if (includeSes) {
      wildcardActions.push(
        ...(readOnly
          ? [
              'ses:ListEmailIdentities',
              'ses:GetEmailIdentity',
              'ses:ListReceiptRuleSets',
              'ses:Describe*ReceiptRuleSet',
            ]
          : [
              'ses:ListEmailIdentities',
              'ses:CreateEmailIdentity',
              'ses:*EmailIdentity',
              'ses:*ReceiptRule*',
            ])
      );
    }

    if (includeIotWebhooks) {
      wildcardActions.push(
        ...(readOnly
          ? ['iot:DescribeEndpoint', 'iot:ListPolicies', 'iot:GetPolicy']
          : ['iot:DescribeEndpoint', 'iot:*Polic*'])
      );
    }

    if (wildcardActions.length > 0) {
      statements.push({
        Sid: 'GlobalAndListActions',
        Effect: 'Allow',
        Action: wildcardActions,
        Resource: '*',
      });
    }

    if (includeRoute53) {
      statements.push({
        Sid: 'Route53Records',
        Effect: 'Allow',
        Action: readOnly
          ? ['route53:ListResourceRecordSets']
          : ['route53:ListResourceRecordSets', 'route53:ChangeResourceRecordSets'],
        Resource: 'arn:aws:route53:::hostedzone/*',
      });
    }

    if (includeS3) {
      statements.push({
        Sid: 'S3BucketsAndObjects',
        Effect: 'Allow',
        Action: readOnly
          ? ['s3:ListBucket', 's3:GetBucketLocation', 's3:GetBucketCORS', 's3:GetObject']
          : [
              's3:*Bucket',
              's3:GetBucketLocation',
              's3:*Object',
              's3:*BucketPolicy',
              's3:*BucketCORS',
            ],
        Resource: ['arn:aws:s3:::*', 'arn:aws:s3:::*/*'],
      });
    }

    if (includeSesForwarder) {
      statements.push({
        Sid: 'SesForwarderLambda',
        Effect: 'Allow',
        Action: readOnly
          ? ['lambda:GetFunctionConfiguration']
          : ['lambda:*Function*', 'lambda:*Permission', 'lambda:TagResource'],
        Resource: 'arn:aws:lambda:*:*:function:awsmanager-ses-fwd-*',
      });
    }

    if (includeIotWebhooks) {
      statements.push({
        Sid: 'ApiGatewayV1RestApisOnly',
        Effect: 'Allow',
        Action: readOnly
          ? ['apigateway:GET']
          : [
              'apigateway:GET',
              'apigateway:POST',
              'apigateway:PUT',
              'apigateway:PATCH',
              'apigateway:DELETE',
            ],
        Resource: readOnly
          ? [
              'arn:aws:apigateway:*::/restapis',
              'arn:aws:apigateway:*::/restapis/*',
            ]
          : [
              'arn:aws:apigateway:*::/restapis',
              'arn:aws:apigateway:*::/restapis/*',
              'arn:aws:apigateway:*::/tags/*',
            ],
      });
    }

    const scopedIamResources: string[] = [];
    if (includeIamBucketUsers && !readOnly) {
      scopedIamResources.push('arn:aws:iam::*:user/s3-bucket-users/*');
    }
    if (includeSesSmtpUsers && !readOnly) {
      scopedIamResources.push('arn:aws:iam::*:user/ses-smtp-users/*');
    }
    if (includeIotWebhooks && !readOnly) {
      scopedIamResources.push('arn:aws:iam::*:user/iot-webhook-users/*');
      scopedIamResources.push('arn:aws:iam::*:role/iot-webhook-roles/*');
    }
    if (includeSesForwarder && !readOnly) {
      scopedIamResources.push('arn:aws:iam::*:role/ses-forwarder-roles/*');
    }

    if (scopedIamResources.length > 0) {
      const iamActions = ['iam:*User*', 'iam:*AccessKey*'];
      if ((includeIotWebhooks || includeSesForwarder) && !readOnly) {
        iamActions.push('iam:*Role*', 'iam:PassRole');
      }
      statements.push({
        Sid: 'IAMScopedUsersOnly',
        Effect: 'Allow',
        Action: iamActions,
        Resource: scopedIamResources.length === 1 ? scopedIamResources[0] : scopedIamResources,
      });
    }

    return JSON.stringify(
      {
        Version: '2012-10-17',
        Statement: statements,
      },
      null,
      2
    );
  }, [
    includeRoute53,
    includeDomainTester,
    includeEc2Instances,
    includeEc2,
    includeS3,
    includeIamBucketUsers,
    includeSes,
    includeSesForwarder,
    includeSesSmtpUsers,
    includeIotWebhooks,
    includeCost,
    includeNotifications,
    readOnly,
  ]);

  const inlinePolicyLength = useMemo(
    () => policyJson.replace(/\s+/g, '').length,
    [policyJson]
  );

  const handleCopy = async () => {
    await navigator.clipboard.writeText(policyJson);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="card permissions-card">
      <button
        type="button"
        className="permissions-header"
        onClick={() => setExpanded((prev) => !prev)}
      >
        <div className="permissions-header-left">
          <ShieldCheck size={17} color="var(--green)" />
          <div>
            <div className="permissions-title">
              Minimum IAM Permissions (Least Privilege)
            </div>
            <div className="permissions-sub">
              Create a dedicated IAM user for this app instead of root or AdministratorAccess
            </div>
          </div>
        </div>
        {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
      </button>

      {expanded && (
        <div className="permissions-body">
          <p className="permissions-intro">
            Attach only the policy statements for the features you plan to use. Toggle features
            below to customize the IAM policy JSON before copying it into the AWS IAM Console.
          </p>

          <div className="permissions-toggles">
            <label className="perm-check">
              <input
                type="checkbox"
                checked={includeRoute53}
                onChange={(e) => setIncludeRoute53(e.target.checked)}
              />
              <span>Route53 DNS</span>
            </label>
            <label className="perm-check">
              <input
                type="checkbox"
                checked={includeDomainTester}
                onChange={(e) => setIncludeDomainTester(e.target.checked)}
              />
              <span>Domain Tester &amp; Registrar</span>
            </label>
            <label className="perm-check">
              <input
                type="checkbox"
                checked={includeEc2Instances}
                onChange={(e) => setIncludeEc2Instances(e.target.checked)}
              />
              <span>EC2 Instances &amp; Elastic IPs</span>
            </label>
            <label className="perm-check">
              <input
                type="checkbox"
                checked={includeEc2}
                onChange={(e) => setIncludeEc2(e.target.checked)}
              />
              <span>EC2 Security Groups</span>
            </label>
            <label className="perm-check">
              <input
                type="checkbox"
                checked={includeS3}
                onChange={(e) => setIncludeS3(e.target.checked)}
              />
              <span>S3 Buckets &amp; Objects</span>
            </label>
            <label className="perm-check">
              <input
                type="checkbox"
                checked={includeIamBucketUsers && !readOnly}
                disabled={readOnly}
                onChange={(e) => setIncludeIamBucketUsers(e.target.checked)}
              />
              <span>Per-Bucket IAM Users</span>
            </label>
            <label className="perm-check">
              <input
                type="checkbox"
                checked={includeSes}
                onChange={(e) => setIncludeSes(e.target.checked)}
              />
              <span>Amazon SES (Identities &amp; Email Receiving)</span>
            </label>
            <label className="perm-check">
              <input
                type="checkbox"
                checked={includeSesForwarder}
                onChange={(e) => setIncludeSesForwarder(e.target.checked)}
              />
              <span>SES External Forwarding (Lambda)</span>
            </label>
            <label className="perm-check">
              <input
                type="checkbox"
                checked={includeSesSmtpUsers && !readOnly}
                disabled={readOnly}
                onChange={(e) => setIncludeSesSmtpUsers(e.target.checked)}
              />
              <span>SES SMTP Sender Keys</span>
            </label>
            <label className="perm-check">
              <input
                type="checkbox"
                checked={includeIotWebhooks}
                onChange={(e) => setIncludeIotWebhooks(e.target.checked)}
              />
              <span>IoT Webhooks (API Gateway + IoT WSS)</span>
            </label>
            <label className="perm-check">
              <input
                type="checkbox"
                checked={includeCost}
                onChange={(e) => setIncludeCost(e.target.checked)}
              />
              <span>Cost &amp; Invoices (CE + Invoicing)</span>
            </label>
            <label className="perm-check">
              <input
                type="checkbox"
                checked={includeNotifications}
                onChange={(e) => setIncludeNotifications(e.target.checked)}
              />
              <span>Account Notifications (Health &amp; Events)</span>
            </label>
            <label className="perm-check perm-check-readonly">
              <input
                type="checkbox"
                checked={readOnly}
                onChange={(e) => setReadOnly(e.target.checked)}
              />
              <span>Read-Only Mode</span>
            </label>
          </div>

          <div className="code-block-wrap">
            <div className="code-block-header">
              <span>
                IAM Inline / Managed Policy JSON ({inlinePolicyLength.toLocaleString()} / 2,048
                non-whitespace chars · {policyJson.length.toLocaleString()} total)
              </span>
              <button type="button" className="btn btn-sm" onClick={handleCopy}>
                {copied ? <Check size={13} /> : <Copy size={13} />}
                {copied ? 'Copied' : 'Copy JSON'}
              </button>
            </div>
            <pre className="code-block mono">{policyJson}</pre>
          </div>

          <div className="permissions-notes">
            <div>
              <strong>IAM user &amp; role isolation:</strong> Per-bucket S3 users are placed under{' '}
              <code className="mono">/s3-bucket-users/</code>, per-email SES SMTP sender users under{' '}
              <code className="mono">/ses-smtp-users/</code>, POS WebSocket users under{' '}
              <code className="mono">/iot-webhook-users/</code>, API Gateway execution roles
              under <code className="mono">/iot-webhook-roles/</code>, and SES Lambda forwarder roles
              under <code className="mono">/ses-forwarder-roles/</code> (with functions scoped to{' '}
              <code className="mono">awsmanager-ses-fwd-*</code>), so this management account
              cannot modify any other IAM users, roles, or Lambda functions.
            </div>
            <div>
              <strong>Further scoping:</strong> Replace{' '}
              <code className="mono">arn:aws:route53:::hostedzone/*</code> with specific hosted
              zone IDs, <code className="mono">arn:aws:s3:::*</code> with specific bucket name
              patterns (e.g. <code className="mono">arn:aws:s3:::my-prefix-*</code>), or the{' '}
              <code className="mono">*</code> region in{' '}
              <code className="mono">arn:aws:apigateway:*::/restapis*</code> with your target
              region (and specific REST API ID once created).
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
