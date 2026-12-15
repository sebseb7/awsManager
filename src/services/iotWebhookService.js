import crypto from 'crypto';
import https from 'https';
import {
  APIGatewayClient,
  CreateDeploymentCommand,
  CreateModelCommand,
  CreateRequestValidatorCommand,
  CreateResourceCommand,
  CreateRestApiCommand,
  DeleteResourceCommand,
  DeleteRestApiCommand,
  GetModelsCommand,
  GetRequestValidatorsCommand,
  GetResourcesCommand,
  GetRestApisCommand,
  GetStagesCommand,
  PutIntegrationCommand,
  PutIntegrationResponseCommand,
  PutMethodCommand,
  PutMethodResponseCommand,
  UpdateStageCommand,
} from '@aws-sdk/client-api-gateway';
import {
  IAMClient,
  CreateAccessKeyCommand,
  CreateRoleCommand,
  CreateUserCommand,
  DeleteAccessKeyCommand,
  GetAccessKeyLastUsedCommand,
  GetRoleCommand,
  ListAccessKeysCommand,
  ListUsersCommand,
  ListUserTagsCommand,
  PutRolePolicyCommand,
  PutUserPolicyCommand,
} from '@aws-sdk/client-iam';
import {
  IoTClient,
  DeletePolicyCommand,
  DeletePolicyVersionCommand,
  DescribeEndpointCommand,
  DetachPolicyCommand,
  GetPolicyCommand,
  ListPoliciesCommand,
  ListPolicyVersionsCommand,
  ListTargetsForPolicyCommand,
} from '@aws-sdk/client-iot';
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { fromIni } from '@aws-sdk/credential-provider-ini';
import { revokeBucketIamUser, validateIamUserName } from './iamService.js';

export const IOT_WEBHOOK_USER_PATH = '/iot-webhook-users/';
export const IOT_WEBHOOK_ROLE_PATH = '/iot-webhook-roles/';
export const IOT_WEBHOOK_API_NAME = 'pos420-webhooks';
export const IOT_WEBHOOK_STAGE_NAME = 'v1';
export const IOT_WEBHOOK_TOPIC_PREFIX = 'pos420/webhooks';
export const IOT_WEBHOOK_MODEL_NAME = 'SumUpWebhookPayload';
export const IOT_WEBHOOK_VALIDATOR_NAME = 'ValidateWebhookBody';
export const IOT_WEBHOOK_PUBLISH_POLICY_NAME = 'Pos420IotWebhookPublish';
export const IOT_WEBHOOK_SUBSCRIBE_POLICY_NAME = 'Pos420IotWebhookSubscribe';
export const DEFAULT_STAGE_RATE_LIMIT = 50;
export const DEFAULT_STAGE_BURST_LIMIT = 100;

export const SUMUP_WEBHOOK_JSON_SCHEMA = JSON.stringify({
  $schema: 'http://json-schema.org/draft-04/schema#',
  title: 'SumUpWebhookPayload',
  type: 'object',
  required: ['event_type', 'payload'],
  properties: {
    id: { type: 'string', maxLength: 128 },
    event_type: {
      type: 'string',
      enum: ['solo.transaction.updated'],
    },
    payload: {
      type: 'object',
      required: ['client_transaction_id'],
      properties: {
        client_transaction_id: {
          type: 'string',
          minLength: 1,
          maxLength: 128,
        },
        merchant_code: { type: 'string', maxLength: 32 },
        status: { type: 'string', maxLength: 32 },
      },
    },
  },
});

export const SUMUP_WEBHOOK_VTL_TEMPLATE = `{
  "id": "$util.escapeJavaScript($input.path('$.id'))",
  "event_type": "$util.escapeJavaScript($input.path('$.event_type'))",
  "received_at": $context.requestTimeEpoch,
  "payload": {
    "client_transaction_id": "$util.escapeJavaScript($input.path('$.payload.client_transaction_id'))",
    "merchant_code": "$util.escapeJavaScript($input.path('$.payload.merchant_code'))",
    "status": "$util.escapeJavaScript($input.path('$.payload.status'))"
  }
}`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const resolveRegion = (account) => (account?.region || '').trim() || 'eu-central-1';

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

const createClients = (account) => {
  const region = resolveRegion(account);
  const credentials = buildAccountCredentials(account);
  return {
    region,
    apigw: new APIGatewayClient({ region, credentials }),
    iot: new IoTClient({ region, credentials }),
    sts: new STSClient({ region, credentials }),
    iam: new IAMClient({ region: 'us-east-1', credentials }),
  };
};

export const validateIotChannelId = (channelId) => {
  const cleaned = String(channelId || '')
    .trim()
    .toLowerCase();
  if (!cleaned) {
    throw new Error('Channel ID cannot be empty.');
  }
  if (cleaned.length < 2 || cleaned.length > 32) {
    throw new Error('Channel ID must be between 2 and 32 characters.');
  }
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(cleaned)) {
    throw new Error(
      'Channel ID may only contain lowercase letters, digits, and internal hyphens (e.g. "berlin-mitte" or "mk10cl2a").'
    );
  }
  return cleaned;
};

export const generateWebhookSecret = () => {
  return `wh_${crypto.randomBytes(24).toString('hex')}`;
};

export const getExecutionRoleName = (region) => {
  const cleanRegion = (region || 'eu-central-1').trim().toLowerCase();
  return `pos420-apigw-iot-${cleanRegion}`.slice(0, 64);
};

