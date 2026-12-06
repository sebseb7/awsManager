import {
  SESClient,
  ListReceiptRuleSetsCommand,
  DescribeActiveReceiptRuleSetCommand,
  DescribeReceiptRuleSetCommand,
  CreateReceiptRuleSetCommand,
  SetActiveReceiptRuleSetCommand,
  DeleteReceiptRuleSetCommand,
  CreateReceiptRuleCommand,
  UpdateReceiptRuleCommand,
  DeleteReceiptRuleCommand,
  ReorderReceiptRuleSetCommand,
} from '@aws-sdk/client-ses';
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { S3Client, GetBucketPolicyCommand, PutBucketPolicyCommand } from '@aws-sdk/client-s3';
import { fromIni } from '@aws-sdk/credential-provider-ini';
import { getBucketRegion } from './s3Service.js';

const buildAccountCredentials = (account) => {
  if (account?.accessKeyId && account?.secretAccessKey) {
    return {
      accessKeyId: account.accessKeyId,
      secretAccessKey: account.secretAccessKey,
      ...(account.sessionToken ? { sessionToken: account.sessionToken } : {}),
    };
  }
  return fromIni({ profile: account?.profile });
};

const createSesV1Client = (account) => {
  return new SESClient({
    region: account.region || 'us-east-1',
    credentials: buildAccountCredentials(account),
  });
};

const createStsClient = (account) => {
  return new STSClient({
    region: account.region || 'us-east-1',
    credentials: buildAccountCredentials(account),
  });
};

const createS3Client = (account, regionOverride) => {
  return new S3Client({
    region: regionOverride || account.region || 'us-east-1',
    credentials: buildAccountCredentials(account),
    followRegionRedirects: true,
  });
};

/**
 * Validate an Amazon SES receipt rule or rule set name (1-64 chars, [a-zA-Z0-9._-], alphanumeric ends)
 * @param {string} name
 * @param {string} [label='Name']
 * @returns {string}
 */
export const validateSesName = (name, label = 'Name') => {
  const trimmed = (name || '').trim();
  if (!trimmed) {
    throw new Error(`${label} is required.`);
  }
  if (trimmed.length > 64) {
    throw new Error(`${label} must be 64 characters or fewer.`);
  }
  if (!/^[a-zA-Z0-9]([a-zA-Z0-9._-]*[a-zA-Z0-9])?$/.test(trimmed)) {
    throw new Error(
      `${label} must start and end with an ASCII letter or digit and contain only letters, digits, hyphens (-), underscores (_), and periods (.).`
    );
  }
  return trimmed;
};

const resolveAccountId = async (account) => {
  try {
    const sts = createStsClient(account);
    const resp = await sts.send(new GetCallerIdentityCommand({}));
    return resp.Account || null;
  } catch {
    return null;
  }
};

const statementGrantsSesPut = (stmt, resourceArn) => {
  if (!stmt || typeof stmt !== 'object') return false;
  if (String(stmt.Effect || '').toLowerCase() !== 'allow') return false;

  const principal = stmt.Principal;
  let hasSesPrincipal = false;
  if (principal === '*' || principal === 'ses.amazonaws.com') {
    hasSesPrincipal = true;
  } else if (principal && typeof principal === 'object') {
    const svc = principal.Service;
    if (svc === 'ses.amazonaws.com') {
      hasSesPrincipal = true;
    } else if (Array.isArray(svc) && svc.includes('ses.amazonaws.com')) {
      hasSesPrincipal = true;
    }
  }
  if (!hasSesPrincipal) return false;

  const action = stmt.Action;
  const matchesAction = (a) => {
    const lower = String(a || '').toLowerCase();
    return lower === 's3:putobject' || lower === 's3:*' || lower === '*';
  };
  const hasPutAction = Array.isArray(action) ? action.some(matchesAction) : matchesAction(action);
  if (!hasPutAction) return false;

  const resource = stmt.Resource;
  const matchesResource = (r) => r === resourceArn || r === '*';
  return Array.isArray(resource) ? resource.some(matchesResource) : matchesResource(resource);
};

/**
 * Merge an AllowSESPuts statement into an S3 bucket policy JSON string (idempotent).
 * @param {string|null|undefined} existingPolicyJson
 * @param {string} bucketName
 * @param {string|null|undefined} accountId
 * @returns {{ policyJson: string, changed: boolean }}
 */
