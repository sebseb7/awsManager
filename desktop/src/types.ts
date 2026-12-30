export interface AwsProfile {
  id: string;
  name: string;
  profile: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
}

export interface AccountInput {
  profile: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  pin?: string;
}

export interface AuthStatus {
  hasPin: boolean;
  unlocked: boolean;
  vaultPath: string;
  saltPreview?: string | null;
  pinHashPreview?: string | null;
}

export interface HostedZone {
  id: string;
  name: string;
  recordCount: number;
  isPrivate: boolean;
}

export interface DnsRecord {
  name: string;
  type: string;
  value: string;
  ttl: number;
}

export interface SecurityGroup {
  groupId: string;
  groupName: string;
  description: string;
  vpcId: string;
}

export interface InboundRule {
  id: string;
  type: string;
  protocol: string;
  port: string;
  fromPort: number | null;
  toPort: number | null;
  source: string;
  description: string;
}

export interface AddRuleInput {
  protocol: string;
  fromPort: number | null;
  toPort: number | null;
  source: string;
  description: string;
}

export interface Ec2Instance {
  instanceId: string;
  name: string;
  state: 'running' | 'stopped' | 'pending' | 'stopping' | 'shutting-down' | 'terminated' | 'rebooting' | string;
  instanceType: string;
  availabilityZone: string;
  publicIp: string;
  privateIp: string;
  ipv6Address: string;
  elasticIp?: string | null;
  elasticIpAllocationId?: string | null;
  vpcId: string;
  subnetId: string;
  keyName: string;
  architecture: string;
  platform: string;
  launchTime: string;
  securityGroups: string[];
  rebootLock: boolean;
}

export interface ElasticIp {
  allocationId: string;
  publicIp: string;
  name: string;
  associationId?: string | null;
  instanceId?: string | null;
  instanceName?: string | null;
  privateIp: string;
  networkInterfaceId: string;
  domain: string;
  publicIpv4Pool: string;
  networkBorderGroup: string;
  ptrRecord?: string | null;
  ptrUpdateStatus?: string | null;
}

export interface S3Bucket {
  name: string;
  creationDate: string;
  corsEnabled?: boolean | null;
  corsSummary?: string;
}

export interface BucketCorsResult {
  bucketName: string;
  corsEnabled: boolean;
  corsSummary: string;
  message: string;
}

export interface S3Object {
  key: string;
  displayName: string;
  isFolder: boolean;
  size: number | null;
  lastModified: string;
}