export const buildIotTopicForChannel = (channelId) => `${IOT_WEBHOOK_TOPIC_PREFIX}/${channelId}`;

export const buildIotClientPrefixForChannel = (channelId) => `pos-${channelId}`;

export const buildWebhookInvokeUrl = (apiId, region, channelId, hookSecret) =>
  `https://${apiId}.execute-api.${region}.amazonaws.com/${IOT_WEBHOOK_STAGE_NAME}/hooks/${channelId}/${hookSecret}`;

export const buildIotPublishRoleTrustPolicy = () => ({
  Version: '2012-10-17',
  Statement: [
    {
      Effect: 'Allow',
      Principal: { Service: 'apigateway.amazonaws.com' },
      Action: 'sts:AssumeRole',
    },
  ],
});

export const buildIotPublishRolePolicy = (region, accountId) => ({
  Version: '2012-10-17',
  Statement: [
    {
      Sid: IOT_WEBHOOK_PUBLISH_POLICY_NAME,
      Effect: 'Allow',
      Action: ['iot:Publish'],
      Resource: `arn:aws:iot:${region}:${accountId}:topic/${IOT_WEBHOOK_TOPIC_PREFIX}/*`,
    },
  ],
});

export const buildIotSubscribePolicy = (region, accountId, channelId) => {
  const cleanChannel = validateIotChannelId(channelId);
  const topic = buildIotTopicForChannel(cleanChannel);
  const clientPrefix = buildIotClientPrefixForChannel(cleanChannel);
  return {
    Version: '2012-10-17',
    Statement: [
      {
        Sid: 'ConnectScopedPosTerminals',
        Effect: 'Allow',
        Action: ['iot:Connect'],
        Resource: `arn:aws:iot:${region}:${accountId}:client/${clientPrefix}-*`,
      },
      {
        Sid: 'SubscribeScopedChannelTopic',
        Effect: 'Allow',
        Action: ['iot:Subscribe'],
        Resource: `arn:aws:iot:${region}:${accountId}:topicfilter/${topic}`,
      },
      {
        Sid: 'ReceiveScopedChannelMessages',
        Effect: 'Allow',
        Action: ['iot:Receive'],
        Resource: `arn:aws:iot:${region}:${accountId}:topic/${topic}`,
      },
    ],
  };
};

export const buildPos420IotQrPayload = (cred) => ({
  pos420settings: 1,
  sumupwebhook: cred.webhookUrl,
  sumupiotendpoint: cred.iotEndpoint,
  sumupiotregion: cred.region,
  sumupiottopic: cred.iotTopic,
  sumupiotclientprefix: cred.clientPrefix,
  sumupiotaccesskey: cred.accessKeyId,
  sumupiotsecretkey: cred.secretAccessKey,
});

export const isWildcardIotPolicyDocument = (policyDocRaw) => {
  if (!policyDocRaw) return false;
  let parsed = policyDocRaw;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return false;
    }
  }
  const statements = Array.isArray(parsed?.Statement)
    ? parsed.Statement
    : parsed?.Statement
      ? [parsed.Statement]
      : [];

  return statements.some((stmt) => {
    if (!stmt || stmt.Effect !== 'Allow') return false;
    const actions = Array.isArray(stmt.Action) ? stmt.Action : [stmt.Action];
    const resources = Array.isArray(stmt.Resource) ? stmt.Resource : [stmt.Resource];
    const hasWildcardAction = actions.some((a) => a === '*' || a === 'iot:*');
    const hasWildcardResource = resources.some((r) => r === '*');
    return hasWildcardAction && hasWildcardResource;
  });
};

const listAllResources = async (apigw, restApiId) => {
  const items = [];
  let position;
  do {
    const resp = await apigw.send(
      new GetResourcesCommand({
        restApiId,
        embed: ['methods'],
        limit: 500,
        position,
      })
    );
    items.push(...(resp.items || []));
    position = resp.position;
  } while (position);
  return items;
};

const listAllManagedIotUsers = async (iam) => {
  const users = [];
  let marker;
  do {
    const resp = await iam.send(
      new ListUsersCommand({
        PathPrefix: IOT_WEBHOOK_USER_PATH,
        Marker: marker,
      })
    );
    users.push(...(resp.Users || []));
    marker = resp.IsTruncated ? resp.Marker : undefined;
  } while (marker);
  return users;
};

const sanitizeUserPrefix = (channelId) => {
  const clean = validateIotChannelId(channelId);
  return `iot-${clean}`.slice(0, 58).replace(/-+$/, '');
};

const getCandidateUserNamesForChannel = (channelId) => {
  const prefix = sanitizeUserPrefix(channelId);
  const names = [validateIamUserName(prefix)];
  for (let i = 2; i <= 8; i++) {
    const suffix = `-${i}`;
    names.push(validateIamUserName(`${prefix.slice(0, 64 - suffix.length)}${suffix}`));
  }
  return names;
};