export const mergeSesBucketPolicy = (existingPolicyJson, bucketName, accountId) => {
  const trimmedBucket = (bucketName || '').trim();
  if (!trimmedBucket) {
    throw new Error('S3 bucket name is required.');
  }
  const resourceArn = `arn:aws:s3:::${trimmedBucket}/*`;

  let policy;
  if (existingPolicyJson && existingPolicyJson.trim()) {
    policy = JSON.parse(existingPolicyJson);
  } else {
    policy = {
      Version: '2012-10-17',
      Statement: [],
    };
  }

  if (!policy || typeof policy !== 'object' || Array.isArray(policy)) {
    throw new Error('Existing S3 bucket policy is not a JSON object.');
  }
  if (!policy.Version) {
    policy.Version = '2012-10-17';
  }

  const statements = Array.isArray(policy.Statement)
    ? [...policy.Statement]
    : policy.Statement && typeof policy.Statement === 'object'
      ? [policy.Statement]
      : [];

  if (statements.some((stmt) => statementGrantsSesPut(stmt, resourceArn))) {
    return {
      policyJson: existingPolicyJson || JSON.stringify(policy, null, 2),
      changed: false,
    };
  }

  const newStatement = {
    Sid: 'AllowSESPuts',
    Effect: 'Allow',
    Principal: {
      Service: 'ses.amazonaws.com',
    },
    Action: 's3:PutObject',
    Resource: resourceArn,
  };

  const trimmedAcct = (accountId || '').trim();
  if (trimmedAcct) {
    newStatement.Condition = {
      StringEquals: {
        'AWS:SourceAccount': trimmedAcct,
      },
    };
  }

  statements.push(newStatement);
  policy.Statement = statements;

  return {
    policyJson: JSON.stringify(policy, null, 2),
    changed: true,
  };
};

export const ensureSesS3BucketPolicy = async (account, bucketName) => {
  const trimmedBucket = (bucketName || '').trim();
  if (!trimmedBucket) {
    throw new Error('S3 bucket name is required.');
  }

  const [accountId, bucketRegion] = await Promise.all([
    resolveAccountId(account),
    getBucketRegion(account, trimmedBucket),
  ]);
  const s3Client = createS3Client(account, bucketRegion);

  let existingPolicy = null;
  try {
    const resp = await s3Client.send(new GetBucketPolicyCommand({ Bucket: trimmedBucket }));
    existingPolicy = resp.Policy || null;
  } catch (err) {
    if (
      err.name === 'NoSuchBucketPolicy' ||
      err.Code === 'NoSuchBucketPolicy' ||
      err.$metadata?.httpStatusCode === 404
    ) {
      existingPolicy = null;
    } else {
      throw new Error(`Failed to read S3 bucket policy for "${trimmedBucket}": ${err.message}`);
    }
  }

  const { policyJson, changed } = mergeSesBucketPolicy(existingPolicy, trimmedBucket, accountId);
  if (!changed) {
    return `S3 bucket "${trimmedBucket}" already permits Amazon SES writes (AllowSESPuts).`;
  }

  try {
    await s3Client.send(
      new PutBucketPolicyCommand({
        Bucket: trimmedBucket,
        Policy: policyJson,
      })
    );
    return `Applied AllowSESPuts bucket policy to S3 bucket "${trimmedBucket}".`;
  } catch (err) {
    throw new Error(`Failed to update S3 bucket policy for "${trimmedBucket}": ${err.message}`);
  }
};

const cleanRecipients = (recipients = []) => {
  const out = [];
  for (const raw of recipients) {
    const trimmed = String(raw || '').trim();
    if (trimmed && !out.includes(trimmed)) {
      out.push(trimmed);
    }
  }
  return out;
};