export interface CreatedIamUser {
  bucketName: string;
  userName: string;
  role: string;
  roleLabel: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface IamAccessKeyMeta {
  accessKeyId: string;
  status: string;
  createDate: string;
  lastUsedDate?: string;
}

export interface BucketIamUser {
  bucketName: string;
  userName: string;
  role: 'put-only' | 'read-only';
  roleLabel: string;
  createdAt: string;
  lastUsedAt?: string;
  accessKeys: IamAccessKeyMeta[];
}

export interface SesIdentity {
  identityName: string;
  identityType: 'DOMAIN' | 'EMAIL_ADDRESS' | 'MANAGED_DOMAIN' | string;
  typeLabel: string;
  domain?: string;
  verificationStatus: string;
  dkimStatus: string;
  dkimTokens?: string[];
  dkimRecordsPublished?: boolean;
  dmarcRecordPublished?: boolean;
  dnsRecordsPublished?: boolean;
  mxRecordPublished?: boolean;
  mxRecordValue?: string;
  mxExistingValue?: string | null;
  sendingEnabled: boolean;
  matchedZoneId?: string | null;
  matchedZoneName?: string | null;
  matchedZoneProfile?: string | null;
}

export interface SesSenderKeyUser {
  identityName: string;
  userName: string;
  region: string;
  smtpHost: string;
  smtpPort: number;
  policyName: string;
  createdAt: string;
  lastUsedAt?: string;
  accessKeys: IamAccessKeyMeta[];
}

export interface CreatedSesSenderKey {
  identityName: string;
  userName: string;
  region: string;
  smtpHost: string;
  smtpPort: number;
  smtpUsername: string;
  smtpPassword: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface SmtpTestSendInput {
  smtpHost: string;
  smtpPort: number;
  smtpUsername: string;
  smtpPassword: string;
  fromEmail: string;
  toEmail: string;
  subject: string;
  body: string;
}

export interface SesS3Action {
  bucketName: string;
  objectKeyPrefix: string;
  kmsKeyArn: string;
  iamRoleArn: string;
  topicArn: string;
}

export interface SesForwardAction {
  functionName: string;
  functionArn: string;
  forwardTo: string[];
  forwardFrom: string;
  subjectPrefix: string;
  deleteAfterForward?: boolean;
  runtime?: string;
  runtimeOutdated?: boolean;
}

export interface SesReceiptRule {
  name: string;
  enabled: boolean;
  tlsPolicy: 'Optional' | 'Require' | string;
  scanEnabled: boolean;
  recipients: string[];
  s3Action?: SesS3Action | null;
  forwardAction?: SesForwardAction | null;
  otherActionTypes: string[];
}

export interface SesReceiptRuleSetSummary {
  name: string;
  createdTimestamp: string;
  isActive: boolean;
}

export interface SesReceiptRuleSetDetail {
  name: string;
  createdTimestamp: string;
  isActive: boolean;
  rules: SesReceiptRule[];
}

export interface SesReceiptRuleInput {
  name: string;
  enabled: boolean;
  tlsPolicy?: 'Optional' | 'Require' | string;
  scanEnabled: boolean;
  recipients: string[];
  bucketName: string;
  objectKeyPrefix?: string;
  encryptMessage?: boolean;
  kmsKeyArn?: string;
  iamRoleArn?: string;
  topicArn?: string;
  afterRuleName?: string;
  ensureBucketPolicy?: boolean;
  forwardEnabled?: boolean;
  forwardTo?: string[];
  forwardFrom?: string;
  forwardSubjectPrefix?: string;
  forwardDeleteFromS3?: boolean;
}

export interface IotSecurityWarning {
  id: string;
  kind: 'wildcard-iot-policy' | 'unvalidated-legacy-api' | string;
  resourceName: string;
  resourceId: string;
  severity: 'high' | 'medium' | string;
  detail: string;
}

export interface IotWebhookChannel {
  channelId: string;
  channelResourceId: string;
  secretResourceId: string;
  hookSecret: string;
  webhookUrl: string;
  iotEndpoint: string;
  iotTopic: string;
  clientPrefix: string;
  region: string;
  keyCount: number;
}

export interface IotWebhookOverview {
  region: string;
  accountId: string;
  iotEndpoint: string;
  relayApiId: string | null;
  relayApiName: string;
  stageName: string;
  stageRateLimit: number;
  stageBurstLimit: number;
  executionRoleArn: string | null;
  channels: IotWebhookChannel[];
  securityWarnings: IotSecurityWarning[];
}

export interface IotDeviceKeyUser {
  channelId: string;
  userName: string;
  region: string;
  iotEndpoint: string;
  iotTopic: string;
  clientPrefix: string;
  webhookUrl: string;
  policyName: string;
  createdAt: string;
  lastUsedAt?: string;
  accessKeys: IamAccessKeyMeta[];
}

export interface CreatedIotDeviceKey {
  channelId: string;
  userName: string;
  region: string;
  webhookUrl: string;
  iotEndpoint: string;
  iotTopic: string;
  clientPrefix: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface CreateIotChannelResult {
  channel: IotWebhookChannel;
  deviceKey: CreatedIotDeviceKey | null;
}

export interface WebhookTestInput {
  webhookUrl: string;
  merchantCode?: string;
  clientTransactionId?: string;
}

export interface WebhookTestResult {
  ok: boolean;
  statusCode: number;
  latencyMs: number;
  clientTransactionId: string;
  responseBody: string;
}

export interface CostGroupItem {
  name: string;
  amount: number;
  currency: string;
  sharePercent: number;
}

export interface CostTimePoint {
  start: string;
  end: string;
  label: string;
  amount: number;
  currency: string;
  estimated: boolean;
}

export interface CostOverview {
  accountId: string;
  period: string;
  periodLabel: string;
  startDate: string;
  endDate: string;
  granularity: 'DAILY' | 'MONTHLY' | string;
  groupBy: 'SERVICE' | 'REGION' | 'USAGE_TYPE' | string;
  currency: string;
  totalCost: number;
  mtdCost: number | null;
  previousMonthCost: number | null;
  momChangePercent: number | null;
  forecastedMonthEnd: number | null;
  forecastLowerBound: number | null;
  forecastUpperBound: number | null;
  forecastNote: string | null;
  groups: CostGroupItem[];
  timeSeries: CostTimePoint[];
}

export interface ServiceUsageItem {
  usageType: string;
  amount: number;
  currency: string;
  usageQuantity: number;
  usageUnit: string;
  sharePercent: number;
}

export interface ServiceCostDetail {
  serviceName: string;
  startDate: string;
  endDate: string;
  totalCost: number;
  currency: string;
  items: ServiceUsageItem[];
}

export interface InvoiceAmountDetail {
  currencyCode: string;
  totalAmount: string;
  totalAmountBeforeTax: string;
  subTotalAmount: string;
  taxAmount: string;
  discountAmount: string;
  feeAmount: string;
  exchangeRate?: string | null;
  exchangeSourceCurrency?: string | null;
  exchangeTargetCurrency?: string | null;
}

export interface InvoiceSummaryItem {
  invoiceId: string;
  accountId: string;
  billingPeriod: string;
  billingYear: number;
  billingMonth: number;
  issuedDate: string;
  dueDate: string;
  invoiceType: string;
  billType: string;
  invoicingEntity: string;
  billingEntity: string;
  purchaseOrderNumber: string;
  baseCurrencyAmount: InvoiceAmountDetail | null;
  paymentCurrencyAmount: InvoiceAmountDetail | null;
  taxCurrencyAmount: InvoiceAmountDetail | null;
}

export interface InvoicesOverview {
  accountId: string;
  invoices: InvoiceSummaryItem[];
}

export interface DownloadedInvoicePdf {
  invoiceId: string;
  savedPath: string;
  bytesWritten: number;
  supplementalCount: number;
}

export interface DomainPriceInfo {
  tld: string;
  registrationPrice: number | null;
  renewalPrice: number | null;
  transferPrice: number | null;
  restorationPrice: number | null;
  changeOwnershipPrice: number | null;
  currency: string;
  priceType: 'STANDARD' | 'REGISTRY_PREMIUM' | string;
}

export interface DomainSuggestionItem {
  domainName: string;
  tld: string;
  availability: string;
  available: boolean;
  registrationPrice: number | null;
  renewalPrice: number | null;
  currency: string;
  priceType: string;
}

export interface DomainCheckResult {
  query: string;
  domainName: string;
  tld: string;
  availability: string;
  available: boolean;
  availabilityMessage: string;
  price: DomainPriceInfo | null;
  suggestions: DomainSuggestionItem[];
  suggestionsWarning: string | null;
}

export interface RegisteredDomainItem {
  domainName: string;
  autoRenew: boolean;
  transferLock: boolean;
  expiry: string;
}

export interface DomainOperationItem {
  operationId: string;
  domainName: string;
  operationType: string;
  status: string;
  statusFlag: string;
  message: string;
  submittedDate: string;
  lastUpdatedDate: string;
}

export interface RegisteredDomainsOverview {
  domains: RegisteredDomainItem[];
  operations: DomainOperationItem[];
}

export interface DomainContact {
  firstName: string;
  lastName: string;
  contactType: 'PERSON' | 'COMPANY' | 'ASSOCIATION' | 'PUBLIC_BODY' | 'RESELLER' | string;
  organizationName: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  countryCode: string;
  zipCode: string;
  phoneNumber: string;
  email: string;
}

export interface RegisterDomainInput {
  domainName: string;
  durationInYears: number;
  autoRenew: boolean;
  privacyProtect: boolean;
  contact: DomainContact;
  maxPrice?: number | null;
  currency?: string | null;
}

export interface RegisterDomainResult {
  domainName: string;
  operationId: string;
  durationInYears: number;
  autoRenew: boolean;
  message: string;
}

export interface NotificationSummaryItem {
  arn: string;
  configurationArn: string;
  category: 'managed' | 'user' | string;
  hubRegion: string;
  relatedAccount: string;
  creationTime: string;
  headline: string;
  source: string;
  eventType: string;
  eventOriginRegion: string;
  eventStatus: string;
  notificationType: string;
  aggregationEventType: string;
  eventCount: number;
}

export interface NotificationDimension {
  name: string;
  value: string;
}

export interface NotificationDetail {
  arn: string;
  configurationArn: string;
  category: 'managed' | 'user' | string;
  creationTime: string;
  startTime: string;
  endTime: string;
  headline: string;
  paragraphSummary: string;
  completeDescription: string;
  source: string;
  eventType: string;
  eventOriginRegion: string;
  eventStatus: string;
  notificationType: string;
  sourceEventDetailUrl: string;
  sourceEventDetailUrlDisplayText: string;
  dimensions: NotificationDimension[];
}

export interface NotificationsOverview {
  hubRegions: string[];
  managedCount: number;
  userCount: number;
  unhealthyCount: number;
  alertCount: number;
  managedWarning: string | null;
  userWarning: string | null;
  notifications: NotificationSummaryItem[];
}

export type NavSection =
  | 'notifications'
  | 'route53'
  | 'domain-tester'
  | 'ec2-instances'
  | 'ec2'
  | 's3'
  | 'ses'
  | 'iot-webhooks'
  | 'cost'
  | 'accounts';