const inspectIotCandidateUser = async (
  iam,
  channelId,
  region,
  iotEndpoint,
  webhookUrl,
  userName,
  createdAtHint = null
) => {
  let tagsResp;
  try {
    tagsResp = await iam.send(new ListUserTagsCommand({ UserName: userName }));
  } catch (err) {
    if (err.name === 'NoSuchEntityException' || String(err.message).includes('cannot be found')) {
      return null;
    }
    throw err;
  }

  const tagMap = Object.fromEntries((tagsResp.Tags || []).map((t) => [t.Key, t.Value]));
  if (
    !tagMap.IotChannel ||
    tagMap.IotChannel.trim().toLowerCase() !== channelId.trim().toLowerCase()
  ) {
    return null;
  }
  if (tagMap.IotRegion && tagMap.IotRegion.trim() !== region) {
    return null;
  }

  const keysResp = await iam.send(new ListAccessKeysCommand({ UserName: userName }));
  const accessKeys = [];

  for (const k of keysResp.AccessKeyMetadata || []) {
    const accessKeyId = k.AccessKeyId || '';
    let lastUsedDate = 'Never';
    if (accessKeyId) {
      try {
        const usedResp = await iam.send(new GetAccessKeyLastUsedCommand({ AccessKeyId: accessKeyId }));
        const rawLastUsed = usedResp.AccessKeyLastUsed?.LastUsedDate;
        lastUsedDate = rawLastUsed
          ? new Date(rawLastUsed).toISOString().slice(0, 16).replace('T', ' ')
          : 'Never';
      } catch {
        lastUsedDate = '-';
      }
    }
    accessKeys.push({
      accessKeyId,
      status: k.Status || 'Unknown',
      createDate: k.CreateDate
        ? new Date(k.CreateDate).toISOString().slice(0, 16).replace('T', ' ')
        : '-',
      lastUsedDate,
    });
  }

  return {
    channelId,
    userName,
    region,
    iotEndpoint,
    iotTopic: buildIotTopicForChannel(channelId),
    clientPrefix: buildIotClientPrefixForChannel(channelId),
    webhookUrl,
    policyName: IOT_WEBHOOK_SUBSCRIBE_POLICY_NAME,
    createdAt: accessKeys[0]?.createDate || createdAtHint || '-',
    lastUsedAt: accessKeys[0]?.lastUsedDate || 'Never',
    accessKeys,
  };
};

const countKeysByChannel = async (iam, region) => {
  const counts = {};
  try {
    const users = await listAllManagedIotUsers(iam);
    for (const user of users) {
      if (!user.UserName) continue;
      try {
        const tagsResp = await iam.send(new ListUserTagsCommand({ UserName: user.UserName }));
        const tagMap = Object.fromEntries((tagsResp.Tags || []).map((t) => [t.Key, t.Value]));
        const ch = (tagMap.IotChannel || '').trim().toLowerCase();
        const reg = (tagMap.IotRegion || region).trim();
        if (ch && reg === region) {
          counts[ch] = (counts[ch] || 0) + 1;
        }
      } catch {
        // ignore individual tag error
      }
    }
  } catch {
    // ignore if ListUsers is omitted in read-only mode
  }
  return counts;
};

const extractChannelsFromResources = (apiId, region, iotEndpoint, resources, keyCounts = {}) => {
  const root = resources.find((r) => r.path === '/');
  const hooksParent = resources.find((r) => r.parentId === root?.id && r.pathPart === 'hooks');
  if (!hooksParent) return [];

  const channelResources = resources.filter((r) => r.parentId === hooksParent.id && r.pathPart);
  const channels = [];

  for (const chRes of channelResources) {
    const channelId = chRes.pathPart;
    const secretRes = resources.find(
      (r) =>
        r.parentId === chRes.id &&
        r.pathPart &&
        r.resourceMethods &&
        Object.prototype.hasOwnProperty.call(r.resourceMethods, 'POST')
    );
    if (!secretRes) continue;
    const hookSecret = secretRes.pathPart;
    channels.push({
      channelId,
      channelResourceId: chRes.id,
      secretResourceId: secretRes.id,
      hookSecret,
      webhookUrl: buildWebhookInvokeUrl(apiId, region, channelId, hookSecret),
      iotEndpoint,
      iotTopic: buildIotTopicForChannel(channelId),
      clientPrefix: buildIotClientPrefixForChannel(channelId),
      region,
      keyCount: keyCounts[channelId] || 0,
    });
  }

  channels.sort((a, b) => a.channelId.localeCompare(b.channelId));
  return channels;
};

