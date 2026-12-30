import { invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import type {
  AccountInput,
  AddRuleInput,
  AuthStatus,
  AwsProfile,
  BucketCorsResult,
  BucketIamUser,
  CostOverview,
  CreateIotChannelResult,
  CreatedIamUser,
  CreatedIotDeviceKey,
  CreatedSesSenderKey,
  DnsRecord,
  DomainCheckResult,
  DomainContact,
  DomainPriceInfo,
  DownloadedInvoicePdf,
  Ec2Instance,
  ElasticIp,
  HostedZone,
  InboundRule,
  InvoicesOverview,
  IotDeviceKeyUser,
  IotWebhookChannel,
  IotWebhookOverview,
  NotificationDetail,
  NotificationsOverview,
  RegisterDomainInput,
  RegisterDomainResult,
  RegisteredDomainsOverview,
  S3Bucket,
  S3Object,
  SecurityGroup,
  ServiceCostDetail,
  SesIdentity,
  SesReceiptRuleInput,
  SesReceiptRuleSetDetail,
  SesReceiptRuleSetSummary,
  SesSenderKeyUser,
  SmtpTestSendInput,
  WebhookTestInput,
  WebhookTestResult,
} from './types';

export const api = {
  // PIN-Encrypted Auth Vault & Profiles
  getAuthStatus: () => invoke<AuthStatus>('get_auth_status'),
  unlockWithPin: (pin: string) => invoke<AwsProfile[]>('unlock_with_pin', { pin }),
  lockAuthSession: () => invoke<AuthStatus>('lock_auth_session'),
  listProfiles: () => invoke<AwsProfile[]>('list_profiles'),
  addProfile: (input: AccountInput) => invoke<AwsProfile[]>('add_profile', { input }),
  updateProfile: (originalProfile: string, input: AccountInput) =>
    invoke<AwsProfile[]>('update_profile', { originalProfile, input }),
  removeProfile: (profileName: string) =>
    invoke<AwsProfile[]>('remove_profile', { profileName }),

  // Route53
  listHostedZones: (profile: string) =>
    invoke<HostedZone[]>('list_hosted_zones', { profile }),
  listDnsRecords: (profile: string, zoneId: string, zoneName: string) =>
    invoke<DnsRecord[]>('list_dns_records', { profile, zoneId, zoneName }),
  createDnsRecord: (profile: string, zoneId: string, zoneName: string, record: DnsRecord) =>
    invoke<void>('create_dns_record', { profile, zoneId, zoneName, record }),
  deleteDnsRecord: (profile: string, zoneId: string, zoneName: string, record: DnsRecord) =>
    invoke<void>('delete_dns_record', { profile, zoneId, zoneName, record }),

  // EC2 Security Groups
  listSecurityGroups: (profile: string) =>
    invoke<SecurityGroup[]>('list_security_groups', { profile }),
  listInboundRules: (profile: string, groupId: string) =>
    invoke<InboundRule[]>('list_inbound_rules', { profile, groupId }),
  addInboundRule: (profile: string, groupId: string, rule: AddRuleInput) =>
    invoke<void>('add_inbound_rule', { profile, groupId, rule }),
  deleteInboundRule: (profile: string, groupId: string, ruleId: string) =>
    invoke<void>('delete_inbound_rule', { profile, groupId, ruleId }),

  // EC2 Instances & Elastic IPs
  listEc2Instances: (profile: string) =>
    invoke<Ec2Instance[]>('list_ec2_instances', { profile }),
  rebootEc2Instance: (profile: string, instanceId: string) =>
    invoke<string>('reboot_ec2_instance', { profile, instanceId }),
  startEc2Instance: (profile: string, instanceId: string) =>
    invoke<string>('start_ec2_instance', { profile, instanceId }),
  stopEc2Instance: (profile: string, instanceId: string) =>
    invoke<string>('stop_ec2_instance', { profile, instanceId }),
  setEc2RebootLock: (profile: string, instanceId: string, locked: boolean) =>
    invoke<string>('set_ec2_reboot_lock', { profile, instanceId, locked }),
  listElasticIps: (profile: string) =>
    invoke<ElasticIp[]>('list_elastic_ips', { profile }),
  allocateElasticIp: (profile: string, name?: string) =>
    invoke<ElasticIp>('allocate_elastic_ip', {
      profile,
      name: name?.trim() ? name.trim() : null,
    }),
  associateElasticIp: (profile: string, allocationId: string, instanceId: string) =>
    invoke<string>('associate_elastic_ip', { profile, allocationId, instanceId }),
  disassociateElasticIp: (profile: string, associationId: string) =>
    invoke<string>('disassociate_elastic_ip', { profile, associationId }),
  releaseElasticIp: (profile: string, allocationId: string) =>
    invoke<string>('release_elastic_ip', { profile, allocationId }),
  updateElasticIpReverseDns: (profile: string, allocationId: string, domainName: string) =>
    invoke<string>('update_elastic_ip_reverse_dns', { profile, allocationId, domainName }),
  resetElasticIpReverseDns: (profile: string, allocationId: string) =>
    invoke<string>('reset_elastic_ip_reverse_dns', { profile, allocationId }),

  // S3 & IAM
  listBuckets: (profile: string) => invoke<S3Bucket[]>('list_buckets', { profile }),
  createBucket: (profile: string, bucketName: string, region?: string) =>
    invoke<string>('create_bucket', {
      profile,
      bucketName,
      region: region?.trim() ? region.trim() : null,
    }),
  deleteBucket: (profile: string, bucketName: string) =>
    invoke<void>('delete_bucket', { profile, bucketName }),
  listBucketObjects: (profile: string, bucketName: string, prefix: string) =>
    invoke<S3Object[]>('list_bucket_objects', { profile, bucketName, prefix }),
  uploadObject: (profile: string, bucketName: string, localPath: string, key: string) =>
    invoke<string>('upload_object', { profile, bucketName, localPath, key }),
  downloadObject: (
    profile: string,
    bucketName: string,
    key: string,
    destinationPath: string
  ) => invoke<string>('download_object', { profile, bucketName, key, destinationPath }),
  deleteObject: (profile: string, bucketName: string, key: string) =>
    invoke<void>('delete_object', { profile, bucketName, key }),
  getBucketRegion: (profile: string, bucketName: string) =>
    invoke<string>('get_bucket_region', { profile, bucketName }),
  setBucketCors: (profile: string, bucketName: string, enabled: boolean) =>
    invoke<BucketCorsResult>('set_bucket_cors', { profile, bucketName, enabled }),
  createBucketIamUsers: (
    profile: string,
    bucketName: string,
    accessMode: string,
    customUserName: string
  ) =>
    invoke<CreatedIamUser[]>('create_bucket_iam_users', {
      profile,
      bucketName,
      accessMode,
      customUserName,
    }),
  listBucketIamUsers: (profile: string, bucketName: string) =>
    invoke<BucketIamUser[]>('list_bucket_iam_users', { profile, bucketName }),
  createBucketIamUser: (
    profile: string,
    bucketName: string,
    role: 'put-only' | 'read-only',
    customUserName: string
  ) =>
    invoke<CreatedIamUser>('create_bucket_iam_user', {
      profile,
      bucketName,
      role,
      customUserName,
    }),
  recreateBucketIamUser: (
    profile: string,
    bucketName: string,
    userName: string,
    role: 'put-only' | 'read-only'
  ) =>
    invoke<CreatedIamUser>('recreate_bucket_iam_user', {
      profile,
      bucketName,
      userName,
      role,
    }),
  revokeBucketIamUser: (profile: string, userName: string) =>
    invoke<void>('revoke_bucket_iam_user', { profile, userName }),

  // Amazon SES
  listSesIdentities: (profile: string) =>
    invoke<SesIdentity[]>('list_ses_identities', { profile }),
  createSesIdentity: (profile: string, identityName: string) =>
    invoke<string>('create_ses_identity', { profile, identityName }),
  resendSesVerificationEmail: (profile: string, identityName: string) =>
    invoke<string>('resend_ses_verification_email', { profile, identityName }),
  publishSesDkimRecords: (profile: string, domain: string, dkimTokens: string[] = []) =>
    invoke<string>('publish_ses_dkim_records', { profile, domain, dkimTokens }),
  publishSesMxRecord: (profile: string, domain: string) =>
    invoke<string>('publish_ses_mx_record', { profile, domain }),
  deleteSesIdentity: (profile: string, identityName: string) =>
    invoke<void>('delete_ses_identity', { profile, identityName }),
  listSesSenderKeys: (profile: string, identityName: string) =>
    invoke<SesSenderKeyUser[]>('list_ses_sender_keys', { profile, identityName }),
  createSesSenderKey: (profile: string, identityName: string, customUserName: string) =>
    invoke<CreatedSesSenderKey>('create_ses_sender_key', {
      profile,
      identityName,
      customUserName,
    }),
  recreateSesSenderKey: (profile: string, identityName: string, userName: string) =>
    invoke<CreatedSesSenderKey>('recreate_ses_sender_key', {
      profile,
      identityName,
      userName,
    }),
  revokeSesSenderKey: (profile: string, userName: string) =>
    invoke<void>('revoke_ses_sender_key', { profile, userName }),
  testSesSmtpSend: (input: SmtpTestSendInput) =>
    invoke<string>('test_ses_smtp_send', { input }),

  // Amazon SES Email Receiving (Receipt Rule Sets & S3 Rules)
  listSesReceiptRuleSets: (profile: string) =>
    invoke<SesReceiptRuleSetSummary[]>('list_ses_receipt_rule_sets', { profile }),
  describeSesReceiptRuleSet: (profile: string, ruleSetName: string) =>
    invoke<SesReceiptRuleSetDetail>('describe_ses_receipt_rule_set', { profile, ruleSetName }),
  createSesReceiptRuleSet: (profile: string, ruleSetName: string, setActive: boolean) =>
    invoke<string>('create_ses_receipt_rule_set', { profile, ruleSetName, setActive }),
  setActiveSesReceiptRuleSet: (profile: string, ruleSetName: string | null) =>
    invoke<string>('set_active_ses_receipt_rule_set', { profile, ruleSetName }),
  deleteSesReceiptRuleSet: (profile: string, ruleSetName: string) =>
    invoke<string>('delete_ses_receipt_rule_set', { profile, ruleSetName }),
  createSesReceiptRule: (profile: string, ruleSetName: string, input: SesReceiptRuleInput) =>
    invoke<string>('create_ses_receipt_rule', { profile, ruleSetName, input }),
  updateSesReceiptRule: (profile: string, ruleSetName: string, input: SesReceiptRuleInput) =>
    invoke<string>('update_ses_receipt_rule', { profile, ruleSetName, input }),
  toggleSesReceiptRule: (
    profile: string,
    ruleSetName: string,
    ruleName: string,
    enabled: boolean
  ) =>
    invoke<string>('toggle_ses_receipt_rule', { profile, ruleSetName, ruleName, enabled }),
  deleteSesReceiptRule: (profile: string, ruleSetName: string, ruleName: string) =>
    invoke<string>('delete_ses_receipt_rule', { profile, ruleSetName, ruleName }),
  reorderSesReceiptRuleSet: (profile: string, ruleSetName: string, ruleNames: string[]) =>
    invoke<string>('reorder_ses_receipt_rule_set', { profile, ruleSetName, ruleNames }),
  ensureSesS3BucketPolicy: (profile: string, bucketName: string) =>
    invoke<string>('ensure_ses_s3_bucket_policy', { profile, bucketName }),
  upgradeSesForwarderRuntime: (profile: string, functionName: string) =>
    invoke<string>('upgrade_ses_forwarder_runtime', { profile, functionName }),

  // AWS IoT Core + API Gateway Zero-Lambda Webhooks
  getIotWebhookOverview: (profile: string) =>
    invoke<IotWebhookOverview>('get_iot_webhook_overview', { profile }),
  createIotWebhookChannel: (
    profile: string,
    channelId: string,
    createInitialKey: boolean,
    customUserName: string
  ) =>
    invoke<CreateIotChannelResult>('create_iot_webhook_channel', {
      profile,
      channelId,
      createInitialKey,
      customUserName,
    }),
  rotateIotWebhookSecret: (profile: string, channelId: string) =>
    invoke<IotWebhookChannel>('rotate_iot_webhook_secret', { profile, channelId }),
  deleteIotWebhookChannel: (profile: string, channelId: string) =>
    invoke<void>('delete_iot_webhook_channel', { profile, channelId }),
  updateIotStageThrottling: (profile: string, rateLimit: number, burstLimit: number) =>
    invoke<void>('update_iot_stage_throttling', { profile, rateLimit, burstLimit }),
  listIotDeviceKeys: (profile: string, channelId: string) =>
    invoke<IotDeviceKeyUser[]>('list_iot_device_keys', { profile, channelId }),
  createIotDeviceKey: (profile: string, channelId: string, customUserName: string) =>
    invoke<CreatedIotDeviceKey>('create_iot_device_key', {
      profile,
      channelId,
      customUserName,
    }),
  recreateIotDeviceKey: (profile: string, channelId: string, userName: string) =>
    invoke<CreatedIotDeviceKey>('recreate_iot_device_key', {
      profile,
      channelId,
      userName,
    }),
  revokeIotDeviceKey: (profile: string, userName: string) =>
    invoke<void>('revoke_iot_device_key', { profile, userName }),
  sendTestIotWebhook: (input: WebhookTestInput) =>
    invoke<WebhookTestResult>('send_test_iot_webhook', { input }),
  decommissionIotSecurityWarning: (profile: string, kind: string, resourceId: string) =>
    invoke<string>('decommission_iot_security_warning', { profile, kind, resourceId }),

  // AWS Cost Explorer & Invoicing
  getCostOverview: (
    profile: string,
    period: string,
    groupBy: string,
    customStart?: string | null,
    customEnd?: string | null
  ) =>
    invoke<CostOverview>('get_cost_overview', {
      profile,
      period,
      groupBy,
      customStart: customStart?.trim() ? customStart.trim() : null,
      customEnd: customEnd?.trim() ? customEnd.trim() : null,
    }),
  getServiceCostDetails: (
    profile: string,
    serviceName: string,
    startDate: string,
    endDate: string
  ) =>
    invoke<ServiceCostDetail>('get_service_cost_details', {
      profile,
      serviceName,
      startDate,
      endDate,
    }),
  listInvoices: (profile: string) => invoke<InvoicesOverview>('list_invoices', { profile }),
  downloadInvoicePdf: (profile: string, invoiceId: string, destinationPath: string) =>
    invoke<DownloadedInvoicePdf>('download_invoice_pdf', {
      profile,
      invoiceId,
      destinationPath,
    }),

  // Domain Tester & Registrar (Route 53 Domains)
  checkDomain: (
    profile: string,
    query: string,
    includeSuggestions = true,
    onlyAvailable = false,
    suggestionCount = 12
  ) =>
    invoke<DomainCheckResult>('check_domain', {
      profile,
      query,
      includeSuggestions,
      onlyAvailable,
      suggestionCount,
    }),
  listTldPrices: (profile: string, tldFilter?: string | null) =>
    invoke<DomainPriceInfo[]>('list_tld_prices', {
      profile,
      tldFilter: tldFilter?.trim() ? tldFilter.trim() : null,
    }),
  listRegisteredDomains: (profile: string) =>
    invoke<RegisteredDomainsOverview>('list_registered_domains', { profile }),
  getDomainContactTemplate: (profile: string, domainName: string) =>
    invoke<DomainContact>('get_domain_contact_template', { profile, domainName }),
  registerDomain: (profile: string, input: RegisterDomainInput) =>
    invoke<RegisterDomainResult>('register_domain', { profile, input }),

  // AWS Account Notifications (User Notifications / Health / Billing)
  listNotifications: (profile: string, maxItems = 50) =>
    invoke<NotificationsOverview>('list_notifications', { profile, maxItems }),
  getNotificationDetail: (
    profile: string,
    arn: string,
    category: string,
    hubRegion?: string | null
  ) =>
    invoke<NotificationDetail>('get_notification_detail', {
      profile,
      arn,
      category,
      hubRegion: hubRegion?.trim() ? hubRegion.trim() : null,
    }),

  // Native file dialogs
  pickUploadFile: async (): Promise<string | null> => {
    const selected = await open({ multiple: false, directory: false });
    return typeof selected === 'string' ? selected : null;
  },
  pickDownloadPath: async (defaultFileName: string): Promise<string | null> => {
    const selected = await save({ defaultPath: defaultFileName });
    return typeof selected === 'string' ? selected : null;
  },
};

export const formatBytes = (bytes: number | null): string => {
  if (bytes === null || Number.isNaN(bytes)) return '-';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return idx === 0 ? `${bytes} B` : `${val.toFixed(1)} ${units[idx]}`;
};

export const formatDate = (iso: string): string => {
  if (!iso || iso === '-') return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace('T', ' ');
  return d.toISOString().slice(0, 16).replace('T', ' ');
};

export const maskSecret = (val: string): string => {
  if (!val) return '(not set)';
  if (val.length <= 8) return '••••••••';
  return `${val.slice(0, 4)}••••${val.slice(-4)}`;
};
