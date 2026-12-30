import crypto from 'crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import React from 'react';
import { test, expect } from '@playwright/test';
import App from '../src/components/App.jsx';
import {
  addAwsProfile,
  encryptProfilesToVault,
  getAuthStatus,
  getAwsProfiles,
  lockAuthSession,
  removeAwsProfile,
  unlockWithPin,
  updateAwsProfile,
  validatePin,
} from '../src/utils/profiles.js';
import {
  renderInkToAnsi,
  screenshotAnsiTerminal,
  stripAnsi,
} from './helpers/tuiRenderer.mjs';
import {
  DUMMY_PROFILES,
  DUMMY_HOSTED_ZONES,
  DUMMY_DNS_RECORDS,
  DUMMY_EC2_INSTANCES,
  DUMMY_ELASTIC_IPS,
  DUMMY_BUCKETS,
  DUMMY_BUCKET_IAM_USERS,
  DUMMY_RECREATED_CREDENTIAL,
  DUMMY_SES_IDENTITIES,
  DUMMY_SES_SENDER_KEYS,
  DUMMY_SES_RULE_SETS,
  DUMMY_SES_RECEIPT_RULES,
  DUMMY_IOT_WEBHOOK_OVERVIEW,
  DUMMY_IOT_DEVICE_KEYS,
  DUMMY_COST_OVERVIEW,
  DUMMY_INVOICES_OVERVIEW,
  DUMMY_DOMAIN_CHECK_RESULT,
  DUMMY_TLD_PRICES,
  DUMMY_REGISTERED_DOMAINS_OVERVIEW,
  DUMMY_NOTIFICATIONS_OVERVIEW,
} from './fixtures/dummyData.mjs';
import {
  expandTextTemplate,
  isAttentionNotification,
} from '../src/services/notificationsService.js';
import {
  normalizeGroupBy,
  recentBillingPeriods,
  resolvePeriodRange,
} from '../src/services/costService.js';
import {
  extractTld,
  normalizeDomainQuery,
  normalizeR53Phone,
  validateContactInput,
} from '../src/services/domainTesterService.js';
import {
  buildIotSubscribePolicy,
  buildPos420IotQrPayload,
  generateWebhookSecret,
  isWildcardIotPolicyDocument,
  validateIotChannelId,
} from '../src/services/iotWebhookService.js';
import {
  buildForwarderFunctionName,
  buildSingleFileZip,
  cleanForwardRecipients,
  extractManagedForwarderName,
  isForwarderRuntimeOutdated,
  mergeForwarderRolePolicy,
  mergeSesBucketPolicy,
  SES_FORWARDER_RUNTIME,
  validateEmailAddress,
  validateSesName,
} from '../src/services/sesReceivingService.js';
import {
  normalizeCaaValue,
  normalizeHttpsValue,
  parseRecordValues,
} from '../src/services/route53Service.js';
import {
  buildDefaultBrowserCorsConfig,
  formatCorsSummary,
  isNoSuchCorsError,
} from '../src/services/s3Service.js';

mkdirSync('docs', { recursive: true });

const BASE_TUI_PROPS = {
  screen: 'resource',
  setScreen: () => {},
  accounts: DUMMY_PROFILES,
  selectedAccount: DUMMY_PROFILES[0],
  setSelectedAccount: () => {},
  hostedZones: DUMMY_HOSTED_ZONES,
  selectedZone: DUMMY_HOSTED_ZONES[0],
  setSelectedZone: () => {},
  records: DUMMY_DNS_RECORDS,
  loading: false,
  error: null,
  showAddRecord: false,
  setShowAddRecord: () => {},
  newRecord: { name: '', value: '', ttl: 300, type: 'A' },
  setNewRecord: () => {},
  addRecord: () => {},
  selectedRecordIndex: 1,
  showDeleteConfirm: false,
  setShowDeleteConfirm: () => {},
  deleteRecord: () => {},
  selectedResource: { id: 'route53', name: 'Route53 DNS' },
  setSelectedResource: () => {},
  securityGroups: [],
  selectedGroup: null,
  setSelectedGroup: () => {},
  rules: [],
  showAddRule: false,
  setShowAddRule: () => {},
  ruleData: {},
  setRuleData: () => {},
  addRule: () => {},
  selectedRuleIndex: 0,
  deleteRule: () => {},
  selectedAccountIndex: 0,
  accountFormMode: null,
  editingProfile: null,
  accountFormData: {},
  setAccountFormData: () => {},
  saveAccount: () => {},
  cancelAccountForm: () => {},
  statusMessage: null,
  buckets: DUMMY_BUCKETS,
  selectedBucket: DUMMY_BUCKETS[0],
  selectedBucketIndex: 0,
  showAddBucket: false,
  setShowAddBucket: () => {},
  bucketFormData: {},
  setBucketFormData: () => {},
  addBucket: () => {},
  createdIamResult: null,
  dismissCreatedIamResult: () => {},
  bucketPrefix: '',
  objects: [],
  selectedObjectIndex: 0,
  objectFormMode: null,
  objectFormData: {},
  setObjectFormData: () => {},
  submitObjectForm: () => {},
  cancelObjectForm: () => {},
  bucketRegion: 'eu-central-1',
  bucketKeys: DUMMY_BUCKET_IAM_USERS.map((u) => ({
    ...u,
    createdAt: u.createdAt.slice(0, 16).replace('T', ' '),
    lastUsedAt:
      u.lastUsedAt && u.lastUsedAt !== 'Never'
        ? u.lastUsedAt.slice(0, 16).replace('T', ' ')
        : 'Never',
    accessKeys: u.accessKeys.map((k) => ({
      ...k,
      createDate: k.createDate.slice(0, 16).replace('T', ' '),
      lastUsedDate:
        k.lastUsedDate && k.lastUsedDate !== 'Never'
          ? k.lastUsedDate.slice(0, 16).replace('T', ' ')
          : 'Never',
    })),
  })),
  selectedKeyIndex: 0,
  addKeyRole: null,
  addKeyUserName: '',
  setAddKeyUserName: () => {},
  submitAddBucketKey: () => {},
  cancelAddBucketKey: () => {},
  keyConfirmAction: null,
  sesIdentities: DUMMY_SES_IDENTITIES,
  selectedSesIndex: 0,
  showAddSesIdentity: false,
  setShowAddSesIdentity: () => {},
  sesIdentityInput: '',
  setSesIdentityInput: () => {},
  addSesIdentity: () => {},
  selectedSesIdentity: DUMMY_SES_IDENTITIES[3],
  sesSenderKeys: DUMMY_SES_SENDER_KEYS,
  selectedSesKeyIndex: 0,
  showAddSesKey: false,
  sesKeyUserName: '',
  setSesKeyUserName: () => {},
  submitAddSesKey: () => {},
  cancelAddSesKey: () => {},
  sesKeyConfirmAction: null,
  createdSesKeyResult: null,
  dismissCreatedSesKeyResult: () => {},
  openSmtpTesterWithCred: () => {},
  showSmtpTestForm: false,
  smtpTestFormData: {},
  setSmtpTestFormData: () => {},
  submitSmtpTest: () => {},
  cancelSmtpTest: () => {},
  ec2Instances: DUMMY_EC2_INSTANCES,
  elasticIps: DUMMY_ELASTIC_IPS,
  selectedEc2Index: 0,
  showEc2DetailsModal: false,
  setShowEc2DetailsModal: () => {},
  showAllocateEipModal: false,
  setShowAllocateEipModal: () => {},
  newEipName: '',
  setNewEipName: () => {},
  submitAllocateEip: () => {},
  showAssociateEipModal: false,
  setShowAssociateEipModal: () => {},
  associateInstanceIdx: 0,
  setAssociateInstanceIdx: () => {},
  submitAssociateEip: () => {},
  showPtrEipModal: false,
  setShowPtrEipModal: () => {},
  eipPtrInput: '',
  setEipPtrInput: () => {},
  submitEditEipPtr: () => {},
  ec2ConfirmAction: null,
};