export const getIotWebhookOverview = async (account) => {
  const { region, apigw, iot, sts, iam } = createClients(account);

  const [caller, endpointResp, apisResp, keyCounts] = await Promise.all([
    sts.send(new GetCallerIdentityCommand({})),
    iot.send(new DescribeEndpointCommand({ endpointType: 'iot:Data-ATS' })),
    apigw.send(new GetRestApisCommand({ limit: 500 })),
    countKeysByChannel(iam, region),
  ]);

  const accountId = caller.Account || '';
  const iotEndpoint = endpointResp.endpointAddress || '';
  const allApis = apisResp.items || [];

  const relayApi = allApis.find((a) => a.name === IOT_WEBHOOK_API_NAME) || null;
  let channels = [];
  let stageRateLimit = DEFAULT_STAGE_RATE_LIMIT;
  let stageBurstLimit = DEFAULT_STAGE_BURST_LIMIT;
  let executionRoleArn = null;

  const roleName = getExecutionRoleName(region);
  try {
    const roleResp = await iam.send(new GetRoleCommand({ RoleName: roleName }));
    executionRoleArn = roleResp.Role?.Arn || null;
  } catch {
    executionRoleArn = null;
  }

  if (relayApi?.id) {
    const [resources, stagesResp] = await Promise.all([
      listAllResources(apigw, relayApi.id),
      apigw.send(new GetStagesCommand({ restApiId: relayApi.id })),
    ]);
    channels = extractChannelsFromResources(relayApi.id, region, iotEndpoint, resources, keyCounts);

    const v1Stage = (stagesResp.item || []).find((s) => s.stageName === IOT_WEBHOOK_STAGE_NAME);
    const wildcardSettings = v1Stage?.methodSettings?.['*/*'];
    if (typeof wildcardSettings?.throttlingRateLimit === 'number') {
      stageRateLimit = wildcardSettings.throttlingRateLimit;
    }
    if (typeof wildcardSettings?.throttlingBurstLimit === 'number') {
      stageBurstLimit = wildcardSettings.throttlingBurstLimit;
    }
  }

  const securityWarnings = [];

  // Audit 1: Wildcard IoT Policies (e.g. AllowAllIoT)
  try {
    const policiesResp = await iot.send(new ListPoliciesCommand({ pageSize: 100 }));
    for (const pol of policiesResp.policies || []) {
      if (!pol.policyName) continue;
      try {
        const detail = await iot.send(new GetPolicyCommand({ policyName: pol.policyName }));
        if (isWildcardIotPolicyDocument(detail.policyDocument)) {
          securityWarnings.push({
            id: `policy:${pol.policyName}`,
            kind: 'wildcard-iot-policy',
            resourceName: pol.policyName,
            resourceId: pol.policyName,
            severity: 'high',
            detail: `IoT Policy "${pol.policyName}" grants wildcard Action "*" on Resource "*" (allows any device cert to publish/subscribe to all topics).`,
          });
        }
      } catch {
        // ignore individual GetPolicy failures
      }
    }
  } catch {
    // ignore ListPolicies error if restricted
  }

  // Audit 2: Unvalidated legacy API Gateway -> IoT integrations (e.g. prototype "sumup" API)
  for (const apiItem of allApis) {
    if (!apiItem.id || apiItem.name === IOT_WEBHOOK_API_NAME) continue;
    try {
      const resources = await listAllResources(apigw, apiItem.id);
      const hasUnvalidatedIotRoute = resources.some((res) =>
        Object.values(res.resourceMethods || {}).some((m) => {
          const uri = m?.methodIntegration?.uri || '';
          return uri.includes('.iotdata:') && !m?.requestValidatorId;
        })
      );
      if (hasUnvalidatedIotRoute) {
        securityWarnings.push({
          id: `apigw:${apiItem.id}`,
          kind: 'unvalidated-legacy-api',
          resourceName: `${apiItem.name || apiItem.id} (${apiItem.id})`,
          resourceId: apiItem.id,
          severity: 'medium',
          detail: `Legacy REST API "${apiItem.name || apiItem.id}" (${apiItem.id}) forwards unvalidated public POST bodies directly to AWS IoT Core without schema validation or capability tokens.`,
        });
      }
    } catch {
      // ignore unrelated APIs if access is restricted
    }
  }

  return {
    region,
    accountId,
    iotEndpoint,
    relayApiId: relayApi?.id || null,
    relayApiName: IOT_WEBHOOK_API_NAME,
    stageName: IOT_WEBHOOK_STAGE_NAME,
    stageRateLimit,
    stageBurstLimit,
    executionRoleArn,
    channels,
    securityWarnings,
  };
};

const ensureExecutionRole = async (iam, region, accountId) => {
  const roleName = getExecutionRoleName(region);
  let roleArn = null;
  let newlyCreated = false;

  try {
    const existing = await iam.send(new GetRoleCommand({ RoleName: roleName }));
    roleArn = existing.Role?.Arn || null;
  } catch (err) {
    // When a path-scoped role (/iot-webhook-roles/) does not exist yet, AWS IAM evaluates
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
      throw err;
    }
  }

  if (!roleArn) {
    const created = await iam.send(
      new CreateRoleCommand({
        Path: IOT_WEBHOOK_ROLE_PATH,
        RoleName: roleName,
        Description: `API Gateway to AWS IoT Core webhook publisher role (${region})`,
        AssumeRolePolicyDocument: JSON.stringify(buildIotPublishRoleTrustPolicy()),
        Tags: [
          { Key: 'ManagedBy', Value: 'awsmanager' },
          { Key: 'Purpose', Value: 'pos420-webhooks' },
          { Key: 'IotRegion', Value: region },
        ],
      })
    );
    roleArn = created.Role?.Arn;
    newlyCreated = true;
  }

  await iam.send(
    new PutRolePolicyCommand({
      RoleName: roleName,
      PolicyName: IOT_WEBHOOK_PUBLISH_POLICY_NAME,
      PolicyDocument: JSON.stringify(buildIotPublishRolePolicy(region, accountId)),
    })
  );

  if (newlyCreated) {
    await sleep(6000);
  }

  return roleArn;
};

