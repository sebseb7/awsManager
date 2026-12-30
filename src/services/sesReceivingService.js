import crypto from 'crypto';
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
import {
  LambdaClient,
  GetFunctionConfigurationCommand,
  CreateFunctionCommand,
  UpdateFunctionCodeCommand,
  UpdateFunctionConfigurationCommand,
  AddPermissionCommand,
  DeleteFunctionCommand,
} from '@aws-sdk/client-lambda';
import {
  IAMClient,
  GetRoleCommand,
  CreateRoleCommand,
  GetRolePolicyCommand,
  PutRolePolicyCommand,
} from '@aws-sdk/client-iam';
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { S3Client, GetBucketPolicyCommand, PutBucketPolicyCommand } from '@aws-sdk/client-s3';
import { fromIni } from '@aws-sdk/credential-provider-ini';
import { createBucket, getBucketRegion } from './s3Service.js';

export const SES_FORWARDER_PREFIX = 'awsmanager-ses-fwd-';
export const SES_FORWARDER_ROLE_PATH = '/ses-forwarder-roles/';
const SES_FORWARDER_ROLE_PREFIX = 'awsmanager-ses-forwarder-';
const SES_FORWARDER_POLICY_NAME = 'SesForwarderExecutionPolicy';
export const SES_FORWARDER_RUNTIME = 'nodejs26.x';
const SES_FORWARDER_MIN_NODE_MAJOR = 26;
const SES_FORWARDER_HANDLER = 'index.handler';
const SES_FORWARDER_STATEMENT_ID = 'AllowSESInvoke';

export const isForwarderRuntimeOutdated = (runtime) => {
  const trimmed = String(runtime || '').trim().toLowerCase();
  if (!trimmed) return false;
  const match = /^nodejs(\d+)\.x$/.exec(trimmed);
  if (match) {
    return Number(match[1]) < SES_FORWARDER_MIN_NODE_MAJOR;
  }
  return trimmed !== SES_FORWARDER_RUNTIME;
};