const buildS3Action = (input, region, accountId) => {
  const bucketName = (input.bucketName || '').trim();
  if (!bucketName) {
    throw new Error('S3 bucket name is required for the S3 delivery action.');
  }

  const action = {
    BucketName: bucketName,
  };

  const prefix = (input.objectKeyPrefix || '').trim();
  if (prefix) action.ObjectKeyPrefix = prefix;

  const explicitKms = (input.kmsKeyArn || '').trim();
  if (input.encryptMessage || explicitKms) {
    if (explicitKms) {
      action.KmsKeyArn = explicitKms;
    } else if (accountId) {
      action.KmsKeyArn = `arn:aws:kms:${region}:${accountId}:alias/aws/ses`;
    } else {
      throw new Error(
        'Could not determine AWS account ID for default aws/ses KMS key ARN. Provide an explicit KMS Key ARN or disable message encryption.'
      );
    }
  }

  const iamRoleArn = (input.iamRoleArn || '').trim();
  if (iamRoleArn) action.IamRoleArn = iamRoleArn;

  const topicArn = (input.topicArn || '').trim();
  if (topicArn) action.TopicArn = topicArn;

  return { S3Action: action };
};

const extractRuleDto = (rule) => {
  let s3Action = null;
  const otherActionTypes = [];

  for (const action of rule.Actions || []) {
    if (action.S3Action) {
      if (!s3Action) {
        s3Action = {
          bucketName: action.S3Action.BucketName || '',
          objectKeyPrefix: action.S3Action.ObjectKeyPrefix || '',
          kmsKeyArn: action.S3Action.KmsKeyArn || '',
          iamRoleArn: action.S3Action.IamRoleArn || '',
          topicArn: action.S3Action.TopicArn || '',
        };
      } else {
        otherActionTypes.push('S3Action');
      }
    }
    if (action.LambdaAction) otherActionTypes.push('LambdaAction');
    if (action.SNSAction) otherActionTypes.push('SNSAction');
    if (action.WorkmailAction) otherActionTypes.push('WorkmailAction');
    if (action.BounceAction) otherActionTypes.push('BounceAction');
    if (action.StopAction) otherActionTypes.push('StopAction');
    if (action.AddHeaderAction) otherActionTypes.push('AddHeaderAction');
    if (action.ConnectAction) otherActionTypes.push('ConnectAction');
  }

  return {
    name: rule.Name || '',
    enabled: Boolean(rule.Enabled),
    tlsPolicy: rule.TlsPolicy === 'Require' ? 'Require' : 'Optional',
    scanEnabled: Boolean(rule.ScanEnabled),
    recipients: rule.Recipients || [],
    s3Action,
    otherActionTypes,
  };
};

const appendBucketPolicyHint = (msg, bucketName) => {
  const lower = msg.toLowerCase();
  if (
    lower.includes('could not write to bucket') ||
    (lower.includes('bucket') &&
      (lower.includes('permission') || lower.includes('access') || lower.includes('denied')))
  ) {
    return `${msg} (Tip: enable "Ensure S3 bucket policy" or apply AllowSESPuts for bucket "${(bucketName || '').trim()}".)`;
  }
  return msg;
};

export const loadSesReceiptRuleSets = async (account) => {
  try {
    const client = createSesV1Client(account);
    let activeName = null;
    try {
      const activeResp = await client.send(new DescribeActiveReceiptRuleSetCommand({}));
      activeName = activeResp.Metadata?.Name || null;
    } catch {
      activeName = null;
    }

    const ruleSets = [];
    let nextToken;
    do {
      const resp = await client.send(new ListReceiptRuleSetsCommand({ NextToken: nextToken }));
      for (const meta of resp.RuleSets || []) {
        if (!meta.Name) continue;
        ruleSets.push({
          name: meta.Name,
          createdTimestamp: meta.CreatedTimestamp ? meta.CreatedTimestamp.toISOString() : '-',
          isActive: activeName === meta.Name,
        });
      }
      nextToken = resp.NextToken;
    } while (nextToken);

    return ruleSets.sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  } catch (err) {
    throw new Error(`Failed to load SES receipt rule sets: ${err.message}`);
  }
};

export const describeSesReceiptRuleSet = async (account, ruleSetName) => {
  const validName = validateSesName(ruleSetName, 'Rule set name');
  try {
    const client = createSesV1Client(account);
    const resp = await client.send(
      new DescribeReceiptRuleSetCommand({ RuleSetName: validName })
    );
    let activeName = null;
    try {
      const activeResp = await client.send(new DescribeActiveReceiptRuleSetCommand({}));
      activeName = activeResp.Metadata?.Name || null;
    } catch {
      activeName = null;
    }

    const name = resp.Metadata?.Name || validName;
    return {
      name,
      createdTimestamp: resp.Metadata?.CreatedTimestamp
        ? resp.Metadata.CreatedTimestamp.toISOString()
        : '-',
      isActive: activeName === name,
      rules: (resp.Rules || []).map(extractRuleDto),
    };
  } catch (err) {
    throw new Error(`Failed to describe SES receipt rule set "${validName}": ${err.message}`);
  }
};