const ensureRelayRestApi = async (apigw) => {
  const apisResp = await apigw.send(new GetRestApisCommand({ limit: 500 }));
  let relayApi = (apisResp.items || []).find((a) => a.name === IOT_WEBHOOK_API_NAME);

  if (!relayApi) {
    relayApi = await apigw.send(
      new CreateRestApiCommand({
        name: IOT_WEBHOOK_API_NAME,
        description: 'Enterprise zero-Lambda SumUp webhook to AWS IoT Core MQTT relay (Pos420)',
        endpointConfiguration: { types: ['REGIONAL'] },
        tags: {
          ManagedBy: 'awsmanager',
          Purpose: 'pos420-webhooks',
        },
      })
    );
  }

  const restApiId = relayApi.id;

  const [resources, modelsResp, validatorsResp] = await Promise.all([
    listAllResources(apigw, restApiId),
    apigw.send(new GetModelsCommand({ restApiId })),
    apigw.send(new GetRequestValidatorsCommand({ restApiId })),
  ]);

  const rootRes = resources.find((r) => r.path === '/');
  if (!rootRes?.id) {
    throw new Error('Could not locate API Gateway root resource (/).');
  }

  let hooksRes = resources.find((r) => r.parentId === rootRes.id && r.pathPart === 'hooks');
  if (!hooksRes) {
    hooksRes = await apigw.send(
      new CreateResourceCommand({
        restApiId,
        parentId: rootRes.id,
        pathPart: 'hooks',
      })
    );
  }

  const hasModel = (modelsResp.items || []).some((m) => m.name === IOT_WEBHOOK_MODEL_NAME);
  if (!hasModel) {
    await apigw.send(
      new CreateModelCommand({
        restApiId,
        name: IOT_WEBHOOK_MODEL_NAME,
        contentType: 'application/json',
        description: 'Strict schema for SumUp solo.transaction.updated webhooks',
        schema: SUMUP_WEBHOOK_JSON_SCHEMA,
      })
    );
  }

  let validator = (validatorsResp.items || []).find((v) => v.name === IOT_WEBHOOK_VALIDATOR_NAME);
  if (!validator) {
    validator = await apigw.send(
      new CreateRequestValidatorCommand({
        restApiId,
        name: IOT_WEBHOOK_VALIDATOR_NAME,
        validateRequestBody: true,
        validateRequestParameters: false,
      })
    );
  }

  return {
    restApiId,
    hooksResourceId: hooksRes.id,
    validatorId: validator.id,
  };
};

const attachValidatedIotPostMethod = async ({
  apigw,
  restApiId,
  secretResourceId,
  validatorId,
  region,
  iotEndpoint,
  channelId,
  roleArn,
}) => {
  await apigw.send(
    new PutMethodCommand({
      restApiId,
      resourceId: secretResourceId,
      httpMethod: 'POST',
      authorizationType: 'NONE',
      apiKeyRequired: false,
      requestValidatorId: validatorId,
      requestModels: {
        'application/json': IOT_WEBHOOK_MODEL_NAME,
      },
    })
  );

  await apigw.send(
    new PutMethodResponseCommand({
      restApiId,
      resourceId: secretResourceId,
      httpMethod: 'POST',
      statusCode: '200',
      responseModels: {
        'application/json': 'Empty',
      },
    })
  );

  const iotSubdomain = iotEndpoint.split('.')[0];
  const topic = buildIotTopicForChannel(channelId);
  const integrationUri = `arn:aws:apigateway:${region}:${iotSubdomain}.iotdata:path/topics/${topic}`;

  let lastErr = null;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      await apigw.send(
        new PutIntegrationCommand({
          restApiId,
          resourceId: secretResourceId,
          httpMethod: 'POST',
          type: 'AWS',
          integrationHttpMethod: 'POST',
          uri: integrationUri,
          credentials: roleArn,
          passthroughBehavior: 'NEVER',
          timeoutInMillis: 10000,
          requestParameters: {
            'integration.request.querystring.qos': "'1'",
          },
          requestTemplates: {
            'application/json': SUMUP_WEBHOOK_VTL_TEMPLATE,
          },
        })
      );
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
      if (attempt < 4 && String(err.message || '').toLowerCase().includes('role')) {
        await sleep(3000);
        continue;
      }
      throw err;
    }
  }
  if (lastErr) throw lastErr;

  await apigw.send(
    new PutIntegrationResponseCommand({
      restApiId,
      resourceId: secretResourceId,
      httpMethod: 'POST',
      statusCode: '200',
      selectionPattern: '',
    })
  );
};

const deployAndThrottleStage = async (apigw, restApiId, description, applyDefaultThrottling = false) => {
  await apigw.send(
    new CreateDeploymentCommand({
      restApiId,
      stageName: IOT_WEBHOOK_STAGE_NAME,
      description,
    })
  );

  if (applyDefaultThrottling) {
    await apigw.send(
      new UpdateStageCommand({
        restApiId,
        stageName: IOT_WEBHOOK_STAGE_NAME,
        patchOperations: [
          {
            op: 'replace',
            path: '/*/*/throttling/rateLimit',
            value: String(DEFAULT_STAGE_RATE_LIMIT),
          },
          {
            op: 'replace',
            path: '/*/*/throttling/burstLimit',
            value: String(DEFAULT_STAGE_BURST_LIMIT),
          },
        ],
      })
    );
  }
};