test('TUI: Route53 DNS Records screenshot', async ({ page }) => {
  const ansi = await renderInkToAnsi(
    <App
      {...BASE_TUI_PROPS}
      screen="records"
      selectedResource={{ id: 'route53', name: 'Route53 DNS' }}
    />,
    { columns: 104, rows: 28 }
  );

  const plain = stripAnsi(ansi);
  expect(plain).toContain('Route53 DNS Record Manager');
  expect(plain).toContain('example.com.');
  expect(plain).toContain('203.0.113.10');
  expect(plain).toContain('CAA');
  expect(plain).toContain('0 issue "letsencrypt.org"');
  expect(plain).toContain('HTTPS');
  expect(plain).toContain('1 . alpn="h3,h2"');
  expect(plain).toContain('a/A/c/C/h/m/t/n');

  await screenshotAnsiTerminal(
    page,
    ansi,
    'docs/tui-route53.png',
    'awsmanager — Route53 DNS Records'
  );

  // Verify CAA & HTTPS normalization, validation, and Add Record TUI forms
  expect(normalizeCaaValue('0 issue "letsencrypt.org"')).toBe('0 issue "letsencrypt.org"');
  expect(normalizeCaaValue('0 issue letsencrypt.org')).toBe('0 issue "letsencrypt.org"');
  expect(normalizeCaaValue('0 ISSUEWILD ;')).toBe('0 issuewild ";"');
  expect(() => normalizeCaaValue('256 issue "x"')).toThrow();
  expect(() => normalizeCaaValue('0 bad-tag "x"')).toThrow();
  expect(parseRecordValues('CAA', '0 issue "amazon.com"\n0 issuewild ;')).toEqual([
    '0 issue "amazon.com"',
    '0 issuewild ";"',
  ]);

  expect(normalizeHttpsValue('1 . alpn="h3,h2"')).toBe('1 . alpn="h3,h2"');
  expect(normalizeHttpsValue('  1   .   alpn="h3,h2" ipv4hint="203.0.113.10" ')).toBe(
    '1 . alpn="h3,h2" ipv4hint="203.0.113.10"'
  );
  expect(normalizeHttpsValue('0 target.example.com.')).toBe('0 target.example.com.');
  expect(() => normalizeHttpsValue('65536 . alpn="h3"')).toThrow();
  expect(() => normalizeHttpsValue('0 . alpn="h3,h2"')).toThrow();
  expect(parseRecordValues('HTTPS', '1 . alpn="h3,h2"\n10 . alpn="h2"')).toEqual([
    '1 . alpn="h3,h2"',
    '10 . alpn="h2"',
  ]);

  const addCaaAnsi = await renderInkToAnsi(
    <App
      {...BASE_TUI_PROPS}
      screen="records"
      selectedResource={{ id: 'route53', name: 'Route53 DNS' }}
      showAddRecord={true}
      newRecord={{ name: '@', value: '', ttl: 300, type: 'CAA' }}
    />,
    { columns: 104, rows: 20 }
  );
  const addCaaPlain = stripAnsi(addCaaAnsi);
  expect(addCaaPlain).toContain('Add CAA Record');
  expect(addCaaPlain).toContain('Format: <flags> <tag> "<value>"');

  const addHttpsAnsi = await renderInkToAnsi(
    <App
      {...BASE_TUI_PROPS}
      screen="records"
      selectedResource={{ id: 'route53', name: 'Route53 DNS' }}
      showAddRecord={true}
      newRecord={{ name: '@', value: '', ttl: 300, type: 'HTTPS' }}
    />,
    { columns: 104, rows: 20 }
  );
  const addHttpsPlain = stripAnsi(addHttpsAnsi);
  expect(addHttpsPlain).toContain('Add HTTPS Record');
  expect(addHttpsPlain).toContain('Format: <priority> <target> [params]');
});

