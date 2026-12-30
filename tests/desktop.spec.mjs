import { mkdirSync } from 'fs';
import { test, expect } from '@playwright/test';
import {
  DUMMY_PROFILES,
  DUMMY_HOSTED_ZONES,
  DUMMY_DNS_RECORDS,
  DUMMY_SECURITY_GROUPS,
  DUMMY_EC2_INSTANCES,
  DUMMY_ELASTIC_IPS,
  DUMMY_INBOUND_RULES,
  DUMMY_BUCKETS,
  DUMMY_S3_OBJECTS,
  DUMMY_BUCKET_IAM_USERS,
  DUMMY_RECREATED_CREDENTIAL,
  DUMMY_SES_IDENTITIES,
  DUMMY_SES_SENDER_KEYS,
  DUMMY_SES_RULE_SETS,
  DUMMY_SES_RECEIPT_RULES,
  DUMMY_IOT_WEBHOOK_OVERVIEW,
  DUMMY_IOT_DEVICE_KEYS,
  DUMMY_COST_OVERVIEW,
  DUMMY_SERVICE_COST_DETAIL,
  DUMMY_INVOICES_OVERVIEW,
  DUMMY_DOMAIN_CHECK_RESULT,
  DUMMY_TLD_PRICES,
  DUMMY_REGISTERED_DOMAINS_OVERVIEW,
  DUMMY_NOTIFICATIONS_OVERVIEW,
  DUMMY_NOTIFICATION_DETAIL,
} from './fixtures/dummyData.mjs';