export const createIotWebhookChannel = async (
  account,
  channelIdInput,
  createInitialKey = true,
  customUserName = ''
) => {
  const channelId = validateIotChannelId(channelIdInput);
  const { region, apigw, iot, sts, iam } = createClients(account);

  const [caller, endpointResp] = await Promise.all([
    sts.send(new GetCallerIdentityCommand({})),
    iot.send(new DescribeEndpointCommand({ endpointType: 'iot:Data-ATS' })),
  ]);

  const accountId = caller.Account || '';
  const iotEndpoint = endpointResp.endpointAddress || '';
  if (!iotEndpoint) {
    throw new Error(`Could not resolve AWS IoT Data-ATS endpoint in ${region}.`);
  }

  const roleArn = await ensureExecutionRole(iam, region, accountId);
  const { restApiId, hooksResourceId, validatorId } = await ensureRelayRestApi(apigw);

  const existingResources = await listAllResources(apigw, restApiId);
  const duplicate = existingResources.find(
    (r) => r.parentId === hooksResourceId && r.pathPart === channelId
  );
  if (duplicate) {
    throw new Error(`Webhook channel "${channelId}" already exists in ${region}.`);
  }

  const stagesResp = await apigw.send(new GetStagesCommand({ restApiId }));
  const stageExists = (stagesResp.item || []).some((s) => s.stageName === IOT_WEBHOOK_STAGE_NAME);

  const channelRes = await apigw.send(
    new CreateResourceCommand({
      restApiId,
      parentId: hooksResourceId,
      pathPart: channelId,
    })
  );

  const hookSecret = generateWebhookSecret();
  const secretRes = await apigw.send(
    new CreateResourceCommand({
      restApiId,
      parentId: channelRes.id,
      pathPart: hookSecret,
    })
  );

  await attachValidatedIotPostMethod({
    apigw,
    restApiId,
    secretResourceId: secretRes.id,
    validatorId,
    region,
    iotEndpoint,
    channelId,
    roleArn,
  });

  await deployAndThrottleStage(
    apigw,
    restApiId,
    `Create webhook channel ${channelId}`,
    !stageExists
  );

  let deviceKey = null;
  if (createInitialKey) {
    deviceKey = await createIotDeviceKey(account, channelId, customUserName);
  }

  const channel = {
    channelId,
    channelResourceId: channelRes.id,
    secretResourceId: secretRes.id,
    hookSecret,
    webhookUrl: buildWebhookInvokeUrl(restApiId, region, channelId, hookSecret),
    iotEndpoint,
    iotTopic: buildIotTopicForChannel(channelId),
    clientPrefix: buildIotClientPrefixForChannel(channelId),
    region,
    keyCount: deviceKey ? 1 : 0,
  };

  return { channel, deviceKey };
};

export const rotateIotWebhookSecret = async (account, channelIdInput) => {
  const channelId = validateIotChannelId(channelIdInput);
  const { region, apigw, iot, sts, iam } = createClients(account);

  const [caller, endpointResp] = await Promise.all([
    sts.send(new GetCallerIdentityCommand({})),
    iot.send(new DescribeEndpointCommand({ endpointType: 'iot:Data-ATS' })),
  ]);

  const accountId = caller.Account || '';
  const iotEndpoint = endpointResp.endpointAddress || '';
  const roleArn = await ensureExecutionRole(iam, region, accountId);
  const { restApiId, hooksResourceId, validatorId } = await ensureRelayRestApi(apigw);

  const resources = await listAllResources(apigw, restApiId);
  const channelRes = resources.find(
    (r) => r.parentId === hooksResourceId && r.pathPart === channelId
  );
  if (!channelRes?.id) {
    throw new Error(`Webhook channel "${channelId}" was not found.`);
  }

  const oldSecrets = resources.filter((r) => r.parentId === channelRes.id);
  for (const old of oldSecrets) {
    if (old.id) {
      await apigw.send(new DeleteResourceCommand({ restApiId, resourceId: old.id }));
    }
  }

  const hookSecret = generateWebhookSecret();
  const secretRes = await apigw.send(
    new CreateResourceCommand({
      restApiId,
      parentId: channelRes.id,
      pathPart: hookSecret,
    })
  );

  await attachValidatedIotPostMethod({
    apigw,
    restApiId,
    secretResourceId: secretRes.id,
    validatorId,
    region,
    iotEndpoint,
    channelId,
    roleArn,
  });

  await deployAndThrottleStage(apigw, restApiId, `Rotate webhook secret for ${channelId}`, false);
  const keyCounts = await countKeysByChannel(iam, region);

  return {
    channelId,
    channelResourceId: channelRes.id,
    secretResourceId: secretRes.id,
    hookSecret,
    webhookUrl: buildWebhookInvokeUrl(restApiId, region, channelId, hookSecret),
    iotEndpoint,
    iotTopic: buildIotTopicForChannel(channelId),
    clientPrefix: buildIotClientPrefixForChannel(channelId),
    region,
    keyCount: keyCounts[channelId] || 0,
  };
};

export const deleteIotWebhookChannel = async (account, channelIdInput) => {
  const channelId = validateIotChannelId(channelIdInput);
  const { region, apigw } = createClients(account);

  // Revoke any scoped POS IAM keys for this channel first
  const keys = await listIotDeviceKeys(account, channelId);
  for (const user of keys) {
    await revokeBucketIamUser(account, user.userName);
  }

  const apisResp = await apigw.send(new GetRestApisCommand({ limit: 500 }));
  const relayApi = (apisResp.items || []).find((a) => a.name === IOT_WEBHOOK_API_NAME);
  if (!relayApi?.id) return;

  const resources = await listAllResources(apigw, relayApi.id);
  const root = resources.find((r) => r.path === '/');
  const hooksParent = resources.find((r) => r.parentId === root?.id && r.pathPart === 'hooks');
  const channelRes = resources.find(
    (r) => r.parentId === hooksParent?.id && r.pathPart === channelId
  );

  if (channelRes?.id) {
    await apigw.send(
      new DeleteResourceCommand({
        restApiId: relayApi.id,
        resourceId: channelRes.id,
      })
    );
    await deployAndThrottleStage(
      apigw,
      relayApi.id,
      `Delete webhook channel ${channelId}`,
      false
    );
  }
};