export const createSesReceiptRuleSet = async (account, ruleSetName, setActive = false) => {
  const validName = validateSesName(ruleSetName, 'Rule set name');
  const client = createSesV1Client(account);
  try {
    await client.send(new CreateReceiptRuleSetCommand({ RuleSetName: validName }));
  } catch (err) {
    throw new Error(`Failed to create SES receipt rule set "${validName}": ${err.message}`);
  }

  if (setActive) {
    try {
      await client.send(new SetActiveReceiptRuleSetCommand({ RuleSetName: validName }));
      return `Created and activated SES receipt rule set "${validName}".`;
    } catch (err) {
      throw new Error(
        `Created rule set "${validName}", but failed to set it active: ${err.message}`
      );
    }
  }
  return `Created SES receipt rule set "${validName}".`;
};

export const setActiveSesReceiptRuleSet = async (account, ruleSetName) => {
  const cleaned = ruleSetName && ruleSetName.trim() ? validateSesName(ruleSetName, 'Rule set name') : undefined;
  try {
    const client = createSesV1Client(account);
    await client.send(new SetActiveReceiptRuleSetCommand({ RuleSetName: cleaned }));
    return cleaned
      ? `Activated SES receipt rule set "${cleaned}".`
      : 'Deactivated active SES receipt rule set.';
  } catch (err) {
    throw new Error(`Failed to update active SES receipt rule set: ${err.message}`);
  }
};

export const deleteSesReceiptRuleSet = async (account, ruleSetName) => {
  const validName = validateSesName(ruleSetName, 'Rule set name');
  try {
    const client = createSesV1Client(account);
    await client.send(new DeleteReceiptRuleSetCommand({ RuleSetName: validName }));
    return `Deleted SES receipt rule set "${validName}".`;
  } catch (err) {
    throw new Error(`Failed to delete SES receipt rule set "${validName}": ${err.message}`);
  }
};

export const createSesReceiptRule = async (account, ruleSetName, input) => {
  const validSet = validateSesName(ruleSetName, 'Rule set name');
  const validRule = validateSesName(input.name, 'Rule name');
  const bucketName = (input.bucketName || '').trim();
  if (!bucketName) {
    throw new Error('S3 bucket name is required.');
  }

  let policyNote = '';
  if (input.ensureBucketPolicy) {
    const msg = await ensureSesS3BucketPolicy(account, bucketName);
    policyNote = ` (${msg})`;
  }

  const region = account.region || 'us-east-1';
  const needAccountId = Boolean(input.encryptMessage) && !(input.kmsKeyArn || '').trim();
  const accountId = needAccountId ? await resolveAccountId(account) : null;

  const s3Action = buildS3Action(input, region, accountId);
  const recipients = cleanRecipients(input.recipients);
  const rule = {
    Name: validRule,
    Enabled: Boolean(input.enabled),
    TlsPolicy: String(input.tlsPolicy || '').toLowerCase() === 'require' ? 'Require' : 'Optional',
    ScanEnabled: Boolean(input.scanEnabled),
    ...(recipients.length > 0 ? { Recipients: recipients } : {}),
    Actions: [s3Action],
  };

  try {
    const client = createSesV1Client(account);
    await client.send(
      new CreateReceiptRuleCommand({
        RuleSetName: validSet,
        ...(input.afterRuleName && input.afterRuleName.trim()
          ? { After: input.afterRuleName.trim() }
          : {}),
        Rule: rule,
      })
    );
    return `Created SES receipt rule "${validRule}" delivering to s3://${bucketName}${policyNote}.`;
  } catch (err) {
    throw new Error(
      appendBucketPolicyHint(`Failed to create receipt rule "${validRule}": ${err.message}`, bucketName)
    );
  }
};