mkdirSync('docs', { recursive: true });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(
    ({
      profiles,
      zones,
      records,
      groups,
      ec2Instances,
      elasticIps,
      rules,
      buckets,
      objects,
      iamUsers,
      recreatedCred,
      sesIdentities,
      sesSenderKeys,
      sesRuleSets,
      sesReceiptRules,
      iotOverview,
      iotDeviceKeys,
      costOverview,
      serviceCostDetail,
      invoicesOverview,
      domainCheckResult,
      tldPrices,
      registeredDomainsOverview,
      notificationsOverview,
      notificationDetail,
    }) => {
      let currentProfiles = structuredClone(profiles);
      let currentRecords = structuredClone(records);
      let currentBuckets = structuredClone(buckets);
      let currentUsers = structuredClone(iamUsers);
      let currentSes = structuredClone(sesIdentities);
      let currentSesKeys = structuredClone(sesSenderKeys);
      let currentRuleSets = structuredClone(sesRuleSets);
      let currentRulesBySet = {
        stdweed2b: structuredClone(sesReceiptRules),
        'staging-archive': [],
      };
      let currentInstances = structuredClone(ec2Instances);
      let currentEips = structuredClone(elasticIps);
      let currentIotOverview = structuredClone(iotOverview);
      let currentIotKeys = structuredClone(iotDeviceKeys);
      let currentOwnedDomains = structuredClone(registeredDomainsOverview);
      let vaultPin = '482910';
      let hasPin = true;
      let unlocked = false;

      window.__TAURI_INTERNALS__ = {
        transformCallback: () => 0,
        invoke: async (cmd, args = {}) => {
          switch (cmd) {
            case 'get_auth_status':
              return {
                hasPin,
                unlocked: !hasPin || unlocked,
                vaultPath: '~/.awsmanager/auth.enc.json',
                saltPreview: hasPin ? 'a9f3c18b...' : null,
                pinHashPreview: hasPin ? '7e4d20b8f12c...' : null,
              };
            case 'unlock_with_pin': {
              const pin = String(args.pin || '').trim();
              if (!/^\d{6}$/.test(pin)) {
                throw 'PIN must be exactly 6 digits (0-9).';
              }
              if (hasPin && pin !== vaultPin) {
                throw 'Incorrect 6-digit PIN. Salted PIN hash verification failed.';
              }
              unlocked = true;
              return currentProfiles;
            }
            case 'lock_auth_session': {
              unlocked = false;
              return {
                hasPin,
                unlocked: false,
                vaultPath: '~/.awsmanager/auth.enc.json',
                saltPreview: hasPin ? 'a9f3c18b...' : null,
                pinHashPreview: hasPin ? '7e4d20b8f12c...' : null,
              };
            }
            case 'list_profiles':
              if (hasPin && !unlocked) {
                throw 'Auth vault is locked. Enter your 6-digit PIN to unlock.';
              }
              return currentProfiles;
            case 'add_profile': {
              const inp = args.input || {};
              if (!hasPin) {
                const pin = String(inp.pin || '').trim();
                if (!/^\d{6}$/.test(pin)) {
                  throw 'A 6-digit PIN is required when creating the first account to encrypt auth data.';
                }
                vaultPin = pin;
                hasPin = true;
                unlocked = true;
              }
              const created = {
                id: `account-${currentProfiles.length + 1}`,
                name: inp.profile,
                profile: inp.profile,
                region: inp.region || 'us-east-1',
                accessKeyId: inp.accessKeyId,
                secretAccessKey: inp.secretAccessKey,
                sessionToken: inp.sessionToken || '',
              };
              currentProfiles.push(created);
              return currentProfiles;
            }
            case 'remove_profile': {
              currentProfiles = currentProfiles.filter((p) => p.profile !== args.profileName);
              if (currentProfiles.length === 0) {
                hasPin = false;
                unlocked = true;
              }
              return currentProfiles;
            }
            case 'list_hosted_zones':
              return zones;
            case 'list_dns_records':
              return currentRecords;
            case 'create_dns_record': {
              const rec = args.record || {};
              const zoneBase = String(args.zoneName || 'example.com.').replace(/\.$/, '');
              const rawName = String(rec.name || '').trim();
              const formattedName =
                !rawName || rawName === '@' ? `${zoneBase}.` : `${rawName}.${zoneBase}.`;
              const joinedValue = String(rec.value || '')
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter(Boolean)
                .join(', ');
              currentRecords.push({
                name: formattedName,
                type: rec.type,
                value: joinedValue,
                ttl: rec.ttl,
              });
              return null;
            }
            case 'delete_dns_record': {
              const rec = args.record || {};
              currentRecords = currentRecords.filter(
                (r) => !(r.name === rec.name && r.type === rec.type && r.value === rec.value)
              );
              return null;
            }
            case 'list_security_groups':
              return groups;
            case 'list_inbound_rules':
              return rules;
            case 'list_ec2_instances':
              return currentInstances;
            case 'list_elastic_ips':
              return currentEips;
            case 'set_ec2_reboot_lock': {
              currentInstances = currentInstances.map((inst) =>
                inst.instanceId === args.instanceId
                  ? { ...inst, rebootLock: Boolean(args.locked) }
                  : inst
              );
              return args.locked
                ? `Reboot Lock enabled for instance ${args.instanceId} (Tag RebootLock=true).`
                : `Reboot Lock disabled for instance ${args.instanceId}.`;
            }
            case 'reboot_ec2_instance': {
              const target = currentInstances.find((i) => i.instanceId === args.instanceId);
              if (target?.rebootLock) {
                throw `Instance ${args.instanceId} has Reboot Lock enabled. Unlock it before attempting to reboot.`;
              }
              return `Reboot initiated for EC2 instance ${args.instanceId}.`;
            }
            case 'start_ec2_instance': {
              currentInstances = currentInstances.map((inst) =>
                inst.instanceId === args.instanceId ? { ...inst, state: 'running' } : inst
              );
              return `Start initiated for EC2 instance ${args.instanceId}.`;
            }
            case 'stop_ec2_instance': {
              const target = currentInstances.find((i) => i.instanceId === args.instanceId);
              if (target?.rebootLock) {
                throw `Instance ${args.instanceId} has Reboot Lock enabled. Unlock it before attempting to stop.`;
              }
              currentInstances = currentInstances.map((inst) =>
                inst.instanceId === args.instanceId ? { ...inst, state: 'stopped' } : inst
              );
              return `Stop initiated for EC2 instance ${args.instanceId}.`;
            }
            case 'allocate_elastic_ip': {
              const created = {
                allocationId: `eipalloc-0a1b2c3d4e5f6000${currentEips.length + 1}`,
                publicIp: '35.158.112.90',
                name: args.name || '-',
                associationId: null,
                instanceId: null,
                instanceName: null,
                privateIp: '-',
                networkInterfaceId: '-',
                domain: 'vpc',
                publicIpv4Pool: 'amazon',
                networkBorderGroup: 'eu-central-1',
              };
              currentEips.push(created);
              return created;
            }
            case 'associate_elastic_ip': {
              const inst = currentInstances.find((i) => i.instanceId === args.instanceId);
              currentEips = currentEips.map((e) =>
                e.allocationId === args.allocationId
                  ? {
                      ...e,
                      associationId: 'eipassoc-0987654321fed9999',
                      instanceId: args.instanceId,
                      instanceName: inst?.name || null,
                      privateIp: inst?.privateIp || '-',
                    }
                  : e
              );
              return `Associated Elastic IP (${args.allocationId}) with instance ${args.instanceId}.`;
            }
            case 'disassociate_elastic_ip': {
              currentEips = currentEips.map((e) =>
                e.associationId === args.associationId
                  ? {
                      ...e,
                      associationId: null,
                      instanceId: null,
                      instanceName: null,
                      privateIp: '-',
                    }
                  : e
              );
              return `Disassociated Elastic IP (association ${args.associationId}).`;
            }
            case 'update_elastic_ip_reverse_dns': {
              const normalized = (args.domainName || '').trim().replace(/\.$/, '');
              currentEips = currentEips.map((e) =>
                e.allocationId === args.allocationId
                  ? {
                      ...e,
                      ptrRecord: normalized ? `${normalized}.` : null,
                      ptrUpdateStatus: null,
                    }
                  : e
              );
              return `Updated Reverse DNS (PTR) for Elastic IP ${args.allocationId} to "${normalized}".`;
            }
            case 'reset_elastic_ip_reverse_dns': {
              currentEips = currentEips.map((e) =>
                e.allocationId === args.allocationId
                  ? { ...e, ptrRecord: null, ptrUpdateStatus: null }
                  : e
              );
              return `Cleared Reverse DNS (PTR) record for Elastic IP ${args.allocationId}.`;
            }
            case 'release_elastic_ip': {
              const target = currentEips.find((e) => e.allocationId === args.allocationId);
              const ptr = target?.ptrRecord;
              currentEips = currentEips.filter((e) => e.allocationId !== args.allocationId);
              return ptr
                ? `Cleared Reverse DNS (${ptr}) and released Elastic IP ${args.allocationId}.`
                : `Released Elastic IP ${args.allocationId}.`;
            }
            case 'list_buckets':
              return currentBuckets;
            case 'set_bucket_cors': {
              const enabled = Boolean(args.enabled);
              const summary = enabled ? 'GET · *' : '';
              currentBuckets = currentBuckets.map((b) =>
                b.name === args.bucketName
                  ? { ...b, corsEnabled: enabled, corsSummary: summary }
                  : b
              );
              return {
                bucketName: args.bucketName,
                corsEnabled: enabled,
                corsSummary: summary,
                message: enabled
                  ? `Enabled browser read-only CORS (GET · * · ExposeHeaders: x-amz-bucket-region) on "${args.bucketName}".`
                  : `Disabled CORS on bucket "${args.bucketName}".`,
              };
            }
            case 'list_bucket_objects':
              return objects;
            case 'get_bucket_region':
              return 'eu-central-1';
            case 'list_bucket_iam_users':
              return currentUsers.filter((u) => u.bucketName === args.bucketName);
            case 'create_bucket_iam_user': {
              if (
                args.role === 'put-only' &&
                currentUsers.some(
                  (u) => u.bucketName === args.bucketName && u.role === 'put-only'
                )
              ) {
                throw 'Only one write (put-only) key/user is allowed per bucket.';
              }
              const name =
                args.customUserName?.trim() ||
                `${args.bucketName}-${args.role === 'put-only' ? 'put' : `read-${currentUsers.length + 1}`}`;
              const created = {
                bucketName: args.bucketName,
                userName: name,
                role: args.role,
                roleLabel:
                  args.role === 'put-only'
                    ? 'Put Only (no read, no delete)'
                    : 'Read Only (no put, no delete)',
                accessKeyId: 'AKIANEWKEY0000EXAMPLE',
                secretAccessKey: 'newSecretKeyValue000000000000000000EXAMPLE',
              };
              currentUsers.push({
                bucketName: args.bucketName,
                userName: name,
                role: args.role,
                roleLabel: created.roleLabel,
                createdAt: '2026-11-21T08:00:00Z',
                accessKeys: [
                  {
                    accessKeyId: created.accessKeyId,
                    status: 'Active',
                    createDate: '2026-11-21T08:00:00Z',
                  },
                ],
              });
              return created;
            }
            case 'recreate_bucket_iam_user': {
              currentUsers = currentUsers.map((u) =>
                u.userName === args.userName
                  ? {
                      ...u,
                      accessKeys: [
                        {
                          accessKeyId: recreatedCred.accessKeyId,
                          status: 'Active',
                          createDate: '2026-11-21T08:45:00Z',
                        },
                      ],
                    }
                  : u
              );
              return {
                ...recreatedCred,
                bucketName: args.bucketName,
                userName: args.userName,
                role: args.role,
              };
            }
            case 'revoke_bucket_iam_user': {
              currentUsers = currentUsers.filter((u) => u.userName !== args.userName);
              return null;
            }
            case 'list_ses_identities':
              return currentSes;
            case 'create_ses_identity': {
              const isEmail = args.identityName.includes('@');
              currentSes.push({
                identityName: args.identityName,
                identityType: isEmail ? 'EMAIL_ADDRESS' : 'DOMAIN',
                typeLabel: isEmail ? 'Email' : 'Domain',
                verificationStatus: 'PENDING',
                dkimStatus: 'PENDING',
                sendingEnabled: false,
              });
              return args.identityName;
            }
            case 'delete_ses_identity': {
              currentSes = currentSes.filter((i) => i.identityName !== args.identityName);
              return null;
            }
            case 'resend_ses_verification_email': {
              return `Verification email resent to "${args.identityName}". Check the inbox and click the provided link.`;
            }
            case 'publish_ses_dkim_records': {
              return `Published 3 DKIM CNAME records for "${args.domain}" to Route53 zone "example.com." (prod-aws).`;
            }
            case 'publish_ses_mx_record': {
              currentSes = currentSes.map((i) =>
                i.identityName === args.domain
                  ? {
                      ...i,
                      mxRecordPublished: true,
                      mxExistingValue: '10 inbound-smtp.eu-central-1.amazonaws.com',
                    }
                  : i
              );
              return `Published SES inbound MX record (10 inbound-smtp.eu-central-1.amazonaws.com) for "${args.domain}" to Route53 zone "example.com." (prod-aws).`;
            }
            case 'list_ses_sender_keys': {
              return currentSesKeys.filter((k) => k.identityName === args.identityName);
            }
            case 'create_ses_sender_key': {
              const name =
                args.customUserName?.trim() ||
                `ses-alerts-example-com-${currentSesKeys.length + 1}`;
              const keyId = `AKIASMTPNEW000${currentSesKeys.length + 1}EXMP`;
              const created = {
                identityName: args.identityName,
                userName: name,
                region: 'eu-central-1',
                smtpHost: 'email-smtp.eu-central-1.amazonaws.com',
                smtpPort: 587,
                smtpUsername: keyId,
                smtpPassword: 'BNExampleSigV4DerivedSmtpPassword000000000000=',
                accessKeyId: keyId,
                secretAccessKey: 'exampleSecretKey000000000000000000000000',
              };
              currentSesKeys.push({
                identityName: args.identityName,
                userName: name,
                region: 'eu-central-1',
                smtpHost: created.smtpHost,
                smtpPort: 587,
                policyName: 'AmazonSesSendingAccess',
                createdAt: '2026-11-21T12:00:00Z',
                lastUsedAt: 'Never',
                accessKeys: [
                  {
                    accessKeyId: keyId,
                    status: 'Active',
                    createDate: '2026-11-21T12:00:00Z',
                    lastUsedDate: 'Never',
                  },
                ],
              });
              return created;
            }
            case 'recreate_ses_sender_key': {
              return {
                identityName: args.identityName,
                userName: args.userName,
                region: 'eu-central-1',
                smtpHost: 'email-smtp.eu-central-1.amazonaws.com',
                smtpPort: 587,
                smtpUsername: 'AKIASMTPROTATED99EXMP',
                smtpPassword: 'BNRotatedSigV4DerivedSmtpPassword00000000000=',
                accessKeyId: 'AKIASMTPROTATED99EXMP',
                secretAccessKey: 'rotatedSecretKey000000000000000000000000',
              };
            }
            case 'revoke_ses_sender_key': {
              currentSesKeys = currentSesKeys.filter((k) => k.userName !== args.userName);
              return null;
            }
            case 'test_ses_smtp_send': {
              const inp = args.input || {};
              return `SMTP test email sent from "${inp.fromEmail}" to "${inp.toEmail}" via ${inp.smtpHost}:${inp.smtpPort} (250 Ok 01070193example).`;
            }
            case 'list_ses_receipt_rule_sets': {
              return currentRuleSets;
            }
            case 'describe_ses_receipt_rule_set': {
              const set = currentRuleSets.find((s) => s.name === args.ruleSetName);
              return {
                name: args.ruleSetName,
                createdTimestamp: set?.createdTimestamp || '2026-04-14T09:30:00Z',
                isActive: Boolean(set?.isActive),
                rules: currentRulesBySet[args.ruleSetName] || [],
              };
            }
            case 'create_ses_receipt_rule_set': {
              const name = args.ruleSetName;
              if (args.setActive) {
                currentRuleSets = currentRuleSets.map((s) => ({ ...s, isActive: false }));
              }
              currentRuleSets.push({
                name,
                createdTimestamp: '2026-12-06T09:00:00Z',
                isActive: Boolean(args.setActive),
              });
              currentRulesBySet[name] = [];
              return `Created SES receipt rule set "${name}".`;
            }
            case 'set_active_ses_receipt_rule_set': {
              currentRuleSets = currentRuleSets.map((s) => ({
                ...s,
                isActive: s.name === args.ruleSetName,
              }));
              return args.ruleSetName
                ? `Activated SES receipt rule set "${args.ruleSetName}".`
                : 'Deactivated active SES receipt rule set.';
            }
            case 'delete_ses_receipt_rule_set': {
              currentRuleSets = currentRuleSets.filter((s) => s.name !== args.ruleSetName);
              delete currentRulesBySet[args.ruleSetName];
              return `Deleted SES receipt rule set "${args.ruleSetName}".`;
            }
            case 'create_ses_receipt_rule': {
              const inp = args.input || {};
              const rules = currentRulesBySet[args.ruleSetName] || [];
              const fwdAction =
                inp.forwardEnabled && (inp.forwardTo || []).length > 0
                  ? {
                      functionName: `awsmanager-ses-fwd-${String(inp.name || 'rule').replace(/[^a-z0-9]/gi, '-').toLowerCase()}-1234abcd`,
                      functionArn: `arn:aws:lambda:eu-central-1:123456789012:function:awsmanager-ses-fwd-${String(inp.name || 'rule').replace(/[^a-z0-9]/gi, '-').toLowerCase()}-1234abcd`,
                      forwardTo: inp.forwardTo || [],
                      forwardFrom: inp.forwardFrom || '',
                      subjectPrefix: inp.forwardSubjectPrefix || '',
                      deleteAfterForward: Boolean(inp.forwardDeleteFromS3),
                      runtime: 'nodejs26.x',
                      runtimeOutdated: false,
                    }
                  : null;
              rules.push({
                name: inp.name,
                enabled: Boolean(inp.enabled),
                tlsPolicy: inp.tlsPolicy === 'Require' ? 'Require' : 'Optional',
                scanEnabled: Boolean(inp.scanEnabled),
                recipients: inp.recipients || [],
                s3Action: {
                  bucketName: inp.bucketName,
                  objectKeyPrefix: inp.objectKeyPrefix || '',
                  kmsKeyArn: inp.kmsKeyArn || (inp.encryptMessage ? 'arn:aws:kms:eu-central-1:123456789012:alias/aws/ses' : ''),
                  iamRoleArn: inp.iamRoleArn || '',
                  topicArn: inp.topicArn || '',
                },
                forwardAction: fwdAction,
                otherActionTypes: [],
              });
              currentRulesBySet[args.ruleSetName] = rules;
              const fwdSuffix = fwdAction
                ? ` and forwarding to ${fwdAction.forwardTo.join(', ')}${fwdAction.deleteAfterForward ? ' (auto-deleting from S3)' : ''}`
                : '';
              const policySuffix = inp.ensureBucketPolicy
                ? ` (Applied AllowSESPuts bucket policy to S3 bucket "${inp.bucketName}".)`
                : '';
              return `Created SES receipt rule "${inp.name}" delivering to s3://${inp.bucketName}${fwdSuffix}${policySuffix}.`;
            }
            case 'update_ses_receipt_rule': {
              const inp = args.input || {};
              const rules = currentRulesBySet[args.ruleSetName] || [];
              const fwdAction =
                inp.forwardEnabled && (inp.forwardTo || []).length > 0
                  ? {
                      functionName: `awsmanager-ses-fwd-${String(inp.name || 'rule').replace(/[^a-z0-9]/gi, '-').toLowerCase()}-1234abcd`,
                      functionArn: `arn:aws:lambda:eu-central-1:123456789012:function:awsmanager-ses-fwd-${String(inp.name || 'rule').replace(/[^a-z0-9]/gi, '-').toLowerCase()}-1234abcd`,
                      forwardTo: inp.forwardTo || [],
                      forwardFrom: inp.forwardFrom || '',
                      subjectPrefix: inp.forwardSubjectPrefix || '',
                      deleteAfterForward: Boolean(inp.forwardDeleteFromS3),
                      runtime: 'nodejs26.x',
                      runtimeOutdated: false,
                    }
                  : null;
              currentRulesBySet[args.ruleSetName] = rules.map((r) =>
                r.name === inp.name
                  ? {
                      ...r,
                      enabled: Boolean(inp.enabled),
                      tlsPolicy: inp.tlsPolicy === 'Require' ? 'Require' : 'Optional',
                      scanEnabled: Boolean(inp.scanEnabled),
                      recipients: inp.recipients || [],
                      s3Action: {
                        bucketName: inp.bucketName,
                        objectKeyPrefix: inp.objectKeyPrefix || '',
                        kmsKeyArn: inp.kmsKeyArn || (inp.encryptMessage ? 'arn:aws:kms:eu-central-1:123456789012:alias/aws/ses' : ''),
                        iamRoleArn: inp.iamRoleArn || '',
                        topicArn: inp.topicArn || '',
                      },
                      forwardAction: fwdAction,
                    }
                  : r
              );
              return `Updated SES receipt rule "${inp.name}" (s3://${inp.bucketName}).`;
            }
            case 'toggle_ses_receipt_rule': {
              const rules = currentRulesBySet[args.ruleSetName] || [];
              currentRulesBySet[args.ruleSetName] = rules.map((r) =>
                r.name === args.ruleName ? { ...r, enabled: Boolean(args.enabled) } : r
              );
              return `${args.enabled ? 'Enabled' : 'Disabled'} SES receipt rule "${args.ruleName}".`;
            }
            case 'delete_ses_receipt_rule': {
              const rules = currentRulesBySet[args.ruleSetName] || [];
              currentRulesBySet[args.ruleSetName] = rules.filter((r) => r.name !== args.ruleName);
              return `Deleted SES receipt rule "${args.ruleName}".`;
            }
            case 'reorder_ses_receipt_rule_set': {
              const rules = currentRulesBySet[args.ruleSetName] || [];
              const byName = new Map(rules.map((r) => [r.name, r]));
              currentRulesBySet[args.ruleSetName] = (args.ruleNames || [])
                .map((n) => byName.get(n))
                .filter(Boolean);
              return `Reordered rules in "${args.ruleSetName}".`;
            }
            case 'ensure_ses_s3_bucket_policy': {
              return `Applied AllowSESPuts bucket policy to S3 bucket "${args.bucketName}".`;
            }
            case 'upgrade_ses_forwarder_runtime': {
              for (const setName of Object.keys(currentRulesBySet)) {
                currentRulesBySet[setName] = (currentRulesBySet[setName] || []).map((r) =>
                  r.forwardAction?.functionName === args.functionName
                    ? {
                        ...r,
                        forwardAction: {
                          ...r.forwardAction,
                          runtime: 'nodejs26.x',
                          runtimeOutdated: false,
                        },
                      }
                    : r
                );
              }
              return `Upgraded Lambda forwarder "${args.functionName}" runtime to nodejs26.x.`;
            }
            case 'get_iot_webhook_overview': {
              return structuredClone(currentIotOverview);
            }
            case 'create_iot_webhook_channel': {
              const chId = String(args.channelId || '').trim().toLowerCase();
              const secret = 'wh_99887766554433221100aabbccddeeff0011223344556677';
              const webhookUrl = `https://${currentIotOverview.relayApiId}.execute-api.${currentIotOverview.region}.amazonaws.com/v1/hooks/${chId}/${secret}`;
              const channel = {
                channelId: chId,
                channelResourceId: `res_${chId}`,
                secretResourceId: `sec_${chId}`,
                hookSecret: secret,
                webhookUrl,
                iotEndpoint: currentIotOverview.iotEndpoint,
                iotTopic: `pos420/webhooks/${chId}`,
                clientPrefix: `pos-${chId}`,
                region: currentIotOverview.region,
                keyCount: args.createInitialKey ? 1 : 0,
              };
              currentIotOverview.channels.push(channel);
              let deviceKey = null;
              if (args.createInitialKey) {
                const userName = args.customUserName?.trim() || `iot-${chId}`;
                deviceKey = {
                  channelId: chId,
                  userName,
                  region: currentIotOverview.region,
                  webhookUrl,
                  iotEndpoint: currentIotOverview.iotEndpoint,
                  iotTopic: channel.iotTopic,
                  clientPrefix: channel.clientPrefix,
                  accessKeyId: 'AKIAIOTCREATED00001',
                  secretAccessKey: 'iotCreatedSecretAccessKeyExample00000001',
                };
                currentIotKeys.push({
                  channelId: chId,
                  userName,
                  region: currentIotOverview.region,
                  iotEndpoint: currentIotOverview.iotEndpoint,
                  iotTopic: channel.iotTopic,
                  clientPrefix: channel.clientPrefix,
                  webhookUrl,
                  policyName: 'Pos420IotWebhookSubscribe',
                  createdAt: '2026-12-12 08:30',
                  lastUsedAt: 'Never',
                  accessKeys: [
                    {
                      accessKeyId: 'AKIAIOTCREATED00001',
                      status: 'Active',
                      createDate: '2026-12-12 08:30',
                      lastUsedDate: 'Never',
                    },
                  ],
                });
              }
              return { channel, deviceKey };
            }
            case 'rotate_iot_webhook_secret': {
              const chId = args.channelId;
              const secret = 'wh_rotated11223344556677889900aabbccddeeff0011223344';
              let updated = null;
              currentIotOverview.channels = currentIotOverview.channels.map((c) => {
                if (c.channelId !== chId) return c;
                updated = {
                  ...c,
                  hookSecret: secret,
                  webhookUrl: `https://${currentIotOverview.relayApiId}.execute-api.${currentIotOverview.region}.amazonaws.com/v1/hooks/${chId}/${secret}`,
                };
                return updated;
              });
              return updated;
            }
            case 'delete_iot_webhook_channel': {
              currentIotOverview.channels = currentIotOverview.channels.filter(
                (c) => c.channelId !== args.channelId
              );
              currentIotKeys = currentIotKeys.filter((k) => k.channelId !== args.channelId);
              return null;
            }
            case 'update_iot_stage_throttling': {
              currentIotOverview.stageRateLimit = Number(args.rateLimit);
              currentIotOverview.stageBurstLimit = Number(args.burstLimit);
              return null;
            }
            case 'list_iot_device_keys': {
              return currentIotKeys.filter((k) => k.channelId === args.channelId);
            }
            case 'create_iot_device_key': {
              const ch = currentIotOverview.channels.find((c) => c.channelId === args.channelId);
              const userName = args.customUserName?.trim() || `iot-${args.channelId}-2`;
              const created = {
                channelId: args.channelId,
                userName,
                region: currentIotOverview.region,
                webhookUrl: ch?.webhookUrl || '',
                iotEndpoint: currentIotOverview.iotEndpoint,
                iotTopic: `pos420/webhooks/${args.channelId}`,
                clientPrefix: `pos-${args.channelId}`,
                accessKeyId: 'AKIAIOTEXTRA0000001',
                secretAccessKey: 'iotExtraSecretAccessKeyExample0000000001',
              };
              currentIotKeys.push({
                channelId: args.channelId,
                userName,
                region: currentIotOverview.region,
                iotEndpoint: currentIotOverview.iotEndpoint,
                iotTopic: created.iotTopic,
                clientPrefix: created.clientPrefix,
                webhookUrl: created.webhookUrl,
                policyName: 'Pos420IotWebhookSubscribe',
                createdAt: '2026-12-12 08:35',
                lastUsedAt: 'Never',
                accessKeys: [
                  {
                    accessKeyId: created.accessKeyId,
                    status: 'Active',
                    createDate: '2026-12-12 08:35',
                    lastUsedDate: 'Never',
                  },
                ],
              });
              if (ch) ch.keyCount += 1;
              return created;
            }
            case 'recreate_iot_device_key': {
              const ch = currentIotOverview.channels.find((c) => c.channelId === args.channelId);
              return {
                channelId: args.channelId,
                userName: args.userName,
                region: currentIotOverview.region,
                webhookUrl: ch?.webhookUrl || '',
                iotEndpoint: currentIotOverview.iotEndpoint,
                iotTopic: `pos420/webhooks/${args.channelId}`,
                clientPrefix: `pos-${args.channelId}`,
                accessKeyId: 'AKIAIOTROTATED00001',
                secretAccessKey: 'iotRotatedSecretAccessKeyExample00000001',
              };
            }
            case 'revoke_iot_device_key': {
              currentIotKeys = currentIotKeys.filter((k) => k.userName !== args.userName);
              return null;
            }
            case 'send_test_iot_webhook': {
              const inp = args.input || {};
              return {
                ok: true,
                statusCode: 200,
                latencyMs: 17,
                clientTransactionId: inp.clientTransactionId || 'test-tx-123',
                responseBody: '{}',
              };
            }
            case 'decommission_iot_security_warning': {
              currentIotOverview.securityWarnings = currentIotOverview.securityWarnings.filter(
                (w) => w.resourceId !== args.resourceId
              );
              return `Detached and deleted wildcard IoT Policy "${args.resourceId}".`;
            }
            case 'get_cost_overview': {
              return {
                ...structuredClone(costOverview),
                period: args.period || 'mtd',
                groupBy: args.groupBy || 'SERVICE',
              };
            }
            case 'get_service_cost_details': {
              return {
                ...structuredClone(serviceCostDetail),
                serviceName: args.serviceName || serviceCostDetail.serviceName,
              };
            }
            case 'list_invoices': {
              return structuredClone(invoicesOverview);
            }
            case 'plugin:dialog|save': {
              return `/tmp/${args.options?.defaultPath || 'aws-invoice.pdf'}`;
            }
            case 'download_invoice_pdf': {
              return {
                invoiceId: args.invoiceId,
                savedPath: args.destinationPath,
                bytesWritten: 84210,
                supplementalCount: 0,
              };
            }
            case 'check_domain': {
              const q = String(args.query || '').trim().toLowerCase();
              const base = structuredClone(domainCheckResult);
              if (!q || q === 'cloudforge.dev' || q === 'cloudforge') {
                return base;
              }
              const domainName = q.includes('.') ? q : `${q}.com`;
              const tld = domainName.split('.').pop() || 'com';
              return {
                ...base,
                query: q,
                domainName,
                tld,
              };
            }
            case 'list_tld_prices': {
              return structuredClone(tldPrices);
            }
            case 'list_registered_domains': {
              return structuredClone(currentOwnedDomains);
            }
            case 'get_domain_contact_template': {
              return {
                firstName: 'Ada',
                lastName: 'Lovelace',
                contactType: 'COMPANY',
                organizationName: 'Acme Cloud GmbH',
                addressLine1: 'Friedrichstr. 123',
                addressLine2: '',
                city: 'Berlin',
                state: 'BE',
                countryCode: 'DE',
                zipCode: '10117',
                phoneNumber: '+49.30123456',
                email: 'domains@example.com',
              };
            }
            case 'register_domain': {
              const inp = args.input || {};
              const opId = 'op-2026-newreg01';
              currentOwnedDomains.domains.push({
                domainName: inp.domainName,
                autoRenew: Boolean(inp.autoRenew),
                transferLock: true,
                expiry: '2027-12-30T16:00:00Z',
              });
              currentOwnedDomains.operations.unshift({
                operationId: opId,
                domainName: inp.domainName,
                operationType: 'REGISTER_DOMAIN',
                status: 'SUBMITTED',
                statusFlag: '',
                message: 'Registration submitted to registry',
                submittedDate: '2026-12-30T16:00:00Z',
                lastUpdatedDate: '2026-12-30T16:00:00Z',
              });
              return {
                domainName: inp.domainName,
                operationId: opId,
                durationInYears: inp.durationInYears || 1,
                autoRenew: Boolean(inp.autoRenew),
                message: `Submitted registration for "${inp.domainName}" (${inp.durationInYears || 1} yr, auto-renew ${inp.autoRenew ? 'ON' : 'OFF'}). Operation ID: ${opId}. Route 53 will also create a hosted zone once registration completes.`,
              };
            }
            case 'list_notifications': {
              return structuredClone(notificationsOverview);
            }
            case 'get_notification_detail': {
              return structuredClone(notificationDetail);
            }
            default:
              return [];
          }
        },
      };
    },
    {
      profiles: DUMMY_PROFILES,
      zones: DUMMY_HOSTED_ZONES,
      records: DUMMY_DNS_RECORDS,
      groups: DUMMY_SECURITY_GROUPS,
      ec2Instances: DUMMY_EC2_INSTANCES,
      elasticIps: DUMMY_ELASTIC_IPS,
      rules: DUMMY_INBOUND_RULES,
      buckets: DUMMY_BUCKETS,
      objects: DUMMY_S3_OBJECTS,
      iamUsers: DUMMY_BUCKET_IAM_USERS,
      recreatedCred: DUMMY_RECREATED_CREDENTIAL,
      sesIdentities: DUMMY_SES_IDENTITIES,
      sesSenderKeys: DUMMY_SES_SENDER_KEYS,
      sesRuleSets: DUMMY_SES_RULE_SETS,
      sesReceiptRules: DUMMY_SES_RECEIPT_RULES,
      iotOverview: DUMMY_IOT_WEBHOOK_OVERVIEW,
      iotDeviceKeys: DUMMY_IOT_DEVICE_KEYS,
      costOverview: DUMMY_COST_OVERVIEW,
      serviceCostDetail: DUMMY_SERVICE_COST_DETAIL,
      invoicesOverview: DUMMY_INVOICES_OVERVIEW,
      domainCheckResult: DUMMY_DOMAIN_CHECK_RESULT,
      tldPrices: DUMMY_TLD_PRICES,
      registeredDomainsOverview: DUMMY_REGISTERED_DOMAINS_OVERVIEW,
      notificationsOverview: DUMMY_NOTIFICATIONS_OVERVIEW,
      notificationDetail: DUMMY_NOTIFICATION_DETAIL,
    }
  );
});