const SES_FORWARDER_LAMBDA_CODE = `import { S3Client, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { SESClient, SendRawEmailCommand } from '@aws-sdk/client-ses';

const s3 = new S3Client({});
const ses = new SESClient({});

const STRIP_HEADERS = new Set([
  'return-path',
  'sender',
  'message-id',
  'dkim-signature',
  'domainkey-signature',
  'x-ses-dkim-signature',
]);

async function streamToBuffer(stream) {
  if (Buffer.isBuffer(stream)) return stream;
  if (typeof stream?.transformToByteArray === 'function') {
    return Buffer.from(await stream.transformToByteArray());
  }
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function splitEmail(rawBuf) {
  const crlfIdx = rawBuf.indexOf('\\r\\n\\r\\n');
  const lfIdx = rawBuf.indexOf('\\n\\n');
  if (crlfIdx !== -1 && (lfIdx === -1 || crlfIdx <= lfIdx)) {
    return {
      headerText: rawBuf.subarray(0, crlfIdx).toString('utf8'),
      bodyBuf: rawBuf.subarray(crlfIdx + 4),
      eol: '\\r\\n',
    };
  }
  if (lfIdx !== -1) {
    return {
      headerText: rawBuf.subarray(0, lfIdx).toString('utf8'),
      bodyBuf: rawBuf.subarray(lfIdx + 2),
      eol: '\\n',
    };
  }
  return {
    headerText: rawBuf.toString('utf8'),
    bodyBuf: Buffer.alloc(0),
    eol: '\\r\\n',
  };
}

function parseHeaders(headerText) {
  const lines = headerText.split(/\\r?\\n/);
  const headers = [];
  for (const line of lines) {
    if ((line.startsWith(' ') || line.startsWith('\\t')) && headers.length > 0) {
      headers[headers.length - 1].raw += '\\r\\n' + line;
      headers[headers.length - 1].value += ' ' + line.trim();
    } else {
      const colonIdx = line.indexOf(':');
      if (colonIdx > 0) {
        const name = line.slice(0, colonIdx).trim();
        const value = line.slice(colonIdx + 1).trim();
        headers.push({ name, lower: name.toLowerCase(), value, raw: line });
      }
    }
  }
  return headers;
}

function formatFromHeader(originalFrom, forwardFrom) {
  const cleaned = (originalFrom || '')
    .replace(/[\\r\\n<>"]/g, ' ')
    .replace(/\\s+/g, ' ')
    .trim();
  if (!cleaned) return \`From: \${forwardFrom}\`;
  const asciiSafe = cleaned.replace(/[^\\x20-\\x7E]/g, '').trim();
  if (!asciiSafe) return \`From: \${forwardFrom}\`;
  const truncated = asciiSafe.length > 100 ? asciiSafe.slice(0, 100).trim() : asciiSafe;
  return \`From: "\${truncated}" <\${forwardFrom}>\`;
}

async function fetchRawEmail(bucket, prefix, messageId) {
  const trimmedPrefix = (prefix || '').trim();
  const candidates = [];
  if (!trimmedPrefix) {
    candidates.push(messageId);
  } else {
    const withSlash = trimmedPrefix.endsWith('/')
      ? \`\${trimmedPrefix}\${messageId}\`
      : \`\${trimmedPrefix}/\${messageId}\`;
    candidates.push(withSlash);
    const direct = \`\${trimmedPrefix}\${messageId}\`;
    if (direct !== withSlash) candidates.push(direct);
  }

  let lastErr;
  for (const key of candidates) {
    try {
      const resp = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      return { rawBuf: await streamToBuffer(resp.Body), key };
    } catch (err) {
      lastErr = err;
      if (err?.name !== 'NoSuchKey' && err?.$metadata?.httpStatusCode !== 404) {
        throw err;
      }
    }
  }
  throw lastErr || new Error(\`Email object \${messageId} not found in s3://\${bucket}\`);
}

export const handler = async (event) => {
  const record = event?.Records?.[0]?.ses;
  if (!record?.mail?.messageId) {
    console.log('No SES record found in event, skipping.');
    return { status: 'skipped' };
  }

  const bucket = process.env.S3_BUCKET;
  const prefix = process.env.S3_PREFIX || '';
  const forwardFrom = (process.env.FORWARD_FROM || '').trim();
  const forwardTo = (process.env.FORWARD_TO || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const subjectPrefix = (process.env.FORWARD_SUBJECT_PREFIX || '').trim();
  const deleteAfterForward = process.env.DELETE_AFTER_FORWARD === 'true';

  if (!bucket || !forwardFrom || forwardTo.length === 0) {
    throw new Error('Missing S3_BUCKET, FORWARD_FROM, or FORWARD_TO configuration.');
  }

  const messageId = record.mail.messageId;
  const { rawBuf, key: s3Key } = await fetchRawEmail(bucket, prefix, messageId);
  const { headerText, bodyBuf, eol } = splitEmail(rawBuf);
  const headers = parseHeaders(headerText);

  if (headers.some((h) => h.lower === 'x-awsmanager-forwarded')) {
    console.log(\`Message \${messageId} already forwarded, skipping to prevent loop.\`);
    return { status: 'loop_prevented' };
  }

  const origFromHeader = headers.find((h) => h.lower === 'from');
  const origFrom = origFromHeader?.value || record.mail.source || '';
  const hasReplyTo = headers.some((h) => h.lower === 'reply-to');
  const hasSubject = headers.some((h) => h.lower === 'subject');

  const outHeaders = [];
  for (const h of headers) {
    if (STRIP_HEADERS.has(h.lower)) continue;
    if (h.lower === 'from') {
      outHeaders.push(formatFromHeader(origFrom, forwardFrom));
      continue;
    }
    if (h.lower === 'subject' && subjectPrefix) {
      const normalizedPrefix = subjectPrefix.endsWith(' ') ? subjectPrefix : \`\${subjectPrefix} \`;
      if (!h.value.startsWith(subjectPrefix)) {
        outHeaders.push(\`Subject: \${normalizedPrefix}\${h.value}\`);
        continue;
      }
    }
    outHeaders.push(h.raw);
  }

  if (!origFromHeader) {
    outHeaders.push(formatFromHeader(origFrom, forwardFrom));
  }
  if (!hasReplyTo && origFrom) {
    outHeaders.push(\`Reply-To: \${origFrom.replace(/[\\r\\n]+/g, ' ').trim()}\`);
  }
  if (!hasSubject && subjectPrefix) {
    outHeaders.push(\`Subject: \${subjectPrefix}\`);
  }

  const originalRecipients = (record.receipt?.recipients || record.mail.destination || [])
    .join(', ')
    .replace(/[\\r\\n]+/g, ' ')
    .trim();
  if (originalRecipients) {
    outHeaders.push(\`X-Original-To: \${originalRecipients}\`);
  }
  outHeaders.push('X-AwsManager-Forwarded: 1');

  const headerBuf = Buffer.from(outHeaders.join('\\r\\n') + eol + eol, 'utf8');
  const rawMessage = Buffer.concat([headerBuf, bodyBuf]);

  await ses.send(
    new SendRawEmailCommand({
      Source: forwardFrom,
      Destinations: forwardTo,
      RawMessage: { Data: rawMessage },
    })
  );

  let deletedFromS3 = false;
  if (deleteAfterForward) {
    await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: s3Key }));
    deletedFromS3 = true;
  }

  console.log(\`Forwarded message \${messageId} to \${forwardTo.join(', ')}\${deletedFromS3 ? \` and deleted s3://\${bucket}/\${s3Key}\` : ''}\`);
  return { status: 'forwarded', messageId, destinations: forwardTo, deletedFromS3 };
};
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

const createLambdaClient = (account) => {
  return new LambdaClient({
    region: account.region || 'us-east-1',
    credentials: buildAccountCredentials(account),
  });
};

const createIamClient = (account) => {
  return new IAMClient({
    region: 'us-east-1',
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

export const validateEmailAddress = (raw, label = 'Email address') => {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    throw new Error(`${label} is required.`);
  }
  if (trimmed.length > 254) {
    throw new Error(`${label} is too long.`);
  }
  if (/[\s<>,;"\r\n]/.test(trimmed)) {
    throw new Error(
      `${label} "${trimmed}" must be a plain email address without spaces or angle brackets.`
    );
  }
  const parts = trimmed.split('@');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error(`${label} "${trimmed}" is not a valid email address.`);
  }
  const domain = parts[1];
  if (
    !domain.includes('.') ||
    domain.startsWith('.') ||
    domain.endsWith('.') ||
    domain.includes('..')
  ) {
    throw new Error(`${label} "${trimmed}" must have a valid domain name.`);
  }
  return trimmed;
};

export const cleanForwardRecipients = (rawList = []) => {
  const out = [];
  const seen = new Set();
  const list = Array.isArray(rawList) ? rawList : [rawList];
  for (const entry of list) {
    for (const part of String(entry || '').split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const valid = validateEmailAddress(trimmed, 'Forward destination email');
      const key = valid.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(valid);
      }
    }
  }
  return out;
};

const validateSubjectPrefix = (raw) => {
  const trimmed = String(raw || '').trim();
  if (/[\r\n]/.test(trimmed)) {
    throw new Error('Forward subject prefix cannot contain newlines.');
  }
  if (trimmed.length > 64) {
    throw new Error('Forward subject prefix must be 64 characters or fewer.');
  }
  return trimmed;
};

export const buildForwarderFunctionName = (ruleSetName, ruleName) => {
  const hash8 = crypto
    .createHash('sha256')
    .update(`${String(ruleSetName || '').trim()}:${String(ruleName || '').trim()}`)
    .digest('hex')
    .slice(0, 8);

  const rawSlug = String(ruleName || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  const maxSlugLen = 64 - SES_FORWARDER_PREFIX.length - 1 - hash8.length;
  let slug = rawSlug.slice(0, maxSlugLen).replace(/-+$/g, '');
  if (!slug) slug = 'rule';
  return `${SES_FORWARDER_PREFIX}${slug}-${hash8}`;
};

export const extractManagedForwarderName = (functionArn) => {
  const trimmed = String(functionArn || '').trim();
  if (!trimmed) return null;
  let name = trimmed;
  const idx = trimmed.indexOf(':function:');
  if (idx >= 0) {
    name = trimmed.slice(idx + ':function:'.length).split(':')[0] || '';
  }
  return name.startsWith(SES_FORWARDER_PREFIX) ? name : null;
};

const crc32Ieee = (buf) => {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (~crc) >>> 0;
};

export const buildSingleFileZip = (filename, content) => {
  const nameBuf = Buffer.from(filename, 'utf8');
  const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
  const crc = crc32Ieee(dataBuf);
  const modTime = 0;
  const modDate = 0x5821; // 2024-01-01

  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(0, 6);
  localHeader.writeUInt16LE(0, 8); // STORE
  localHeader.writeUInt16LE(modTime, 10);
  localHeader.writeUInt16LE(modDate, 12);
  localHeader.writeUInt32LE(crc, 14);
  localHeader.writeUInt32LE(dataBuf.length, 18);
  localHeader.writeUInt32LE(dataBuf.length, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  localHeader.writeUInt16LE(0, 28);

  const cdOffset = localHeader.length + nameBuf.length + dataBuf.length;

  const cdHeader = Buffer.alloc(46);
  cdHeader.writeUInt32LE(0x02014b50, 0);
  cdHeader.writeUInt16LE((3 << 8) | 20, 4); // Unix + ZIP 2.0
  cdHeader.writeUInt16LE(20, 6);
  cdHeader.writeUInt16LE(0, 8);
  cdHeader.writeUInt16LE(0, 10); // STORE
  cdHeader.writeUInt16LE(modTime, 12);
  cdHeader.writeUInt16LE(modDate, 14);
  cdHeader.writeUInt32LE(crc, 16);
  cdHeader.writeUInt32LE(dataBuf.length, 20);
  cdHeader.writeUInt32LE(dataBuf.length, 24);
  cdHeader.writeUInt16LE(nameBuf.length, 28);
  cdHeader.writeUInt16LE(0, 30);
  cdHeader.writeUInt16LE(0, 32);
  cdHeader.writeUInt16LE(0, 34);
  cdHeader.writeUInt16LE(0, 36);
  cdHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38); // -rw-r--r--
  cdHeader.writeUInt32LE(0, 42);

  const cdSize = cdHeader.length + nameBuf.length;

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([localHeader, nameBuf, dataBuf, cdHeader, nameBuf, eocd]);
};

const forwarderRoleName = (region) =>
  `${SES_FORWARDER_ROLE_PREFIX}${String(region || 'us-east-1').trim().toLowerCase()}`.slice(0, 64);

const buildForwarderTrustPolicy = () =>
  JSON.stringify({
    Version: '2012-10-17',
    Statement: [
      {
        Effect: 'Allow',
        Principal: { Service: 'lambda.amazonaws.com' },
        Action: 'sts:AssumeRole',
      },
    ],
  });

const normalizeKmsPolicyResource = (kmsArn) => {
  const trimmed = String(kmsArn || '').trim();
  const idx = trimmed.indexOf(':alias/');
  return idx >= 0 ? `${trimmed.slice(0, idx)}:key/*` : trimmed;
};

export const mergeForwarderRolePolicy = (
  existingPolicyJson,
  region,
  accountId,
  bucketName,
  kmsKeyArn = null,
  allowS3Delete = false
) => {
  const s3Resources = new Set();
  const s3DeleteResources = new Set();
  const kmsResources = new Set();

  if (existingPolicyJson && existingPolicyJson.trim()) {
    try {
      const parsed = JSON.parse(existingPolicyJson);
      const stmts = Array.isArray(parsed.Statement)
        ? parsed.Statement
        : parsed.Statement
          ? [parsed.Statement]
          : [];
      for (const stmt of stmts) {
        const res = Array.isArray(stmt?.Resource)
          ? stmt.Resource
          : stmt?.Resource
            ? [stmt.Resource]
            : [];
        if (stmt?.Sid === 'S3ReadInbound') {
          res.forEach((r) => r && s3Resources.add(String(r).trim()));
        } else if (stmt?.Sid === 'S3DeleteInbound') {
          res.forEach((r) => r && s3DeleteResources.add(String(r).trim()));
        } else if (stmt?.Sid === 'KmsDecryptInbound') {
          res.forEach((r) => r && kmsResources.add(String(r).trim()));
        }
      }
    } catch {
      // Ignore malformed legacy policy and rebuild clean policy
    }
  }

  const bucketArn = `arn:aws:s3:::${String(bucketName || '').trim()}/*`;
  s3Resources.add(bucketArn);
  if (allowS3Delete) {
    s3DeleteResources.add(bucketArn);
  }
  if (kmsKeyArn && String(kmsKeyArn).trim()) {
    kmsResources.add(normalizeKmsPolicyResource(kmsKeyArn));
  }

  const statements = [
    {
      Sid: 'S3ReadInbound',
      Effect: 'Allow',
      Action: ['s3:GetObject'],
      Resource: [...s3Resources].sort(),
    },
    {
      Sid: 'SesSendForwarded',
      Effect: 'Allow',
      Action: ['ses:SendRawEmail'],
      Resource: '*',
    },
    {
      Sid: 'CloudWatchLogs',
      Effect: 'Allow',
      Action: ['logs:CreateLogGroup', 'logs:CreateLogStream', 'logs:PutLogEvents'],
      Resource: [
        `arn:aws:logs:${region}:${accountId}:log-group:/aws/lambda/${SES_FORWARDER_PREFIX}*`,
        `arn:aws:logs:${region}:${accountId}:log-group:/aws/lambda/${SES_FORWARDER_PREFIX}*:*`,
      ],
    },
  ];

  if (s3DeleteResources.size > 0) {
    statements.push({
      Sid: 'S3DeleteInbound',
      Effect: 'Allow',
      Action: ['s3:DeleteObject'],
      Resource: [...s3DeleteResources].sort(),
    });
  }

  if (kmsResources.size > 0) {
    statements.push({
      Sid: 'KmsDecryptInbound',
      Effect: 'Allow',
      Action: ['kms:Decrypt'],
      Resource: [...kmsResources].sort(),
    });
  }

  return JSON.stringify({
    Version: '2012-10-17',
    Statement: statements,
  });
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

const ensureSesForwarderRole = async (
  account,
  region,
  accountId,
  bucketName,
  kmsKeyArn,
  allowS3Delete
) => {
  const iam = createIamClient(account);
  const roleName = forwarderRoleName(region);

  let roleArn = null;
  let freshlyCreated = false;
  try {
    const existing = await iam.send(new GetRoleCommand({ RoleName: roleName }));
    roleArn = existing.Role?.Arn;
  } catch (err) {
    // When a path-scoped role (/ses-forwarder-roles/) does not exist yet, AWS IAM evaluates
    // iam:GetRole against the root path arn:aws:iam::<acct>:role/<name> and returns AccessDenied
    // instead of NoSuchEntity. Fall through to CreateRole (which passes Path) so scoped policies work.
    const msgLower = String(err?.message || '').toLowerCase();
    const mayNeedCreate =
      err?.name === 'NoSuchEntityException' ||
      err?.Code === 'NoSuchEntity' ||
      err?.name === 'AccessDeniedException' ||
      err?.Code === 'AccessDenied' ||
      msgLower.includes('cannot be found') ||
      msgLower.includes('not authorized');
    if (!mayNeedCreate) {
      throw new Error(`Failed to inspect IAM role "${roleName}": ${err.message}`);
    }
    try {
      const created = await iam.send(
        new CreateRoleCommand({
          Path: SES_FORWARDER_ROLE_PATH,
          RoleName: roleName,
          AssumeRolePolicyDocument: buildForwarderTrustPolicy(),
          Description: 'Managed by awsmanager for Amazon SES S3 -> external email forwarding',
          Tags: [{ Key: 'ManagedBy', Value: 'awsmanager' }],
        })
      );
      roleArn = created.Role?.Arn;
      freshlyCreated = true;
    } catch (createErr) {
      throw new Error(
        `Failed to create IAM execution role "${roleName}" under ${SES_FORWARDER_ROLE_PATH}: ${createErr.message}`
      );
    }
  }

  if (!roleArn) {
    throw new Error(`IAM role "${roleName}" returned no ARN.`);
  }

  let existingPolicy = null;
  try {
    const pol = await iam.send(
      new GetRolePolicyCommand({
        RoleName: roleName,
        PolicyName: SES_FORWARDER_POLICY_NAME,
      })
    );
    if (pol.PolicyDocument) {
      existingPolicy = decodeURIComponent(pol.PolicyDocument);
    }
  } catch {
    existingPolicy = null;
  }

  const mergedPolicy = mergeForwarderRolePolicy(
    existingPolicy,
    region,
    accountId,
    bucketName,
    kmsKeyArn,
    allowS3Delete
  );

  try {
    await iam.send(
      new PutRolePolicyCommand({
        RoleName: roleName,
        PolicyName: SES_FORWARDER_POLICY_NAME,
        PolicyDocument: mergedPolicy,
      })
    );
  } catch (err) {
    throw new Error(`Failed to attach inline policy to IAM role "${roleName}": ${err.message}`);
  }

  return { roleArn, freshlyCreated };
};

const waitForLambdaReady = async (lambda, functionName) => {
  for (let i = 0; i < 30; i++) {
    try {
      const cfg = await lambda.send(
        new GetFunctionConfigurationCommand({ FunctionName: functionName })
      );
      if (cfg.State === 'Failed') {
        throw new Error(
          `Lambda forwarder "${functionName}" entered Failed state: ${cfg.StateReason || 'unknown reason'}`
        );
      }
      const isActive = !cfg.State || cfg.State === 'Active';
      const updateDone = cfg.LastUpdateStatus !== 'InProgress';
      if (isActive && updateDone) return;
    } catch (err) {
      if (String(err?.message || '').includes('entered Failed state')) {
        throw err;
      }
    }
    await sleep(1000);
  }
  throw new Error(`Timed out waiting for Lambda forwarder "${functionName}" to become Active.`);
};

const ensureSesForwarderLambda = async ({
  account,
  region,
  accountId,
  ruleSetName,
  ruleName,
  bucketName,
  objectKeyPrefix,
  kmsKeyArn,
  forwardFrom,
  forwardTo,
  subjectPrefix,
  deleteAfterForward,
}) => {
  const { roleArn, freshlyCreated } = await ensureSesForwarderRole(
    account,
    region,
    accountId,
    bucketName,
    kmsKeyArn,
    deleteAfterForward
  );

  const functionName = buildForwarderFunctionName(ruleSetName, ruleName);
  const zipBytes = buildSingleFileZip('index.mjs', SES_FORWARDER_LAMBDA_CODE);
  const localSha256 = crypto.createHash('sha256').update(zipBytes).digest('base64');

  const envVars = {
    S3_BUCKET: bucketName.trim(),
    S3_PREFIX: (objectKeyPrefix || '').trim(),
    FORWARD_FROM: forwardFrom.trim(),
    FORWARD_TO: forwardTo.join(','),
    FORWARD_SUBJECT_PREFIX: (subjectPrefix || '').trim(),
    DELETE_AFTER_FORWARD: deleteAfterForward ? 'true' : 'false',
    MANAGED_BY: 'awsmanager',
    RULE_SET: ruleSetName.trim(),
    RULE_NAME: ruleName.trim(),
  };

  const lambda = createLambdaClient(account);
  let existingCfg = null;
  try {
    existingCfg = await lambda.send(
      new GetFunctionConfigurationCommand({ FunctionName: functionName })
    );
  } catch (err) {
    const isNotFound =
      err?.name === 'ResourceNotFoundException' ||
      String(err?.message || '').toLowerCase().includes('not found');
    if (!isNotFound) {
      throw new Error(`Failed to inspect Lambda forwarder "${functionName}": ${err.message}`);
    }
  }

  let functionArn = null;
  if (existingCfg) {
    if ((existingCfg.CodeSha256 || '') !== localSha256) {
      await waitForLambdaReady(lambda, functionName);
      await lambda.send(
        new UpdateFunctionCodeCommand({
          FunctionName: functionName,
          ZipFile: zipBytes,
        })
      );
      await waitForLambdaReady(lambda, functionName);
    }
    await waitForLambdaReady(lambda, functionName);
    const updated = await lambda.send(
      new UpdateFunctionConfigurationCommand({
        FunctionName: functionName,
        Role: roleArn,
        Handler: SES_FORWARDER_HANDLER,
        Runtime: SES_FORWARDER_RUNTIME,
        Timeout: 30,
        MemorySize: 256,
        Environment: { Variables: envVars },
      })
    );
    await waitForLambdaReady(lambda, functionName);
    functionArn = updated.FunctionArn || existingCfg.FunctionArn;
  } else {
    if (freshlyCreated) {
      await sleep(3000);
    }
    let lastErr = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const created = await lambda.send(
          new CreateFunctionCommand({
            FunctionName: functionName,
            Runtime: SES_FORWARDER_RUNTIME,
            Role: roleArn,
            Handler: SES_FORWARDER_HANDLER,
            Code: { ZipFile: zipBytes },
            Description: `AWS Manager SES email forwarder for ${ruleSetName}/${ruleName}`,
            Timeout: 30,
            MemorySize: 256,
            Environment: { Variables: envVars },
            Tags: { ManagedBy: 'awsmanager' },
          })
        );
        functionArn = created.FunctionArn;
        break;
      } catch (err) {
        const lower = String(err?.message || '').toLowerCase();
        if (
          attempt < 5 &&
          (lower.includes('cannot be assumed') || lower.includes('role defined for the function'))
        ) {
          lastErr = err;
          await sleep(2000);
          continue;
        }
        throw new Error(`Failed to create Lambda forwarder "${functionName}": ${err.message}`);
      }
    }
    if (!functionArn) {
      throw new Error(
        `Failed to create Lambda forwarder "${functionName}" after IAM role propagation retries: ${lastErr?.message || 'unknown error'}`
      );
    }
    await waitForLambdaReady(lambda, functionName);
  }

  try {
    await lambda.send(
      new AddPermissionCommand({
        FunctionName: functionName,
        StatementId: SES_FORWARDER_STATEMENT_ID,
        Action: 'lambda:InvokeFunction',
        Principal: 'ses.amazonaws.com',
        SourceAccount: accountId,
      })
    );
  } catch (err) {
    const alreadyExists =
      err?.name === 'ResourceConflictException' ||
      String(err?.message || '').toLowerCase().includes('already exists');
    if (!alreadyExists) {
      throw new Error(
        `Failed to grant Amazon SES invoke permission on Lambda "${functionName}": ${err.message}`
      );
    }
  }

  return { functionName, functionArn };
};

const deleteManagedForwarderLambdaBestEffort = async (account, functionName) => {
  if (!functionName || !functionName.startsWith(SES_FORWARDER_PREFIX)) return;
  try {
    const lambda = createLambdaClient(account);
    await lambda.send(new DeleteFunctionCommand({ FunctionName: functionName }));
  } catch {
    // Best-effort cleanup
  }
};

const hydrateForwardAction = async (lambda, functionName, functionArn) => {
  try {
    const cfg = await lambda.send(
      new GetFunctionConfigurationCommand({ FunctionName: functionName })
    );
    const vars = cfg.Environment?.Variables || {};
    const forwardTo = String(vars.FORWARD_TO || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const runtime = cfg.Runtime || '';
    return {
      functionName,
      functionArn,
      forwardTo,
      forwardFrom: vars.FORWARD_FROM || '',
      subjectPrefix: vars.FORWARD_SUBJECT_PREFIX || '',
      deleteAfterForward: String(vars.DELETE_AFTER_FORWARD || '').toLowerCase() === 'true',
      runtime,
      runtimeOutdated: isForwarderRuntimeOutdated(runtime),
    };
  } catch {
    return {
      functionName,
      functionArn,
      forwardTo: [],
      forwardFrom: '',
      subjectPrefix: '',
      deleteAfterForward: false,
      runtime: '',
      runtimeOutdated: false,
    };
  }
};

export const upgradeSesForwarderRuntime = async (account, functionName) => {
  const trimmed = String(functionName || '').trim();
  if (!trimmed.startsWith(SES_FORWARDER_PREFIX)) {
    throw new Error(
      `Refusing to modify unmanaged Lambda function "${trimmed}". Only AWS Manager forwarders (${SES_FORWARDER_PREFIX}*) are supported.`
    );
  }
  const lambda = createLambdaClient(account);
  await waitForLambdaReady(lambda, trimmed);
  try {
    await lambda.send(
      new UpdateFunctionConfigurationCommand({
        FunctionName: trimmed,
        Runtime: SES_FORWARDER_RUNTIME,
      })
    );
  } catch (err) {
    throw new Error(
      `Failed to upgrade Lambda forwarder "${trimmed}" runtime to ${SES_FORWARDER_RUNTIME}: ${err.message}`
    );
  }
  await waitForLambdaReady(lambda, trimmed);
  return `Upgraded Lambda forwarder "${trimmed}" runtime to ${SES_FORWARDER_RUNTIME}.`;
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

  const sesRegion = account.region || 'us-east-1';
  const [accountId, bucketRegion] = await Promise.all([
    resolveAccountId(account),
    getBucketRegion(account, trimmedBucket),
  ]);
  let s3Client = createS3Client(account, bucketRegion);
  let createdBucket = false;

  let existingPolicy = null;
  try {
    const resp = await s3Client.send(new GetBucketPolicyCommand({ Bucket: trimmedBucket }));
    existingPolicy = resp.Policy || null;
  } catch (err) {
    const code = err?.name || err?.Code || '';
    const lowerMsg = String(err?.message || '').toLowerCase();
    if (code === 'NoSuchBucketPolicy') {
      existingPolicy = null;
    } else if (
      code === 'NoSuchBucket' ||
      lowerMsg.includes('nosuchbucket') ||
      lowerMsg.includes('bucket does not exist')
    ) {
      try {
        await createBucket(account, { name: trimmedBucket, region: sesRegion });
      } catch (createErr) {
        const cl = String(createErr?.message || '').toLowerCase();
        if (
          cl.includes('bucketalreadyexists') ||
          cl.includes('not available') ||
          cl.includes('already exists')
        ) {
          const suggestion = accountId
            ? `${trimmedBucket}-${accountId}`
            : `${trimmedBucket}-${sesRegion}`;
          throw new Error(
            `S3 bucket "${trimmedBucket}" does not exist in your account and the name is already taken globally in AWS. Try a globally unique name like "${suggestion}".`
          );
        }
        throw new Error(
          `S3 bucket "${trimmedBucket}" did not exist and auto-creation in ${sesRegion} failed: ${createErr.message}`
        );
      }
      createdBucket = true;
      s3Client = createS3Client(account, sesRegion);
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
    return createdBucket
      ? `Created S3 bucket "${trimmedBucket}" in ${sesRegion} and applied AllowSESPuts bucket policy.`
      : `Applied AllowSESPuts bucket policy to S3 bucket "${trimmedBucket}".`;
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

const resolveKmsKeyArn = (input, region, accountId) => {
  const explicitKms = (input.kmsKeyArn || '').trim();
  if (input.encryptMessage || explicitKms) {
    if (explicitKms) return explicitKms;
    if (accountId) return `arn:aws:kms:${region}:${accountId}:alias/aws/ses`;
    throw new Error(
      'Could not determine AWS account ID for default aws/ses KMS key ARN. Provide an explicit KMS Key ARN or disable message encryption.'
    );
  }
  return null;
};

const buildS3Action = (input, kmsKeyArn) => {
  const bucketName = (input.bucketName || '').trim();
  if (!bucketName) {
    throw new Error('S3 bucket name is required for the S3 delivery action.');
  }

  const action = {
    BucketName: bucketName,
  };

  const prefix = (input.objectKeyPrefix || '').trim();
  if (prefix) action.ObjectKeyPrefix = prefix;
  if (kmsKeyArn) action.KmsKeyArn = kmsKeyArn;

  const iamRoleArn = (input.iamRoleArn || '').trim();
  if (iamRoleArn) action.IamRoleArn = iamRoleArn;

  const topicArn = (input.topicArn || '').trim();
  if (topicArn) action.TopicArn = topicArn;

  return { S3Action: action };
};

const parseForwardInput = (input) => {
  if (!input.forwardEnabled) return null;
  const forwardTo = cleanForwardRecipients(input.forwardTo || []);
  if (forwardTo.length === 0) {
    throw new Error('At least one external forward destination email address is required.');
  }
  const forwardFrom = validateEmailAddress(input.forwardFrom || '', 'Verified SES From address');
  const subjectPrefix = validateSubjectPrefix(input.forwardSubjectPrefix);
  return {
    forwardFrom,
    forwardTo,
    subjectPrefix,
    deleteAfterForward: Boolean(input.forwardDeleteFromS3),
  };
};

const extractRuleDto = async (rule, lambda) => {
  let s3Action = null;
  let managedLambda = null;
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
    if (action.LambdaAction) {
      const fnArn = action.LambdaAction.FunctionArn || '';
      const managedName = extractManagedForwarderName(fnArn);
      if (!managedLambda && managedName) {
        managedLambda = { functionName: managedName, functionArn: fnArn };
      } else {
        otherActionTypes.push('LambdaAction');
      }
    }
    if (action.SNSAction) otherActionTypes.push('SNSAction');
    if (action.WorkmailAction) otherActionTypes.push('WorkmailAction');
    if (action.BounceAction) otherActionTypes.push('BounceAction');
    if (action.StopAction) otherActionTypes.push('StopAction');
    if (action.AddHeaderAction) otherActionTypes.push('AddHeaderAction');
    if (action.ConnectAction) otherActionTypes.push('ConnectAction');
  }

  const forwardAction = managedLambda
    ? await hydrateForwardAction(lambda, managedLambda.functionName, managedLambda.functionArn)
    : null;

  return {
    name: rule.Name || '',
    enabled: Boolean(rule.Enabled),
    tlsPolicy: rule.TlsPolicy === 'Require' ? 'Require' : 'Optional',
    scanEnabled: Boolean(rule.ScanEnabled),
    recipients: rule.Recipients || [],
    s3Action,
    forwardAction,
    otherActionTypes,
  };
};

const findManagedForwarderInRule = (rule) => {
  for (const action of rule?.Actions || []) {
    if (action.LambdaAction?.FunctionArn) {
      const name = extractManagedForwarderName(action.LambdaAction.FunctionArn);
      if (name) return name;
    }
  }
  return null;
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
    const lambda = createLambdaClient(account);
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
    const rules = [];
    for (const rule of resp.Rules || []) {
      rules.push(await extractRuleDto(rule, lambda));
    }

    return {
      name,
      createdTimestamp: resp.Metadata?.CreatedTimestamp
        ? resp.Metadata.CreatedTimestamp.toISOString()
        : '-',
      isActive: activeName === name,
      rules,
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
  const cleaned =
    ruleSetName && ruleSetName.trim() ? validateSesName(ruleSetName, 'Rule set name') : undefined;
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
  const client = createSesV1Client(account);
  let managedLambdas = [];
  try {
    const desc = await client.send(new DescribeReceiptRuleSetCommand({ RuleSetName: validName }));
    managedLambdas = (desc.Rules || []).map(findManagedForwarderInRule).filter(Boolean);
  } catch {
    managedLambdas = [];
  }

  try {
    await client.send(new DeleteReceiptRuleSetCommand({ RuleSetName: validName }));
  } catch (err) {
    throw new Error(`Failed to delete SES receipt rule set "${validName}": ${err.message}`);
  }

  for (const fnName of managedLambdas) {
    await deleteManagedForwarderLambdaBestEffort(account, fnName);
  }

  return `Deleted SES receipt rule set "${validName}".`;
};

export const createSesReceiptRule = async (account, ruleSetName, input) => {
  const validSet = validateSesName(ruleSetName, 'Rule set name');
  const validRule = validateSesName(input.name, 'Rule name');
  const bucketName = (input.bucketName || '').trim();
  if (!bucketName) {
    throw new Error('S3 bucket name is required.');
  }
  const forwardCfg = parseForwardInput(input);

  let policyNote = '';
  if (input.ensureBucketPolicy) {
    const msg = await ensureSesS3BucketPolicy(account, bucketName);
    policyNote = ` (${msg})`;
  }

  const region = account.region || 'us-east-1';
  const needAccountId =
    Boolean(forwardCfg) || (Boolean(input.encryptMessage) && !(input.kmsKeyArn || '').trim());
  const accountId = needAccountId ? await resolveAccountId(account) : null;

  const kmsKeyArn = resolveKmsKeyArn(input, region, accountId);
  const actions = [buildS3Action(input, kmsKeyArn)];

  let forwardNote = '';
  if (forwardCfg) {
    if (!accountId) {
      throw new Error(
        'Could not determine AWS account ID (sts:GetCallerIdentity) required to provision Lambda forwarder.'
      );
    }
    const { functionArn } = await ensureSesForwarderLambda({
      account,
      region,
      accountId,
      ruleSetName: validSet,
      ruleName: validRule,
      bucketName,
      objectKeyPrefix: input.objectKeyPrefix || '',
      kmsKeyArn,
      forwardFrom: forwardCfg.forwardFrom,
      forwardTo: forwardCfg.forwardTo,
      subjectPrefix: forwardCfg.subjectPrefix,
      deleteAfterForward: forwardCfg.deleteAfterForward,
    });
    actions.push({
      LambdaAction: {
        FunctionArn: functionArn,
        InvocationType: 'Event',
      },
    });
    forwardNote = ` and forwarding to ${forwardCfg.forwardTo.join(', ')}${forwardCfg.deleteAfterForward ? ' (auto-deleting from S3)' : ''}`;
  }

  const recipients = cleanRecipients(input.recipients);
  const rule = {
    Name: validRule,
    Enabled: Boolean(input.enabled),
    TlsPolicy: String(input.tlsPolicy || '').toLowerCase() === 'require' ? 'Require' : 'Optional',
    ScanEnabled: Boolean(input.scanEnabled),
    ...(recipients.length > 0 ? { Recipients: recipients } : {}),
    Actions: actions,
  };

  const client = createSesV1Client(account);
  const maxAttempts = input.ensureBucketPolicy || forwardCfg ? 6 : 1;
  let lastErr = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      await client.send(
        new CreateReceiptRuleCommand({
          RuleSetName: validSet,
          ...(input.afterRuleName && input.afterRuleName.trim()
            ? { After: input.afterRuleName.trim() }
            : {}),
          Rule: rule,
        })
      );
      return `Created SES receipt rule "${validRule}" delivering to s3://${bucketName}${forwardNote}${policyNote}.`;
    } catch (err) {
      const lower = String(err?.message || '').toLowerCase();
      if (
        attempt + 1 < maxAttempts &&
        (lower.includes('could not write to bucket') ||
          lower.includes('could not invoke') ||
          lower.includes('invalidlambdafunction') ||
          lower.includes('invalid lambda function state') ||
          lower.includes('function state'))
      ) {
        lastErr = err;
        await sleep(2000);
        continue;
      }
      throw new Error(
        appendBucketPolicyHint(`Failed to create receipt rule "${validRule}": ${err.message}`, bucketName)
      );
    }
  }
  throw new Error(
    appendBucketPolicyHint(
      `Failed to create receipt rule "${validRule}": ${lastErr?.message || 'unknown error'}`,
      bucketName
    )
  );
};

export const updateSesReceiptRule = async (account, ruleSetName, input) => {
  const validSet = validateSesName(ruleSetName, 'Rule set name');
  const validRule = validateSesName(input.name, 'Rule name');
  const bucketName = (input.bucketName || '').trim();
  if (!bucketName) {
    throw new Error('S3 bucket name is required.');
  }
  const forwardCfg = parseForwardInput(input);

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

  const previousManagedFn = findManagedForwarderInRule(existingRule);
  const region = account.region || 'us-east-1';
  const needAccountId =
    Boolean(forwardCfg) || (Boolean(input.encryptMessage) && !(input.kmsKeyArn || '').trim());
  const accountId = needAccountId ? await resolveAccountId(account) : null;

  const kmsKeyArn = resolveKmsKeyArn(input, region, accountId);
  const actions = [buildS3Action(input, kmsKeyArn)];

  let forwardNote = '';
  if (forwardCfg) {
    if (!accountId) {
      throw new Error(
        'Could not determine AWS account ID (sts:GetCallerIdentity) required to provision Lambda forwarder.'
      );
    }
    const { functionArn } = await ensureSesForwarderLambda({
      account,
      region,
      accountId,
      ruleSetName: validSet,
      ruleName: validRule,
      bucketName,
      objectKeyPrefix: input.objectKeyPrefix || '',
      kmsKeyArn,
      forwardFrom: forwardCfg.forwardFrom,
      forwardTo: forwardCfg.forwardTo,
      subjectPrefix: forwardCfg.subjectPrefix,
      deleteAfterForward: forwardCfg.deleteAfterForward,
    });
    actions.push({
      LambdaAction: {
        FunctionArn: functionArn,
        InvocationType: 'Event',
      },
    });
    forwardNote = ` + forward -> ${forwardCfg.forwardTo.join(', ')}${forwardCfg.deleteAfterForward ? ' [auto-delete S3]' : ''}`;
  }

  const preservedActions = (existingRule.Actions || []).filter((a) => {
    if (a.S3Action) return false;
    if (a.LambdaAction?.FunctionArn && extractManagedForwarderName(a.LambdaAction.FunctionArn)) {
      return false;
    }
    return true;
  });

  const recipients = cleanRecipients(input.recipients);
  const updatedRule = {
    Name: validRule,
    Enabled: Boolean(input.enabled),
    TlsPolicy: String(input.tlsPolicy || '').toLowerCase() === 'require' ? 'Require' : 'Optional',
    ScanEnabled: Boolean(input.scanEnabled),
    ...(recipients.length > 0 ? { Recipients: recipients } : {}),
    Actions: [...actions, ...preservedActions],
  };

  const maxAttempts = input.ensureBucketPolicy || forwardCfg ? 6 : 1;
  let lastErr = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      await client.send(
        new UpdateReceiptRuleCommand({
          RuleSetName: validSet,
          Rule: updatedRule,
        })
      );
      lastErr = null;
      break;
    } catch (err) {
      const lower = String(err?.message || '').toLowerCase();
      if (
        attempt + 1 < maxAttempts &&
        (lower.includes('could not write to bucket') ||
          lower.includes('could not invoke') ||
          lower.includes('invalidlambdafunction') ||
          lower.includes('invalid lambda function state') ||
          lower.includes('function state'))
      ) {
        lastErr = err;
        await sleep(2000);
        continue;
      }
      throw new Error(
        appendBucketPolicyHint(`Failed to update receipt rule "${validRule}": ${err.message}`, bucketName)
      );
    }
  }
  if (lastErr) {
    throw new Error(
      appendBucketPolicyHint(`Failed to update receipt rule "${validRule}": ${lastErr.message}`, bucketName)
    );
  }

  if (!forwardCfg && previousManagedFn) {
    await deleteManagedForwarderLambdaBestEffort(account, previousManagedFn);
  }

  return `Updated SES receipt rule "${validRule}" (s3://${bucketName}${forwardNote})${policyNote}.`;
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
  const client = createSesV1Client(account);

  let managedFn = null;
  try {
    const desc = await client.send(new DescribeReceiptRuleSetCommand({ RuleSetName: validSet }));
    const existingRule = (desc.Rules || []).find((r) => r.Name === validRule);
    managedFn = findManagedForwarderInRule(existingRule);
  } catch {
    managedFn = null;
  }

  try {
    await client.send(
      new DeleteReceiptRuleCommand({
        RuleSetName: validSet,
        RuleName: validRule,
      })
    );
  } catch (err) {
    throw new Error(`Failed to delete SES receipt rule "${validRule}": ${err.message}`);
  }

  if (managedFn) {
    await deleteManagedForwarderLambdaBestEffort(account, managedFn);
  }

  return `Deleted SES receipt rule "${validRule}".`;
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