export const updateSesReceiptRule = async (account, ruleSetName, input) => {
  const validSet = validateSesName(ruleSetName, 'Rule set name');
  const validRule = validateSesName(input.name, 'Rule name');
  const bucketName = (input.bucketName || '').trim();
  if (!bucketName) {
    throw new Error('S3 bucket name is required.');
  }

  let policyNote = '';
  if (input.ensureBucketPolicy) {
    const msg = await ensureSesS3BucketPolicy(account, bucketName);
    policyNote = ` (${msg})`;
  }

  const client = createSesV1Client(account);
  let existingSet;
  try {
    existingSet = await client.send(new DescribeReceiptRuleSetCommand({ RuleSetName: validSet }));
  } catch (err) {
    throw new Error(`Failed to load rule set "${validSet}" before updating rule: ${err.message}`);
  }

  const existingRule = (existingSet.Rules || []).find((r) => r.Name === validRule);
  if (!existingRule) {
    throw new Error(`Receipt rule "${validRule}" not found in rule set "${validSet}".`);
  }

  const region = account.region || 'us-east-1';
  const needAccountId = Boolean(input.encryptMessage) && !(input.kmsKeyArn || '').trim();
  const accountId = needAccountId ? await resolveAccountId(account) : null;

  const s3Action = buildS3Action(input, region, accountId);
  const preservedActions = (existingRule.Actions || []).filter((a) => !a.S3Action);
  const recipients = cleanRecipients(input.recipients);

  const updatedRule = {
    Name: validRule,
    Enabled: Boolean(input.enabled),
    TlsPolicy: String(input.tlsPolicy || '').toLowerCase() === 'require' ? 'Require' : 'Optional',
    ScanEnabled: Boolean(input.scanEnabled),
    ...(recipients.length > 0 ? { Recipients: recipients } : {}),
    Actions: [s3Action, ...preservedActions],
  };

  try {
    await client.send(
      new UpdateReceiptRuleCommand({
        RuleSetName: validSet,
        Rule: updatedRule,
      })
    );
    return `Updated SES receipt rule "${validRule}" (s3://${bucketName})${policyNote}.`;
  } catch (err) {
    throw new Error(
      appendBucketPolicyHint(`Failed to update receipt rule "${validRule}": ${err.message}`, bucketName)
    );
  }
};

export const toggleSesReceiptRule = async (account, ruleSetName, ruleName, enabled) => {
  const validSet = validateSesName(ruleSetName, 'Rule set name');
  const validRule = validateSesName(ruleName, 'Rule name');
  const client = createSesV1Client(account);

  let existingSet;
  try {
    existingSet = await client.send(new DescribeReceiptRuleSetCommand({ RuleSetName: validSet }));
  } catch (err) {
    throw new Error(`Failed to load rule set "${validSet}" before toggling rule: ${err.message}`);
  }

  const existingRule = (existingSet.Rules || []).find((r) => r.Name === validRule);
  if (!existingRule) {
    throw new Error(`Receipt rule "${validRule}" not found in rule set "${validSet}".`);
  }

  try {
    await client.send(
      new UpdateReceiptRuleCommand({
        RuleSetName: validSet,
        Rule: {
          ...existingRule,
          Enabled: Boolean(enabled),
        },
      })
    );
    return `${enabled ? 'Enabled' : 'Disabled'} SES receipt rule "${validRule}".`;
  } catch (err) {
    throw new Error(
      `Failed to ${enabled ? 'enable' : 'disable'} receipt rule "${validRule}": ${err.message}`
    );
  }
};

export const deleteSesReceiptRule = async (account, ruleSetName, ruleName) => {
  const validSet = validateSesName(ruleSetName, 'Rule set name');
  const validRule = validateSesName(ruleName, 'Rule name');
  try {
    const client = createSesV1Client(account);
    await client.send(
      new DeleteReceiptRuleCommand({
        RuleSetName: validSet,
        RuleName: validRule,
      })
    );
    return `Deleted SES receipt rule "${validRule}".`;
  } catch (err) {
    throw new Error(`Failed to delete SES receipt rule "${validRule}": ${err.message}`);
  }
};

export const reorderSesReceiptRuleSet = async (account, ruleSetName, ruleNames) => {
  const validSet = validateSesName(ruleSetName, 'Rule set name');
  try {
    const client = createSesV1Client(account);
    await client.send(
      new ReorderReceiptRuleSetCommand({
        RuleSetName: validSet,
        RuleNames: ruleNames,
      })
    );
    return `Reordered rules in "${validSet}".`;
  } catch (err) {
    throw new Error(`Failed to reorder SES receipt rule set "${validSet}": ${err.message}`);
  }
};