test('Desktop App: Route53, EC2, S3 IAM Keys (multiple read / single write), QR modal & Accounts screenshots', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page).toHaveTitle('AWS Manager');
  await expect(page.locator('.brand-title')).toHaveText('AWS Manager');

  // 0. App launch asks for 6-digit PIN -> verify wrong PIN rejected by salted hash, then unlock
  await expect(page.getByText('Unlock PIN-Encrypted Auth Vault')).toBeVisible();
  await expect(page.getByText('7e4d20b8f12c...')).toBeVisible();
  const pinInput = page.getByLabel('6-Digit Security PIN');
  await pinInput.fill('000000');
  await page.getByRole('button', { name: /Unlock Vault/i }).click();
  await expect(
    page.getByText('Incorrect 6-digit PIN. Salted PIN hash verification failed.')
  ).toBeVisible();

  await pinInput.fill('482910');
  await page.getByRole('button', { name: /Unlock Vault/i }).click();
  await expect(page.getByText('PIN Unlocked')).toBeVisible();

  // 1. Route53 Hosted Zones -> click into example.com.
  await expect(page.getByText('example.com.')).toBeVisible();
  await page.getByText('example.com.').click();
  await expect(page.getByText('203.0.113.10')).toBeVisible();
  await expect(page.getByText('0 issue "letsencrypt.org"')).toBeVisible();
  await expect(page.getByText('1 . alpn="h3,h2"')).toBeVisible();
  await page.screenshot({ path: 'docs/desktop-route53.png' });

  // Test creating and deleting a multi-line CAA record
  await page.getByRole('button', { name: /Add Record/i }).click();
  await page.getByLabel('Record Type').selectOption('CAA');
  await page.getByPlaceholder('www', { exact: true }).fill('app');
  await page.getByLabel('Record Value').fill('0 issue "amazon.com"\n0 issuewild ";"');
  await page.getByRole('button', { name: 'Create Record' }).click();
  await expect(page.getByText('Created CAA record successfully.')).toBeVisible();
  const createdCaaRow = page.locator('tr', { hasText: '0 issue "amazon.com", 0 issuewild ";"' });
  await expect(createdCaaRow).toBeVisible();
  await createdCaaRow.locator('button.btn-danger').click();
  await page.locator('.modal').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('Deleted CAA record "app.example.com.".')).toBeVisible();
  await expect(createdCaaRow).toHaveCount(0);

  // Test creating and deleting an HTTPS (SVCB) HTTP/3 record
  await page.getByRole('button', { name: /Add Record/i }).click();
  await page.getByLabel('Record Type').selectOption('HTTPS');
  await page.getByPlaceholder('www', { exact: true }).fill('cdn');
  await page.getByLabel('Record Value').fill('1 . alpn="h3,h2" ipv4hint="203.0.113.10"');
  await page.getByRole('button', { name: 'Create Record' }).click();
  await expect(page.getByText('Created HTTPS record successfully.')).toBeVisible();
  const createdHttpsRow = page.locator('tr', {
    hasText: '1 . alpn="h3,h2" ipv4hint="203.0.113.10"',
  });
  await expect(createdHttpsRow).toBeVisible();
  await createdHttpsRow.locator('button.btn-danger').click();
  await page.locator('.modal').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('Deleted HTTPS record "cdn.example.com.".')).toBeVisible();
  await expect(createdHttpsRow).toHaveCount(0);

  // 2. EC2 Instances & Elastic IPs -> state, IP, reboot, reboot lock & Elastic IP list
  await page.getByRole('button', { name: /EC2 Instances & EIPs/i }).click();
  await expect(page.getByText('EC2 Instances (4)')).toBeVisible();
  await expect(page.getByText('Elastic IPs (3)')).toBeVisible();
  await expect(page.getByText('spare-failover-eip')).toBeVisible();
  await expect(page.getByText('52.59.210.77')).toBeVisible();
  await expect(page.getByText('mail.example.com.')).toBeVisible();
  const webInstRow = page.locator('tr', { hasText: 'i-0a1b2c3d4e5f60101' });
  await expect(webInstRow.getByText('Locked', { exact: true })).toBeVisible();
  await expect(webInstRow.getByRole('button', { name: /Reboot/i })).toBeDisabled();
  const apiInstRow = page.locator('tr', { hasText: 'i-0a1b2c3d4e5f60102' });
  await expect(apiInstRow.getByText('Unlocked', { exact: true })).toBeVisible();
  await expect(apiInstRow.getByRole('button', { name: /Reboot/i })).toBeEnabled();
  await page.screenshot({ path: 'docs/desktop-ec2-instances.png' });

  // Test Elastic IP Release auto-clearing Reverse DNS (PTR)
  const spareEipRow = page.locator('tr', { hasText: 'eipalloc-0a1b2c3d4e5f60003' });
  await spareEipRow.getByRole('button', { name: /Release/i }).click();
  await expect(page.getByText('Reverse DNS record will be cleared first')).toBeVisible();
  await page.getByRole('button', { name: /Clear PTR & Release/i }).click();
  await expect(
    page.getByText(
      'Cleared Reverse DNS (mail.example.com.) and released Elastic IP eipalloc-0a1b2c3d4e5f60003.'
    )
  ).toBeVisible();

  // Test toggling Reboot Lock and rebooting an unlocked instance
  await apiInstRow.getByRole('button', { name: /Reboot/i }).click();
  await expect(page.getByText('Reboot EC2 Instance')).toBeVisible();
  await page.getByRole('button', { name: /Reboot Instance/i }).click();
  await expect(
    page.getByText('Reboot initiated for EC2 instance i-0a1b2c3d4e5f60102.')
  ).toBeVisible();
  await apiInstRow.getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(
    page.getByText('Reboot Lock enabled for instance i-0a1b2c3d4e5f60102')
  ).toBeVisible();
  await expect(apiInstRow.getByRole('button', { name: /Reboot/i })).toBeDisabled();

  // 2b. EC2 Security Groups -> click into prod-web-sg
  await page.getByRole('button', { name: /EC2 Security Groups/i }).click();
  await expect(page.getByText('prod-web-sg')).toBeVisible();
  await page.getByText('prod-web-sg').click();
  await expect(page.getByText('Public HTTPS traffic')).toBeVisible();
  await page.screenshot({ path: 'docs/desktop-ec2.png' });

  // 3. S3 Buckets -> verify & toggle Browser CORS, then open IAM Keys modal for acme-backups-prod
  await page.getByRole('button', { name: /S3 Buckets/i }).click();
  await expect(page.getByText('acme-backups-prod')).toBeVisible();
  const backupRow = page.locator('tr', { hasText: 'acme-backups-prod' });
  await expect(backupRow.getByRole('button', { name: 'Toggle CORS for acme-backups-prod' })).toContainText('CORS On');

  const mobileUploadsRow = page.locator('tr', { hasText: 'acme-mobile-uploads' });
  const mobileCorsBtn = mobileUploadsRow.getByRole('button', { name: 'Toggle CORS for acme-mobile-uploads' });
  await expect(mobileCorsBtn).toContainText('CORS Off');
  await mobileCorsBtn.click();
  await expect(
    page.getByText(
      'Enabled browser read-only CORS (GET · * · ExposeHeaders: x-amz-bucket-region) on "acme-mobile-uploads".'
    )
  ).toBeVisible();
  await expect(mobileCorsBtn).toContainText('CORS On');
  await expect(mobileUploadsRow.getByText('GET · *')).toBeVisible();
  await mobileCorsBtn.click();
  await expect(page.getByText('Disabled CORS on bucket "acme-mobile-uploads".')).toBeVisible();
  await expect(mobileCorsBtn).toContainText('CORS Off');

  await backupRow.getByRole('button', { name: /Keys/i }).click();

  // Verify 1/1 write key cap (no Create Write Key button) and 3 read keys
  await expect(page.getByText('1 / 1')).toBeVisible();
  await expect(page.getByText('3 keys')).toBeVisible();
  await expect(page.getByRole('button', { name: /Create Write Key/i })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Add Read Key/i })).toBeVisible();
  await page.screenshot({ path: 'docs/desktop-s3-keys.png' });

  // 4. Recreate write key -> confirm -> QR credentials modal
  const writeRow = page.locator('tr', { hasText: 'acme-backups-prod-put' });
  await writeRow.getByRole('button', { name: /Recreate/i }).click();
  await expect(page.getByText('Recreate Access Key')).toBeVisible();
  await page.getByRole('button', { name: /Recreate Key/i }).click();
  await expect(page.getByText('AKIAWRITE9999ROTATED', { exact: true })).toBeVisible();
  await expect(page.locator('img[alt="S3 Bucket Credentials QR Code"]')).toBeVisible();
  await page.screenshot({ path: 'docs/desktop-s3-qr.png' });

  // Close QR modal and Keys modal
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Close' }).click();

  // 5. Amazon SES Identities (Domains & Email Addresses)
  await page.getByRole('button', { name: /Amazon SES/i }).click();
  await expect(page.getByText('Domains (3)')).toBeVisible();
  await expect(page.getByText('Email Addresses (3)')).toBeVisible();
  await expect(page.getByText('alerts@example.com')).toBeVisible();
  await expect(page.getByText('Action required')).toBeVisible();
  const pendingEmailRow = page.locator('tr', { hasText: 'dev-team@staging.example.com' });
  await expect(pendingEmailRow.getByText('Check inbox')).toBeVisible();
  await expect(pendingEmailRow.getByRole('button', { name: /Resend/i })).toBeVisible();
  const verifiedEmailRow = page.locator('tr', { hasText: 'alerts@example.com' });
  await expect(verifiedEmailRow.getByRole('button', { name: /Resend/i })).toHaveCount(0);
  await expect(verifiedEmailRow.getByRole('button', { name: /Publish MX/i })).toHaveCount(0);
  const mailDomainRow = page.locator('tr', { hasText: 'mail.example.com' });
  await expect(mailDomainRow.getByRole('button', { name: /Publish MX/i })).toHaveCount(0);
  const stagingDomainRow = page.locator('tr', { hasText: 'staging.example.com' }).first();
  await expect(stagingDomainRow.getByRole('button', { name: /Publish MX/i })).toBeVisible();
  await page.screenshot({ path: 'docs/desktop-ses.png' });

  // Test resending verification email for pending email identity
  await pendingEmailRow.getByRole('button', { name: /Resend/i }).click();
  await expect(
    page.getByText('Verification email resent to "dev-team@staging.example.com".')
  ).toBeVisible();

  // Test publishing SES inbound MX record directly (no existing MX) and with overwrite confirmation (existing MX)
  await stagingDomainRow.getByRole('button', { name: /Publish MX/i }).click();
  await expect(
    page.getByText('Published SES inbound MX record (10 inbound-smtp.eu-central-1.amazonaws.com)')
  ).toBeVisible();
  await expect(stagingDomainRow.getByRole('button', { name: /Publish MX/i })).toHaveCount(0);

  const rootDomainRow = page.locator('tr', { hasText: /^example\.com/ });
  await rootDomainRow.getByRole('button', { name: /Publish MX/i }).click();
  await expect(page.getByText('Replace Existing MX Record?')).toBeVisible();
  await expect(page.getByText('10 mail.example.com.')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();

  // 5b. SES Email SMTP Sender Keys (AmazonSesSendingAccess) & Integrated SMTP Send Tester
  await verifiedEmailRow.getByRole('button', { name: /Keys/i }).click();
  await expect(page.getByText('AmazonSesSendingAccess')).toBeVisible();
  await expect(page.getByText('ses-alerts-example-com')).toBeVisible();
  await expect(page.getByText('ses-alerts-ci-notifier')).toBeVisible();

  // Add a 3rd sender key for the same email (multiple allowed) -> opens credentials + QR modal -> test SMTP send
  await page.getByRole('button', { name: /Add Sender Key/i }).click();
  await page.getByRole('button', { name: /Create Key/i }).click();
  await expect(page.getByText('SMTP Sender Key Created — alerts@example.com')).toBeVisible();
  await expect(page.getByText('BNExampleSigV4DerivedSmtpPassword000000000000=')).toBeVisible();
  await expect(page.locator('img[alt="SES SMTP Credentials QR Code"]')).toBeVisible();
  await expect(
    page.getByText(/pos420settings.*backupemailreceiver, reconciliationemailreceiver/)
  ).toBeVisible();
  await page.getByRole('button', { name: /Test SMTP Send/i }).click();
  await expect(page.getByRole('button', { name: /Send Test Email/i })).toBeVisible();
  await page.getByRole('button', { name: /Send Test Email/i }).click();
  await expect(
    page.getByText('250 Ok 01070193example').first()
  ).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();

  // 5c. Amazon SES Email Receiving (Receipt Rule Sets, S3 Delivery & External Forwarding)
  await page.getByRole('button', { name: /Email Receiving \(S3 & Forwarding\)/i }).click();
  await expect(page.getByText('Active Rule Set')).toBeVisible();
  await expect(page.getByText('amygdalaai.com', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('acme-inbound-mail').first()).toBeVisible();
  await expect(page.getByText('founder@gmail.com').first()).toBeVisible();
  await expect(page.getByText('Auto-delete S3').first()).toBeVisible();
  await expect(page.getByText('Outdated Lambda Forwarder Runtime (1)')).toBeVisible();
  await page.screenshot({ path: 'docs/desktop-ses-receiving.png' });

  // Upgrade outdated nodejs22.x forwarder Lambda to nodejs26.x
  await page.getByRole('button', { name: /Upgrade.*to nodejs26\.x/i }).click();
  await expect(page.getByText(/Upgraded 1 SES forwarder Lambda to nodejs26\.x\./)).toBeVisible();
  await expect(page.getByText('Outdated Lambda Forwarder Runtime')).toHaveCount(0);
  await expect(page.getByText('nodejs26.x', { exact: true }).first()).toBeVisible();

  // Toggle legacy.example.com Disabled -> Enabled
  const legacyRuleRow = page.locator('tr', { hasText: 'legacy.example.com' });
  await legacyRuleRow.getByRole('button', { name: 'Disabled' }).click();
  await expect(page.getByText('Enabled SES receipt rule "legacy.example.com".')).toBeVisible();

  // Create a new S3 + External Forwarding receipt rule -> reorder -> delete
  await page.getByRole('button', { name: /Add Rule/i }).click();
  await page.getByPlaceholder('amygdalaai.com', { exact: true }).fill('newdomain.io');
  await page.getByPlaceholder('amygdalaai.com or user@amygdalaai.com').fill('newdomain.io');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByLabel('S3 Bucket', { exact: true }).selectOption('acme-inbound-mail');
  await page.getByPlaceholder('amygdalaai.com/', { exact: true }).fill('newdomain.io/');
  await page
    .getByLabel(/Forward received emails to external email address\(es\) outside AWS/i)
    .check();
  await page.getByPlaceholder('you@gmail.com, team@outlook.com').fill('ops@gmail.com');
  await page.getByRole('button', { name: /Add Target/i }).click();
  await page.getByPlaceholder('[Fwd]', { exact: true }).fill('[NewDomain]');
  await page.getByRole('button', { name: 'Create Rule' }).click();
  await expect(
    page.getByText(
      'Created SES receipt rule "newdomain.io" delivering to s3://acme-inbound-mail and forwarding to ops@gmail.com (auto-deleting from S3)'
    )
  ).toBeVisible();
  const newRuleRow = page.locator('tr', { hasText: 'newdomain.io' });
  await expect(newRuleRow).toBeVisible();
  await expect(newRuleRow.getByText('ops@gmail.com')).toBeVisible();
  await expect(newRuleRow.getByText('Auto-delete S3')).toBeVisible();
  await newRuleRow.getByTitle('Move rule up').click();
  await expect(page.getByText('Reordered rules in "stdweed2b".')).toBeVisible();
  await newRuleRow.getByTitle('Delete Receipt Rule').click();
  await page.locator('.modal').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('Deleted SES receipt rule "newdomain.io".')).toBeVisible();

  // 5d. IoT Webhooks (Zero-Lambda API Gateway -> AWS IoT Core WebSockets & Pos420 QR)
  await page.getByRole('button', { name: /IoT Webhooks/i }).click();
  await expect(page.getByText('pos420/webhooks/berlin-mitte')).toBeVisible();
  await expect(page.getByText('AllowAllIoT')).toBeVisible();
  await page.screenshot({ path: 'docs/desktop-iot-webhooks.png' });

  // Decommission legacy AllowAllIoT security audit warning
  await page.getByRole('button', { name: 'Decommission', exact: true }).click();
  await page.getByRole('button', { name: 'Decommission Now', exact: true }).click();
  await expect(
    page.getByText('Detached and deleted wildcard IoT Policy "AllowAllIoT".')
  ).toBeVisible();

  // Create a new shop webhook channel with initial POS WebSocket key & Pos420 QR modal + live push test
  await page.getByRole('button', { name: /Create Webhook Channel/i }).click();
  await page.getByPlaceholder('berlin-mitte or mk10cl2a').fill('hamburg-nord');
  await page.getByRole('button', { name: 'Create Channel', exact: true }).click();
  await expect(
    page.getByText('POS WebSocket Key & QR Ready — hamburg-nord')
  ).toBeVisible();
  await expect(
    page.locator('img[alt="Pos420 IoT Webhook Credentials QR Code"]')
  ).toBeVisible();
  await page.getByRole('button', { name: /Test Live Push/i }).click();
  await page.getByRole('button', { name: /Send Test Webhook/i }).click();
  await expect(page.getByText(/HTTP 200 \(17 ms\)/)).toBeVisible();
  await page.getByRole('button', { name: 'Done', exact: true }).click();

  // 5e. AWS Cost & Invoices (Cost Explorer details, forecast, usage drilldown & Invoice PDF download)
  await page.getByRole('button', { name: /Cost & Invoices/i }).click();
  await expect(page.getByText('$248.65')).toBeVisible();
  await expect(page.getByText('$257.20')).toBeVisible();
  await expect(page.getByText('Amazon Elastic Compute Cloud - Compute')).toBeVisible();
  await page.screenshot({ path: 'docs/desktop-cost.png' });

  // Drill down into EC2 service usage breakdown
  const ec2CostRow = page.locator('tr', { hasText: 'Amazon Elastic Compute Cloud - Compute' });
  await ec2CostRow.getByRole('button', { name: /Usage/i }).click();
  await expect(page.getByText('EUC1-BoxUsage:c6i.large')).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();

  // Switch to Invoices tab -> inspect details & download PDF
  await page.getByRole('tab', { name: /Invoices \(2\)/i }).click();
  await expect(page.getByRole('cell', { name: 'EU26-4819203' })).toBeVisible();
  await expect(page.getByText('€248.25').first()).toBeVisible();
  const invRow = page.locator('tr', { hasText: 'EU26-4819203' });
  await invRow.getByRole('button', { name: /PDF/i }).click();
  await expect(page.getByText(/Saved invoice EU26-4819203 PDF/)).toBeVisible();

  // 5f. Domain Tester & Registrar (Availability check, TLD pricing, contact prefill & buy flow)
  await page.getByRole('button', { name: /Domain Tester/i }).click();
  await page
    .getByPlaceholder(/Check domain availability & cost/i)
    .fill('cloudforge.dev');
  await page.getByRole('button', { name: /Check Domain/i }).click();
  await expect(page.getByText('cloudforge.dev', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Available to register via Amazon Route 53.')).toBeVisible();
  await expect(page.getByText('cloudforge.ai')).toBeVisible();
  await expect(page.getByText('$75.00').first()).toBeVisible();
  await page.screenshot({ path: 'docs/desktop-domain-tester.png' });

  // Open Buy modal -> prefill contact from existing domain -> confirm charge -> register
  await page.getByRole('button', { name: /Buy Domain \(\$14\.00\/yr\)/i }).click();
  await expect(page.getByText(/Real AWS purchase/i)).toBeVisible();
  await page.getByLabel(/Prefill Contact from Existing Domain/i).selectOption('example.com');
  await expect(page.getByLabel(/First Name/i)).toHaveValue('Ada');
  await expect(page.getByLabel(/Phone/i)).toHaveValue('+49.30123456');
  await page.getByLabel(/I confirm I want to register/i).check();
  await page.getByRole('button', { name: /Register Domain \(\$14\.00 USD\)/i }).click();
  await expect(page.getByText(/Submitted registration for "cloudforge\.dev"/)).toBeVisible();

  // Verify TLD Pricing tab and My Domains & Ops tab show newly submitted registration
  await page.getByRole('tab', { name: /TLD Pricing/i }).click();
  await expect(
    page.getByRole('region', { name: 'TLD Pricing Table' }).getByText('.de', { exact: true })
  ).toBeVisible();
  await page.getByRole('tab', { name: /My Domains & Ops/i }).click();
  await expect(page.getByText('op-2026-newreg01', { exact: true })).toBeVisible();

  // 5g. AWS Account Notifications (Topbar Bell + Notifications Center + Full Event Modal)
  const bellBtn = page.getByRole('button', { name: /Account Notifications \(2 alerts\)/i });
  await expect(bellBtn).toBeVisible();
  await bellBtn.click();
  await expect(
    page.getByText('[Action Required] AWS Lambda end of support for Node.js 22 [EU-CENTRAL-1]')
  ).toBeVisible();
  await expect(
    page.getByText('AWS Billing Statement Available — Invoice #EU26-4819203 (2026-11)')
  ).toBeVisible();
  await page.screenshot({ path: 'docs/desktop-notifications.png' });

  // Open full notification details modal
  const healthRow = page.locator('tr', { hasText: 'Node.js 22' });
  await healthRow.getByRole('button', { name: 'Read', exact: true }).click();
  await expect(page.getByText('View in AWS Health Dashboard')).toBeVisible();
  await expect(page.getByText(/Upgrade these functions to a supported Lambda runtime/)).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();

  // 6. AWS Accounts & IAM Permissions Guide
  await page.getByRole('button', { name: /AWS Accounts/i }).click();
  await expect(page.getByText('prod-aws')).toBeVisible();
  await page.getByRole('button', { name: /Minimum IAM Permissions/i }).click();
  await expect(page.getByText('IAMScopedUsersOnly')).toBeVisible();
  await expect(page.getByText('arn:aws:iam::*:user/s3-bucket-users/*')).toBeVisible();
  await expect(page.getByText('arn:aws:iam::*:user/ses-smtp-users/*')).toBeVisible();
  await expect(page.getByText('arn:aws:iam::*:user/iot-webhook-users/*')).toBeVisible();
  await expect(page.getByText('arn:aws:iam::*:role/iot-webhook-roles/*')).toBeVisible();
  await expect(page.getByText('arn:aws:iam::*:role/ses-forwarder-roles/*')).toBeVisible();
  await expect(page.getByText('arn:aws:lambda:*:*:function:awsmanager-ses-fwd-*')).toBeVisible();
  await expect(page.getByText('ApiGatewayV1RestApisOnly')).toBeVisible();
  await expect(page.getByText('arn:aws:apigateway:*::/restapis/*')).toBeVisible();
  await expect(page.getByText('ec2:DescribeInstances')).toBeVisible();
  await expect(page.getByText('ec2:RebootInstances')).toBeVisible();
  await expect(page.getByText('ec2:DescribeAddresses')).toBeVisible();
  await expect(page.getByText('ec2:*Address*Attribute')).toBeVisible();
  await expect(page.getByText('ses:CreateEmailIdentity')).toBeVisible();
  await expect(page.getByText('ses:*ReceiptRule*')).toBeVisible();
  await expect(page.getByText('s3:*BucketPolicy')).toBeVisible();
  await expect(page.getByText('s3:*BucketCORS')).toBeVisible();
  await expect(page.getByText('ce:GetCost*')).toBeVisible();
  await expect(page.getByText('invoicing:ListInvoiceSummaries')).toBeVisible();
  await expect(page.getByText('route53domains:RegisterDomain')).toBeVisible();
  await expect(page.getByText('notifications:List*')).toBeVisible();
  const policyText = await page.locator('pre.code-block').innerText();
  expect(policyText).not.toContain('"apigateway:*"');
  expect(policyText.replace(/\s+/g, '').length).toBeLessThanOrEqual(2048);
  await page.screenshot({ path: 'docs/desktop-accounts.png' });

  // 7. Test removing all accounts and creating the first account -> prompts for 6-digit encryption PIN
  for (const profName of ['prod-aws', 'staging-aws']) {
    const row = page.locator('tr', { hasText: profName });
    await row.locator('button.btn-danger').click();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
  }
  await expect(page.getByText('No AWS profiles configured')).toBeVisible();
  await page.getByRole('button', { name: /Add AWS Account/i }).click();
  await page.getByPlaceholder('default, prod, dev').fill('first-encrypted-aws');
  await page.getByPlaceholder('AKIA...').fill('AKIAFIRSTACCOUNT0001');
  await page.getByPlaceholder('Required').fill('firstAccountSecretKey00000000000000000001');
  await page.getByRole('button', { name: /Next: Set 6-Digit PIN/i }).click();
  await expect(page.getByText('Set 6-Digit Encryption PIN')).toBeVisible();
  await page.getByLabel('Create 6-Digit PIN').fill('654321');
  await page.getByLabel('Confirm 6-Digit PIN').fill('654321');
  await page.getByRole('button', { name: /Encrypt & Save Account/i }).click();
  await expect(
    page.getByText('Created 6-digit PIN (salted hash) and encrypted profile "first-encrypted-aws".')
  ).toBeVisible();
});