export const updateIotStageThrottling = async (account, rateLimit, burstLimit) => {
  const rate = Number(rateLimit);
  const burst = Math.round(Number(burstLimit));
  if (!Number.isFinite(rate) || rate < 1 || rate > 10000) {
    throw new Error('Rate limit must be between 1 and 10,000 requests/sec.');
  }
  if (!Number.isFinite(burst) || burst < 1 || burst > 5000) {
    throw new Error('Burst limit must be between 1 and 5,000 requests.');
  }

  const { apigw } = createClients(account);
  const apisResp = await apigw.send(new GetRestApisCommand({ limit: 500 }));
  const relayApi = (apisResp.items || []).find((a) => a.name === IOT_WEBHOOK_API_NAME);
  if (!relayApi?.id) {
    throw new Error('Create at least one webhook channel before configuring stage throttling.');
  }

  await apigw.send(
    new UpdateStageCommand({
      restApiId: relayApi.id,
      stageName: IOT_WEBHOOK_STAGE_NAME,
      patchOperations: [
        { op: 'replace', path: '/*/*/throttling/rateLimit', value: String(rate) },
        { op: 'replace', path: '/*/*/throttling/burstLimit', value: String(burst) },
      ],
    })
  );
};

const resolveChannelContext = async (account, channelIdInput) => {
  const channelId = validateIotChannelId(channelIdInput);
  const { region, apigw, iot, sts, iam } = createClients(account);
  const [caller, endpointResp, apisResp] = await Promise.all([
    sts.send(new GetCallerIdentityCommand({})),
    iot.send(new DescribeEndpointCommand({ endpointType: 'iot:Data-ATS' })),
    apigw.send(new GetRestApisCommand({ limit: 500 })),
  ]);

  const accountId = caller.Account || '';
  const iotEndpoint = endpointResp.endpointAddress || '';
  let webhookUrl = '';

  const relayApi = (apisResp.items || []).find((a) => a.name === IOT_WEBHOOK_API_NAME);
  if (relayApi?.id) {
    const resources = await listAllResources(apigw, relayApi.id);
    const extracted = extractChannelsFromResources(relayApi.id, region, iotEndpoint, resources, {});
    const found = extracted.find((c) => c.channelId === channelId);
    if (found) {
      webhookUrl = found.webhookUrl;
    }
  }

  return { channelId, region, accountId, iotEndpoint, webhookUrl, iam };
};

export const listIotDeviceKeys = async (account, channelIdInput) => {
  const { channelId, region, iotEndpoint, webhookUrl, iam } = await resolveChannelContext(
    account,
    channelIdInput
  );

  const matching = [];
  let allUsers = null;
  try {
    allUsers = await listAllManagedIotUsers(iam);
  } catch {
    allUsers = null;
  }

  if (allUsers) {
    for (const user of allUsers) {
      if (!user.UserName) continue;
      const createdHint = user.CreateDate
        ? new Date(user.CreateDate).toISOString().slice(0, 16).replace('T', ' ')
        : null;
      const info = await inspectIotCandidateUser(
        iam,
        channelId,
        region,
        iotEndpoint,
        webhookUrl,
        user.UserName,
        createdHint
      );
      if (info) matching.push(info);
    }
  } else {
    for (const candidate of getCandidateUserNamesForChannel(channelId)) {
      const info = await inspectIotCandidateUser(
        iam,
        channelId,
        region,
        iotEndpoint,
        webhookUrl,
        candidate,
        null
      );
      if (info) matching.push(info);
    }
  }

  matching.sort((a, b) => a.userName.localeCompare(b.userName));
  return matching;
};

export const createIotDeviceKey = async (account, channelIdInput, customUserName = '') => {
  const { channelId, region, accountId, iotEndpoint, webhookUrl, iam } =
    await resolveChannelContext(account, channelIdInput);

  if (!webhookUrl) {
    throw new Error(`Webhook channel "${channelId}" does not exist yet in ${region}.`);
  }

  const existing = await listIotDeviceKeys(account, channelId);
  const existingNames = new Set(existing.map((u) => u.userName.toLowerCase()));

  let chosenName = '';
  const trimmedCustom = String(customUserName || '').trim();
  if (trimmedCustom) {
    chosenName = validateIamUserName(trimmedCustom);
    if (existingNames.has(chosenName.toLowerCase())) {
      throw new Error(`IAM user "${chosenName}" already exists for channel "${channelId}".`);
    }
  } else {
    for (const candidate of getCandidateUserNamesForChannel(channelId)) {
      if (!existingNames.has(candidate.toLowerCase())) {
        chosenName = candidate;
        break;
      }
    }
    if (!chosenName) {
      chosenName = validateIamUserName(`${sanitizeUserPrefix(channelId)}-${Date.now() % 10000}`);
    }
  }

  await iam.send(
    new CreateUserCommand({
      UserName: chosenName,
      Path: IOT_WEBHOOK_USER_PATH,
      Tags: [
        { Key: 'ManagedBy', Value: 'awsmanager' },
        { Key: 'Purpose', Value: 'pos420-webhooks' },
        { Key: 'IotChannel', Value: channelId },
        { Key: 'IotRegion', Value: region },
      ],
    })
  );

  await iam.send(
    new PutUserPolicyCommand({
      UserName: chosenName,
      PolicyName: IOT_WEBHOOK_SUBSCRIBE_POLICY_NAME,
      PolicyDocument: JSON.stringify(buildIotSubscribePolicy(region, accountId, channelId)),
    })
  );

  const keyResp = await iam.send(new CreateAccessKeyCommand({ UserName: chosenName }));
  const accessKey = keyResp.AccessKey;
  if (!accessKey?.AccessKeyId || !accessKey?.SecretAccessKey) {
    throw new Error('AWS IAM did not return access key credentials.');
  }

  return {
    channelId,
    userName: chosenName,
    region,
    webhookUrl,
    iotEndpoint,
    iotTopic: buildIotTopicForChannel(channelId),
    clientPrefix: buildIotClientPrefixForChannel(channelId),
    accessKeyId: accessKey.AccessKeyId,
    secretAccessKey: accessKey.SecretAccessKey,
  };
};