test('TUI: EC2 Instances & Elastic IPs (State, IPs, Reboot Lock & EIPs) screenshot', async ({
  page,
}) => {
  const ansi = await renderInkToAnsi(
    <App
      {...BASE_TUI_PROPS}
      screen="ec2-instances"
      selectedResource={{ id: 'ec2-instances', name: 'EC2 Instances & Elastic IPs' }}
      selectedEc2Index={0}
    />,
    { columns: 126, rows: 26 }
  );

  const plain = stripAnsi(ansi);
  expect(plain).toContain('EC2 Instances & Elastic IPs Manager');
  expect(plain).toContain('Running: 3');
  expect(plain).toContain('Stopped: 1');
  expect(plain).toContain('Reboot Locked: 2');
  expect(plain).toContain('prod-web-01');
  expect(plain).toContain('3.120.45.10 [EIP]');
  expect(plain).toContain('[LOCKED]');
  expect(plain).toContain('spare-failover-eip');
  expect(plain).toContain('52.59.210.77');
  expect(plain).toContain('UNASSOCIATED');
  expect(plain).toContain('mail.example.com.');

  await screenshotAnsiTerminal(
    page,
    ansi,
    'docs/tui-ec2-instances.png',
    'awsmanager — EC2 Instances & Elastic IPs'
  );
});

test('TUI: S3 Bucket IAM Keys (Write 1/1 + multiple Read keys) screenshot', async ({ page }) => {
  const ansi = await renderInkToAnsi(
    <App
      {...BASE_TUI_PROPS}
      screen="s3-keys"
      selectedResource={{ id: 's3', name: 'S3 Buckets' }}
      selectedKeyIndex={0}
    />,
    { columns: 108, rows: 26 }
  );

  const plain = stripAnsi(ansi);
  expect(plain).toContain('S3 Bucket Manager');
  expect(plain).toContain('Write (Put-Only): 1/1');
  expect(plain).toContain('Read (Read-Only): 3');
  expect(plain).toContain('acme-backups-prod-put');
  expect(plain).toContain('audit-reader-eu');

  await screenshotAnsiTerminal(
    page,
    ansi,
    'docs/tui-s3-keys.png',
    'awsmanager — S3 Bucket IAM Keys'
  );

  // Verify S3 CORS config builder, summary formatting, error detection, and TUI bucket CORS display
  const corsCfg = buildDefaultBrowserCorsConfig();
  expect(corsCfg.CORSRules).toEqual([
    {
      AllowedOrigins: ['*'],
      AllowedMethods: ['GET'],
      ExposeHeaders: ['x-amz-bucket-region'],
    },
  ]);
  expect(formatCorsSummary(corsCfg.CORSRules)).toBe('GET · *');
  expect(
    formatCorsSummary([
      { AllowedOrigins: ['https://a.example.com', 'https://b.example.com'], AllowedMethods: ['GET', 'HEAD'] },
      { AllowedOrigins: ['*'], AllowedMethods: ['PUT'] },
    ])
  ).toBe('GET, HEAD · https://a.example.com (+1) (+1 rules)');
  expect(isNoSuchCorsError({ name: 'NoSuchCORSConfiguration' })).toBe(true);
  expect(isNoSuchCorsError({ message: 'The CORS configuration does not exist' })).toBe(true);
  expect(isNoSuchCorsError({ name: 'AccessDenied', message: 'Access Denied' })).toBe(false);

  const bucketsAnsi = await renderInkToAnsi(
    <App
      {...BASE_TUI_PROPS}
      screen="s3-buckets"
      selectedResource={{ id: 's3', name: 'S3 Buckets' }}
      selectedBucketIndex={0}
    />,
    { columns: 108, rows: 18 }
  );
  const bucketsPlain = stripAnsi(bucketsAnsi);
  expect(bucketsPlain).toContain('CORS');
  expect(bucketsPlain).toContain('ON (GET · *)');
  expect(bucketsPlain).toContain('OFF');
  expect(bucketsPlain).toContain('c to toggle CORS');

  const addBucketAnsi = await renderInkToAnsi(
    <App
      {...BASE_TUI_PROPS}
      screen="s3-buckets"
      selectedResource={{ id: 's3', name: 'S3 Buckets' }}
      showAddBucket={true}
      bucketFormData={{ name: 'new-web-bucket', region: 'eu-central-1', iamAccess: 'read-only', enableCors: true }}
    />,
    { columns: 108, rows: 18 }
  );
  const addBucketPlain = stripAnsi(addBucketAnsi);
  expect(addBucketPlain).toContain('Browser CORS:');
  expect(addBucketPlain).toContain('On (GET · * · ExposeHeaders: x-amz-bucket-region)');
});