export const recreateIotDeviceKey = async (account, channelIdInput, userNameInput) => {
  const { channelId, region, accountId, iotEndpoint, webhookUrl, iam } =
    await resolveChannelContext(account, channelIdInput);
  const userName = validateIamUserName(userNameInput);

  await iam.send(
    new PutUserPolicyCommand({
      UserName: userName,
      PolicyName: IOT_WEBHOOK_SUBSCRIBE_POLICY_NAME,
      PolicyDocument: JSON.stringify(buildIotSubscribePolicy(region, accountId, channelId)),
    })
  );

  const existingKeys = await iam.send(new ListAccessKeysCommand({ UserName: userName }));
  for (const k of existingKeys.AccessKeyMetadata || []) {
    if (k.AccessKeyId) {
      await iam.send(
        new DeleteAccessKeyCommand({
          UserName: userName,
          AccessKeyId: k.AccessKeyId,
        })
      );
    }
  }

  const keyResp = await iam.send(new CreateAccessKeyCommand({ UserName: userName }));
  const accessKey = keyResp.AccessKey;
  if (!accessKey?.AccessKeyId || !accessKey?.SecretAccessKey) {
    throw new Error('AWS IAM did not return recreated access key credentials.');
  }

  return {
    channelId,
    userName,
    region,
    webhookUrl,
    iotEndpoint,
    iotTopic: buildIotTopicForChannel(channelId),
    clientPrefix: buildIotClientPrefixForChannel(channelId),
    accessKeyId: accessKey.AccessKeyId,
    secretAccessKey: accessKey.SecretAccessKey,
  };
};

export const revokeIotDeviceKey = async (account, userName) => {
  await revokeBucketIamUser(account, userName);
};

export const sendTestIotWebhook = async ({
  webhookUrl,
  merchantCode = 'TESTSHOP',
  clientTransactionId = '',
}) => {
  const target = String(webhookUrl || '').trim();
  if (!target.startsWith('https://')) {
    throw new Error('Webhook URL must be a valid https:// URL.');
  }

  const resolvedTxId =
    String(clientTransactionId || '').trim() || `test-tx-${crypto.randomUUID()}`;
  const body = JSON.stringify({
    id: `evt-${Date.now()}`,
    event_type: 'solo.transaction.updated',
    payload: {
      client_transaction_id: resolvedTxId,
      merchant_code: String(merchantCode || 'TESTSHOP').trim() || 'TESTSHOP',
      status: 'successful',
    },
  });

  const url = new URL(target);
  const startedAt = Date.now();

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || 443,
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body, 'utf8'),
        },
        timeout: 10000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const latencyMs = Date.now() - startedAt;
          const responseBody = Buffer.concat(chunks).toString('utf8');
          const statusCode = res.statusCode || 0;
          resolve({
            ok: statusCode >= 200 && statusCode < 300,
            statusCode,
            latencyMs,
            clientTransactionId: resolvedTxId,
            responseBody,
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Webhook test request timed out after 10s.'));
    });
    req.on('error', (err) => reject(err));
    req.write(body);
    req.end();
  });
};

export const decommissionIotSecurityWarning = async (account, kind, resourceId) => {
  const { apigw, iot } = createClients(account);
  const cleanId = String(resourceId || '').trim();
  if (!cleanId) {
    throw new Error('Resource identifier is required.');
  }

  if (kind === 'unvalidated-legacy-api') {
    await apigw.send(new DeleteRestApiCommand({ restApiId: cleanId }));
    return `Deleted legacy API Gateway REST API "${cleanId}".`;
  }

  if (kind === 'wildcard-iot-policy') {
    const targetsResp = await iot.send(new ListTargetsForPolicyCommand({ policyName: cleanId }));
    for (const target of targetsResp.targets || []) {
      await iot.send(
        new DetachPolicyCommand({
          policyName: cleanId,
          target,
        })
      );
    }
    const versionsResp = await iot.send(new ListPolicyVersionsCommand({ policyName: cleanId }));
    for (const ver of versionsResp.policyVersions || []) {
      if (ver.versionId && !ver.isDefaultVersion) {
        await iot.send(
          new DeletePolicyVersionCommand({
            policyName: cleanId,
            policyVersionId: ver.versionId,
          })
        );
      }
    }
    await iot.send(new DeletePolicyCommand({ policyName: cleanId }));
    return `Detached and deleted wildcard IoT Policy "${cleanId}".`;
  }

  throw new Error(`Unsupported security warning kind "${kind}".`);
};