test('TUI: Recreated IAM Key with terminal QR code screenshot', async ({ page }) => {
  const ansi = await renderInkToAnsi(
    <App
      {...BASE_TUI_PROPS}
      screen="s3-keys"
      selectedResource={{ id: 's3', name: 'S3 Buckets' }}
      createdIamResult={{
        bucketName: 'acme-backups-prod',
        region: 'eu-central-1',
        users: [DUMMY_RECREATED_CREDENTIAL],
        isScopedIamUsers: true,
        title: 'IAM key recreated for "acme-backups-prod-put" (acme-backups-prod)',
      }}
    />,
    { columns: 112, rows: 44 }
  );

  const plain = stripAnsi(ansi);
  expect(plain).toContain('AKIAWRITE9999ROTATED');
  expect(plain).toContain('Save these credentials now');

  await screenshotAnsiTerminal(
    page,
    ansi,
    'docs/tui-s3-qr.png',
    'awsmanager — Recreated IAM Key & QR Code'
  );
});

test('TUI: Amazon SES Identities (Domains & Email Addresses) screenshot', async ({ page }) => {
  const ansi = await renderInkToAnsi(
    <App
      {...BASE_TUI_PROPS}
      screen="ses-identities"
      selectedResource={{ id: 'ses', name: 'Amazon SES' }}
      selectedSesIndex={0}
    />,
    { columns: 108, rows: 26 }
  );

  const plain = stripAnsi(ansi);
  expect(plain).toContain('Amazon SES Identity Manager');
  expect(plain).toContain('Domains: 3');
  expect(plain).toContain('Email Addresses: 3');
  expect(plain).toContain('alerts@example.com');
  expect(plain).toContain('Action required');
  expect(plain).toContain('dev-team@staging.example.com');
  expect(plain).toContain('resend');
  expect(plain).toContain('publish MX');

  await screenshotAnsiTerminal(
    page,
    ansi,
    'docs/tui-ses.png',
    'awsmanager — Amazon SES Identities'
  );
});

test('TUI: Amazon SES SMTP Sender Keys (AmazonSesSendingAccess) screen', async () => {
  const ansi = await renderInkToAnsi(
    <App
      {...BASE_TUI_PROPS}
      screen="ses-keys"
      selectedResource={{ id: 'ses', name: 'Amazon SES' }}
      selectedSesIdentity={DUMMY_SES_IDENTITIES[3]}
      sesSenderKeys={DUMMY_SES_SENDER_KEYS}
      selectedSesKeyIndex={0}
    />,
    { columns: 108, rows: 24 }
  );

  const plain = stripAnsi(ansi);
  expect(plain).toContain('SMTP Sender Keys for alerts@example.com');
  expect(plain).toContain('AmazonSesSendingAccess');
  expect(plain).toContain('ses-alerts-example-com');
  expect(plain).toContain('ses-alerts-ci-notifier');
  expect(plain).toContain('AKIASMTPSENDER01EXMP');
  expect(plain).toContain('test SMTP send');

  const qrAnsi = await renderInkToAnsi(
    <App
      {...BASE_TUI_PROPS}
      screen="ses-keys"
      selectedResource={{ id: 'ses', name: 'Amazon SES' }}
      selectedSesIdentity={DUMMY_SES_IDENTITIES[3]}
      sesSenderKeys={DUMMY_SES_SENDER_KEYS}
      createdSesKeyResult={{
        identityName: 'alerts@example.com',
        userName: 'ses-alerts-example-com',
        region: 'eu-central-1',
        smtpHost: 'email-smtp.eu-central-1.amazonaws.com',
        smtpPort: 587,
        smtpUsername: 'AKIASMTPSENDER01EXMP',
        smtpPassword: 'BNExampleSigV4DerivedSmtpPassword000000000000=',
      }}
    />,
    { columns: 108, rows: 48 }
  );
  const qrPlain = stripAnsi(qrAnsi);
  expect(qrPlain).toContain('SMTP Sender Key Ready — alerts@example.com');
  expect(qrPlain).toContain('pos420settings');
  expect(qrPlain).toContain('backupemailreceiver');
  expect(qrPlain).toContain('reconciliationemailreceiver');
  expect(qrPlain).toContain('█');
});

test('TUI: Amazon SES Email Receiving (Receipt Rule Sets & S3 Rules) screenshot', async ({
  page,
}) => {
  expect(validateSesName('amygdalaai.com', 'Rule name')).toBe('amygdalaai.com');
  expect(validateSesName('stdweed2b', 'Rule set name')).toBe('stdweed2b');
  expect(() => validateSesName('', 'Rule name')).toThrow();
  expect(() => validateSesName('-bad', 'Rule name')).toThrow();
  expect(() => validateSesName('bad.', 'Rule name')).toThrow();
  expect(() => validateSesName('a'.repeat(65), 'Rule name')).toThrow();

  const firstMerge = mergeSesBucketPolicy(null, 'acme-inbound-mail', '123456789012');
  expect(firstMerge.changed).toBe(true);
  const parsedFirst = JSON.parse(firstMerge.policyJson);
  expect(parsedFirst.Statement).toHaveLength(1);
  expect(parsedFirst.Statement[0].Sid).toBe('AllowSESPuts');
  expect(parsedFirst.Statement[0].Condition.StringEquals['AWS:SourceAccount']).toBe('123456789012');

  const secondMerge = mergeSesBucketPolicy(
    firstMerge.policyJson,
    'acme-inbound-mail',
    '123456789012'
  );
  expect(secondMerge.changed).toBe(false);

  const existingPolicy = JSON.stringify({
    Version: '2012-10-17',
    Statement: [
      {
        Sid: 'KeepMe',
        Effect: 'Allow',
        Principal: { AWS: 'arn:aws:iam::123456789012:root' },
        Action: 's3:GetObject',
        Resource: 'arn:aws:s3:::acme-inbound-mail/*',
      },
    ],
  });
  const thirdMerge = mergeSesBucketPolicy(existingPolicy, 'acme-inbound-mail', '123456789012');
  expect(thirdMerge.changed).toBe(true);
  expect(JSON.parse(thirdMerge.policyJson).Statement).toHaveLength(2);

  // Verify Lambda forwarder naming, email validation, ZIP packaging, and role policy merging
  const fnName = buildForwarderFunctionName('stdweed2b', 'amygdalaai.com');
  expect(fnName.startsWith('awsmanager-ses-fwd-')).toBe(true);
  expect(fnName.length).toBeLessThanOrEqual(64);
  expect(fnName).toBe(buildForwarderFunctionName('stdweed2b', 'amygdalaai.com'));
  expect(fnName).not.toBe(buildForwarderFunctionName('other-set', 'amygdalaai.com'));
  expect(
    extractManagedForwarderName(`arn:aws:lambda:eu-central-1:123456789012:function:${fnName}`)
  ).toBe(fnName);
  expect(
    extractManagedForwarderName('arn:aws:lambda:eu-central-1:123456789012:function:my-custom-fn')
  ).toBeNull();

  expect(validateEmailAddress('  ops@gmail.com ', 'Forward')).toBe('ops@gmail.com');
  expect(() => validateEmailAddress('bad-email', 'Forward')).toThrow();
  expect(() => validateEmailAddress('a <b@c.com>', 'Forward')).toThrow();
  expect(cleanForwardRecipients(['ops@gmail.com, TEAM@outlook.com', 'team@outlook.com'])).toEqual([
    'ops@gmail.com',
    'TEAM@outlook.com',
  ]);

  const zipBuf = buildSingleFileZip('index.mjs', 'export const handler = async () => ({});');
  expect(zipBuf.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  expect(zipBuf.subarray(zipBuf.length - 22, zipBuf.length - 18)).toEqual(
    Buffer.from([0x50, 0x4b, 0x05, 0x06])
  );

  const rolePol1 = mergeForwarderRolePolicy(
    null,
    'eu-central-1',
    '123456789012',
    'acme-inbound-mail',
    'arn:aws:kms:eu-central-1:123456789012:alias/aws/ses',
    false
  );
  const parsedRole1 = JSON.parse(rolePol1);
  expect(parsedRole1.Statement).toHaveLength(4);
  expect(parsedRole1.Statement[0].Resource).toEqual(['arn:aws:s3:::acme-inbound-mail/*']);
  expect(parsedRole1.Statement[3].Resource).toEqual([
    'arn:aws:kms:eu-central-1:123456789012:key/*',
  ]);
  const rolePol2 = mergeForwarderRolePolicy(
    rolePol1,
    'eu-central-1',
    '123456789012',
    'acme-backups-prod',
    null,
    true
  );
  const parsedRole2 = JSON.parse(rolePol2);
  expect(parsedRole2.Statement).toHaveLength(5);
  expect(parsedRole2.Statement[0].Resource).toEqual([
    'arn:aws:s3:::acme-backups-prod/*',
    'arn:aws:s3:::acme-inbound-mail/*',
  ]);
  expect(parsedRole2.Statement[3].Sid).toBe('S3DeleteInbound');
  expect(parsedRole2.Statement[3].Action).toEqual(['s3:DeleteObject']);
  expect(parsedRole2.Statement[3].Resource).toEqual(['arn:aws:s3:::acme-backups-prod/*']);

  // Verify SES forwarder runtime bumped to nodejs26.x and outdated detection
  expect(SES_FORWARDER_RUNTIME).toBe('nodejs26.x');
  expect(isForwarderRuntimeOutdated('nodejs20.x')).toBe(true);
  expect(isForwarderRuntimeOutdated('nodejs22.x')).toBe(true);
  expect(isForwarderRuntimeOutdated('nodejs24.x')).toBe(true);
  expect(isForwarderRuntimeOutdated('nodejs26.x')).toBe(false);
  expect(isForwarderRuntimeOutdated('nodejs28.x')).toBe(false);
  expect(isForwarderRuntimeOutdated('')).toBe(false);

  const ansi = await renderInkToAnsi(
    <App
      {...BASE_TUI_PROPS}
      screen="ses-receiving"
      selectedResource={{ id: 'ses', name: 'Amazon SES' }}
      sesRuleSets={DUMMY_SES_RULE_SETS}
      selectedSesRuleSet={DUMMY_SES_RULE_SETS[0]}
      sesReceiptRules={DUMMY_SES_RECEIPT_RULES}
      selectedReceivingIndex={0}
    />,
    { columns: 118, rows: 22 }
  );

  const plain = stripAnsi(ansi);
  expect(plain).toContain('Rule Set: stdweed2b');
  expect(plain).toContain('[ACTIVE]');
  expect(plain).toContain('amygdalaai.com');
  expect(plain).toContain('acme-inbound-mail/amygdalaai.com/');
  expect(plain).toContain('mail.example.com');
  expect(plain).toContain('[KMS]');
  expect(plain).toContain('S3 / Forward Destination');
  expect(plain).toContain('Forward → founder@gmail.com');
  expect(plain).toContain('(from alerts@example.com)');
  expect(plain).toContain('[auto-del S3]');
  expect(plain).toContain('nodejs22.x');
  expect(plain).toContain('nodejs26.x');

  await screenshotAnsiTerminal(
    page,
    ansi,
    'docs/tui-ses-receiving.png',
    'awsmanager — Amazon SES Email Receiving'
  );
});

test('TUI & Vault: 6-digit PIN encryption, salted PIN hash verification, and PIN prompt screens', async () => {
  const tempVaultDir = mkdtempSync(join(tmpdir(), 'awsmanager-pin-test-'));
  try {
    lockAuthSession(tempVaultDir);
    const initialStatus = getAuthStatus(tempVaultDir);
    expect(initialStatus.hasPin).toBe(false);
    expect(initialStatus.unlocked).toBe(true);

    expect(() => validatePin('12345')).toThrow('PIN must be exactly 6 digits');
    expect(() => validatePin('12345a')).toThrow('PIN must be exactly 6 digits');
    expect(validatePin('482910')).toBe('482910');

    // First account creation requires a 6-digit PIN
    expect(() =>
      addAwsProfile(
        {
          profile: 'prod-aws',
          region: 'eu-central-1',
          accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
          secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
        },
        tempVaultDir
      )
    ).toThrow('6-digit PIN is required');

    // Create first account with 6-digit PIN
    const profiles = addAwsProfile(
      {
        profile: 'prod-aws',
        region: 'eu-central-1',
        accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
        secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
        pin: '482910',
      },
      tempVaultDir
    );
    expect(profiles).toHaveLength(1);
    expect(profiles[0].profile).toBe('prod-aws');

    // Verify encrypted vault on disk has salt & pinHash and zero plaintext credentials
    const rawVaultJson = readFileSync(join(tempVaultDir, 'auth.enc.json'), 'utf8');
    const parsedVault = JSON.parse(rawVaultJson);
    expect(parsedVault.kdf).toBe('pbkdf2-hmac-sha256');
    expect(parsedVault.salt).toBeTruthy();
    expect(parsedVault.pinHash).toBeTruthy();
    expect(parsedVault.ciphertext).toBeTruthy();
    expect(rawVaultJson).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(rawVaultJson).not.toContain('wJalrXUtnFEMI');
    expect(rawVaultJson).not.toContain('482910');

    // Simulate app relaunch -> vault is locked and asks for PIN
    const relaunchStatus = lockAuthSession(tempVaultDir);
    expect(relaunchStatus.hasPin).toBe(true);
    expect(relaunchStatus.unlocked).toBe(false);
    expect(getAwsProfiles(tempVaultDir)).toHaveLength(0);

    // Wrong PIN fails salted PIN hash verification
    expect(() => unlockWithPin('000000', tempVaultDir)).toThrow(
      'Incorrect 6-digit PIN. Salted PIN hash verification failed.'
    );

    // Correct PIN passes salted PIN hash check and decrypts profiles
    const unlocked = unlockWithPin('482910', tempVaultDir);
    expect(unlocked).toHaveLength(1);
    expect(unlocked[0].accessKeyId).toBe('AKIAIOSFODNN7EXAMPLE');

    // Update and remove profile in encrypted vault
    const updated = updateAwsProfile(
      'prod-aws',
      {
        profile: 'prod-aws',
        region: 'us-west-2',
        accessKeyId: 'AKIAROTATED000000001',
      },
      tempVaultDir
    );
    expect(updated[0].region).toBe('us-west-2');
    expect(updated[0].accessKeyId).toBe('AKIAROTATED000000001');

    const afterRemove = removeAwsProfile('prod-aws', tempVaultDir);
    expect(afterRemove).toHaveLength(0);
    expect(getAuthStatus(tempVaultDir).hasPin).toBe(false);
  } finally {
    rmSync(tempVaultDir, { recursive: true, force: true });
  }

  // Verify TUI launch PIN unlock screen and first-account PIN setup screen render cleanly
  const unlockAnsi = await renderInkToAnsi(
    <App
      {...BASE_TUI_PROPS}
      screen="pin-unlock"
      authStatus={{
        hasPin: true,
        unlocked: false,
        vaultPath: '~/.awsmanager/auth.enc.json',
        saltPreview: 'a9f3c18b...',
        pinHashPreview: '7e4d20b8f12c...',
      }}
      pinUnlockInput="482"
    />,
    { columns: 100, rows: 16 }
  );
  const unlockPlain = stripAnsi(unlockAnsi);
  expect(unlockPlain).toContain('Unlock PIN-Encrypted Auth Vault');
  expect(unlockPlain).toContain('7e4d20b8f12c...');

  const setupAnsi = await renderInkToAnsi(
    <App
      {...BASE_TUI_PROPS}
      screen="manage-accounts"
      accounts={[]}
      showPinSetupModal={true}
      pinSetupInput="482910"
      pinSetupConfirmInput="482910"
    />,
    { columns: 100, rows: 18 }
  );
  const setupPlain = stripAnsi(setupAnsi);
  expect(setupPlain).toContain('Set 6-Digit Encryption PIN (First Account Setup)');

  // Verify TUI root resource screen renders "AWS Manager" branding
  const homeAnsi = await renderInkToAnsi(
    <App {...BASE_TUI_PROPS} screen="resource" selectedResource={null} />,
    { columns: 100, rows: 18 }
  );
  expect(stripAnsi(homeAnsi)).toContain('AWS Manager');

  // Verify legacy aws-domain-manager vault decrypts and auto-migrates to awsmanager crypto prefix
  const tempLegacyDir = mkdtempSync(join(tmpdir(), 'awsmanager-legacy-pin-test-'));
  try {
    lockAuthSession(tempLegacyDir);
    const legacyVault = encryptProfilesToVault(
      [
        {
          profile: 'legacy-prod',
          region: 'eu-central-1',
          accessKeyId: 'AKIALEGACY000000001',
          secretAccessKey: 'legacySecretKeyExample0000000000000001',
          sessionToken: '',
        },
      ],
      '482910',
      null,
      'aws-domain-manager'
    );
    writeFileSync(join(tempLegacyDir, 'auth.enc.json'), `${JSON.stringify(legacyVault, null, 2)}\n`, 'utf8');

    const migratedProfiles = unlockWithPin('482910', tempLegacyDir);
    expect(migratedProfiles).toHaveLength(1);
    expect(migratedProfiles[0].profile).toBe('legacy-prod');
    expect(migratedProfiles[0].accessKeyId).toBe('AKIALEGACY000000001');

    const migratedRaw = readFileSync(join(tempLegacyDir, 'auth.enc.json'), 'utf8');
    const migratedVault = JSON.parse(migratedRaw);
    const saltBuf = Buffer.from(migratedVault.salt, 'base64');
    const masterKey = crypto.pbkdf2Sync(Buffer.from('482910', 'utf8'), saltBuf, migratedVault.iterations, 32, 'sha256');
    const expectedCurrentHash = crypto
      .createHmac('sha256', masterKey)
      .update(Buffer.from('awsmanager:pin-hash:v1:', 'utf8'))
      .update(saltBuf)
      .digest('base64');
    expect(migratedVault.pinHash).toBe(expectedCurrentHash);
    expect(migratedVault.pinHash).not.toBe(legacyVault.pinHash);
  } finally {
    rmSync(tempLegacyDir, { recursive: true, force: true });
  }

  // Verify IoT Webhooks pure policy/validation helpers and TUI screens
  expect(validateIotChannelId('Berlin-Mitte')).toBe('berlin-mitte');
  expect(() => validateIotChannelId('-bad-')).toThrow();
  const generatedSecret = generateWebhookSecret();
  expect(generatedSecret).toMatch(/^wh_[a-f0-9]{48}$/);
  expect(
    isWildcardIotPolicyDocument('{"Statement":[{"Effect":"Allow","Action":"*","Resource":"*"}]}')
  ).toBe(true);
  const subPolicy = buildIotSubscribePolicy('eu-central-1', '419642057465', 'berlin-mitte');
  expect(JSON.stringify(subPolicy)).toContain('client/pos-berlin-mitte-*');
  expect(JSON.stringify(subPolicy)).toContain('topic/pos420/webhooks/berlin-mitte');
  expect(JSON.stringify(subPolicy)).not.toContain('iot:Publish');

  const qrObj = buildPos420IotQrPayload({
    webhookUrl: 'https://api.example/v1/hooks/berlin-mitte/wh_abc',
    iotEndpoint: 'a1xi3dcb2q0mbz-ats.iot.eu-central-1.amazonaws.com',
    region: 'eu-central-1',
    iotTopic: 'pos420/webhooks/berlin-mitte',
    clientPrefix: 'pos-berlin-mitte',
    accessKeyId: 'AKIAEXAMPLE',
    secretAccessKey: 'SECRETEXAMPLE',
  });
  expect(qrObj.pos420settings).toBe(1);
  expect(qrObj.sumupiottopic).toBe('pos420/webhooks/berlin-mitte');
});

test('TUI: IoT Webhooks (Zero-Lambda APIGW -> AWS IoT Core WSS) & POS keys screenshot', async ({
  page,
}) => {
  const iotAnsi = await renderInkToAnsi(
    <App
      {...BASE_TUI_PROPS}
      screen="iot-webhooks"
      selectedResource={{ id: 'iot-webhooks', label: 'IoT Webhooks' }}
      iotOverview={DUMMY_IOT_WEBHOOK_OVERVIEW}
      selectedIotChannelIndex={0}
    />,
    { columns: 115, rows: 28 }
  );
  const iotPlain = stripAnsi(iotAnsi);
  expect(iotPlain).toContain('Zero-Lambda APIGW -> AWS IoT Core WSS');
  expect(iotPlain).toContain('pos420/webhooks/berlin-mitte');
  expect(iotPlain).toContain('AllowAllIoT');
  await screenshotAnsiTerminal(page, iotAnsi, 'docs/tui-iot-webhooks.png');

  const iotKeysAnsi = await renderInkToAnsi(
    <App
      {...BASE_TUI_PROPS}
      screen="iot-keys"
      selectedResource={{ id: 'iot-webhooks', label: 'IoT Webhooks' }}
      selectedIotChannel={DUMMY_IOT_WEBHOOK_OVERVIEW.channels[0]}
      iotDeviceKeys={DUMMY_IOT_DEVICE_KEYS}
      selectedIotKeyIndex={0}
    />,
    { columns: 115, rows: 20 }
  );
  expect(stripAnsi(iotKeysAnsi)).toContain('iot-berlin-mitte');
});

test('TUI: AWS Cost & Invoices and Domain Tester & Registrar screenshots + unit tests', async ({
  page,
}) => {
  // Unit tests for Cost Explorer period & grouping helpers
  const fixedNow = new Date(Date.UTC(2026, 11, 30)); // 2026-12-30
  const mtd = resolvePeriodRange('mtd', null, null, fixedNow);
  expect(mtd.startDate).toBe('2026-12-01');
  expect(mtd.endDate).toBe('2026-12-31');
  expect(mtd.granularity).toBe('DAILY');

  const lastMonth = resolvePeriodRange('last-month', null, null, fixedNow);
  expect(lastMonth.startDate).toBe('2026-11-01');
  expect(lastMonth.endDate).toBe('2026-12-01');

  const m3 = resolvePeriodRange('3m', null, null, fixedNow);
  expect(m3.startDate).toBe('2026-10-01');
  expect(m3.granularity).toBe('MONTHLY');
  expect(() => resolvePeriodRange('custom', '2026-12-01', '2026-11-01', fixedNow)).toThrow();
  expect(normalizeGroupBy('region')).toBe('REGION');
  expect(() => normalizeGroupBy('INVALID')).toThrow();
  expect(recentBillingPeriods(new Date(Date.UTC(2026, 1, 15)), 4)).toEqual([
    { year: 2026, month: 2 },
    { year: 2026, month: 1 },
    { year: 2025, month: 12 },
    { year: 2025, month: 11 },
  ]);

  // Unit tests for Domain Tester normalization, phone & contact validation
  expect(normalizeDomainQuery('https://CloudForge.DEV/docs')).toEqual({
    domainName: 'cloudforge.dev',
    tld: 'dev',
    wasBare: false,
  });
  expect(normalizeDomainQuery('cloudforge')).toEqual({
    domainName: 'cloudforge.com',
    tld: 'com',
    wasBare: true,
  });
  expect(extractTld('shop.co.uk')).toBe('co.uk');
  expect(() => normalizeDomainQuery('-bad.com')).toThrow();
  expect(normalizeR53Phone('+49 30 1234-5678')).toBe('+49.3012345678');
  expect(() => normalizeR53Phone('4155551234')).toThrow();
  const validContact = validateContactInput({
    firstName: 'Ada',
    lastName: 'Lovelace',
    contactType: 'COMPANY',
    organizationName: 'Acme GmbH',
    addressLine1: '123 Main St',
    city: 'Berlin',
    countryCode: 'de',
    zipCode: '10115',
    phoneNumber: '+49 30 123456',
    email: 'ada@example.com',
  });
  expect(validContact.PhoneNumber).toBe('+49.30123456');
  expect(validContact.CountryCode).toBe('DE');
  expect(() =>
    validateContactInput({ ...validContact, contactType: 'COMPANY', organizationName: '' })
  ).toThrow();

  // Render Cost & Invoices TUI screenshot
  const costAnsi = await renderInkToAnsi(
    <App
      {...BASE_TUI_PROPS}
      screen="cost"
      selectedResource={{ id: 'cost', label: 'AWS Cost & Invoices' }}
      costTab="details"
      costPeriod="mtd"
      costGroupBy="SERVICE"
      costOverview={DUMMY_COST_OVERVIEW}
      invoicesOverview={DUMMY_INVOICES_OVERVIEW}
      selectedCostIndex={0}
    />,
    { columns: 112, rows: 24 }
  );
  const costPlain = stripAnsi(costAnsi);
  expect(costPlain).toContain('AWS Cost & Invoices Manager');
  expect(costPlain).toContain('$248.65');
  expect(costPlain).toContain('$257.20');
  expect(costPlain).toContain('Amazon Elastic Compute Cloud - Compute');
  expect(costPlain).toContain('EU26-4819203');
  await screenshotAnsiTerminal(page, costAnsi, 'docs/tui-cost.png', 'awsmanager — AWS Cost & Invoices');

  // Render Domain Tester & Registrar TUI screenshot
  const domainAnsi = await renderInkToAnsi(
    <App
      {...BASE_TUI_PROPS}
      screen="domain-tester"
      selectedResource={{ id: 'domain-tester', label: 'Domain Tester & Registrar' }}
      domainTab="check"
      domainCheckResult={DUMMY_DOMAIN_CHECK_RESULT}
      tldPrices={DUMMY_TLD_PRICES}
      ownedDomainsOverview={DUMMY_REGISTERED_DOMAINS_OVERVIEW}
      selectedDomainIndex={0}
    />,
    { columns: 112, rows: 24 }
  );
  const domainPlain = stripAnsi(domainAnsi);
  expect(domainPlain).toContain('Domain Tester & Registrar');
  expect(domainPlain).toContain('cloudforge.dev');
  expect(domainPlain).toContain('[AVAILABLE]');
  expect(domainPlain).toContain('$14.00/yr');
  expect(domainPlain).toContain('cloudforge.ai');
  await screenshotAnsiTerminal(
    page,
    domainAnsi,
    'docs/tui-domain-tester.png',
    'awsmanager — Domain Tester & Registrar'
  );

  // Unit tests & TUI screenshot for AWS Account Notifications
  expect(
    expandTextTemplate('Upgrade {{service}} before {{date}} ({{missing}})', {
      service: 'Lambda',
      date: 'May 30, 2027',
    })
  ).toBe('Upgrade Lambda before May 30, 2027 ({{missing}})');
  expect(isAttentionNotification('UNHEALTHY', 'INFORMATIONAL')).toBe(true);
  expect(isAttentionNotification('HEALTHY', 'ALERT')).toBe(true);
  expect(isAttentionNotification('HEALTHY', 'ANNOUNCEMENT')).toBe(false);

  const notifAnsi = await renderInkToAnsi(
    <App
      {...BASE_TUI_PROPS}
      screen="notifications"
      selectedResource={{ id: 'notifications', label: 'AWS Account Notifications' }}
      notificationsOverview={DUMMY_NOTIFICATIONS_OVERVIEW}
      notificationsFilter="all"
      selectedNotificationIndex={0}
    />,
    { columns: 118, rows: 22 }
  );
  const notifPlain = stripAnsi(notifAnsi);
  expect(notifPlain).toContain('AWS Account Notifications');
  expect(notifPlain).toContain('UNHEALTHY');
  expect(notifPlain).toContain('Node.js 22');
  expect(notifPlain).toContain('EU26-4819203');
  await screenshotAnsiTerminal(
    page,
    notifAnsi,
    'docs/tui-notifications.png',
    'awsmanager — AWS Account Notifications'
  );
});
