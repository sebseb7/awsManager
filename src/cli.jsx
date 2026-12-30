import React, { useState, useEffect } from 'react';
import { render, useApp } from 'ink';
import App from './components/App.jsx';
import {
  getAuthStatus,
  unlockWithPin,
  validatePin,
  validateProfileName,
  getAwsProfiles,
  addAwsProfile,
  updateAwsProfile,
  removeAwsProfile,
} from './utils/profiles.js';
import { loadHostedZones, loadRecords, createRecord, deleteRecord as deleteRecordService } from './services/route53Service.js';
import {
  loadSecurityGroups,
  loadInboundRules,
  addInboundRule,
  deleteInboundRule as deleteRuleService,
  loadEc2Instances,
  loadElasticIps,
  rebootEc2Instance,
  startEc2Instance,
  stopEc2Instance,
  setEc2RebootLock,
  allocateElasticIp,
  associateElasticIp,
  disassociateElasticIp,
  releaseElasticIp,
  updateElasticIpReverseDns,
  resetElasticIpReverseDns,
} from './services/ec2Service.js';
import {
  loadBuckets,
  createBucket,
  deleteBucket as deleteBucketService,
  loadBucketObjects,
  uploadObject,
  downloadObject,
  deleteObject as deleteObjectService,
  getParentPrefix,
  validateBucketName,
  getBucketRegion,
  setBucketCors,
} from './services/s3Service.js';
import {
  createBucketIamUsers,
  resolveBucketIamUsers,
  listBucketIamUsers,
  createBucketIamUser,
  recreateBucketIamUser,
  revokeBucketIamUser,
} from './services/iamService.js';
import {
  loadSesIdentities,
  createSesIdentity as createSesIdentityService,
  resendSesVerificationEmail,
  publishSesDkimToRoute53,
  publishSesMxToRoute53,
  deleteSesIdentity as deleteSesIdentityService,
} from './services/sesService.js';
import {
  listSesSenderKeys,
  createSesSenderKey,
  recreateSesSenderKey,
  revokeSesSenderKey,
  sendSesSmtpTestEmail,
  getSesSmtpHost,
} from './services/sesSmtpService.js';
import {
  loadSesReceiptRuleSets,
  describeSesReceiptRuleSet,
  createSesReceiptRuleSet,
  setActiveSesReceiptRuleSet,
  createSesReceiptRule,
  updateSesReceiptRule,
  toggleSesReceiptRule,
  deleteSesReceiptRule,
  reorderSesReceiptRuleSet,
  ensureSesS3BucketPolicy,
  upgradeSesForwarderRuntime,
} from './services/sesReceivingService.js';
import {
  getIotWebhookOverview,
  createIotWebhookChannel,
  rotateIotWebhookSecret,
  deleteIotWebhookChannel,
  listIotDeviceKeys,
  createIotDeviceKey,
  recreateIotDeviceKey,
  revokeIotDeviceKey,
  sendTestIotWebhook,
  decommissionIotSecurityWarning,
} from './services/iotWebhookService.js';
import {
  loadCostOverview,
  loadServiceCostDetails,
  loadInvoices,
  downloadInvoicePdf,
} from './services/costService.js';
import {
  checkDomain,
  listTldPrices,
  listRegisteredDomains,
  getDomainContactTemplate,
  registerDomain,
} from './services/domainTesterService.js';
import {
  loadNotifications,
  loadNotificationDetail,
} from './services/notificationsService.js';
import { useKeyboardNavigation } from './hooks/useKeyboardNavigation.js';

const EMPTY_ACCOUNT_FORM = {
  profile: '',
  region: 'us-east-1',
  accessKeyId: '',
  secretAccessKey: '',
  sessionToken: '',
};

const CLI = () => {
  const [authStatus, setAuthStatus] = useState(() => getAuthStatus());
  // Navigation state: 'pin-unlock', 'resource', 'account', 'zone', 'records', 'sg', 'rules', 'manage-accounts'
  const [screen, setScreen] = useState(() => {
    const initial = getAuthStatus();
    return initial.hasPin && !initial.unlocked ? 'pin-unlock' : 'resource';
  });
  const [pinUnlockInput, setPinUnlockInput] = useState('');
  const [selectedResource, setSelectedResource] = useState(null);
  const [accounts, setAccounts] = useState(() => getAwsProfiles());
  const [selectedAccount, setSelectedAccount] = useState(null);

  // Account management state
  const [selectedAccountIndex, setSelectedAccountIndex] = useState(0);
  const [accountFormMode, setAccountFormMode] = useState(null); // null | 'add' | 'edit'
  const [editingProfile, setEditingProfile] = useState(null);
  const [accountFormData, setAccountFormData] = useState(EMPTY_ACCOUNT_FORM);
  const [showPinSetupModal, setShowPinSetupModal] = useState(false);
  const [pinSetupInput, setPinSetupInput] = useState('');
  const [pinSetupConfirmInput, setPinSetupConfirmInput] = useState('');
  const [statusMessage, setStatusMessage] = useState(null);
  
  // Route53 state
  const [hostedZones, setHostedZones] = useState([]);
  const [selectedZone, setSelectedZone] = useState(null);
  const [records, setRecords] = useState([]);
  const [showAddRecord, setShowAddRecord] = useState(false);
  const [newRecord, setNewRecord] = useState({
    name: '',
    value: '',
    ttl: 300,
    type: 'A',
  });
  
  // EC2 Security Group state
  const [securityGroups, setSecurityGroups] = useState([]);
  const [selectedGroup, setSelectedGroup] = useState(null);
  const [rules, setRules] = useState([]);
  const [showAddRule, setShowAddRule] = useState(false);
  const [ruleData, setRuleData] = useState({
    protocol: 'tcp',
    fromPort: 80,
    toPort: 80,
    source: '0.0.0.0/0',
    description: '',
  });

  // EC2 Instances & Elastic IPs state
  const [ec2Instances, setEc2Instances] = useState([]);
  const [elasticIps, setElasticIps] = useState([]);
  const [selectedEc2Index, setSelectedEc2Index] = useState(0);
  const [showEc2DetailsModal, setShowEc2DetailsModal] = useState(false);
  const [showAllocateEipModal, setShowAllocateEipModal] = useState(false);
  const [newEipName, setNewEipName] = useState('');
  const [showAssociateEipModal, setShowAssociateEipModal] = useState(false);
  const [associateInstanceIdx, setAssociateInstanceIdx] = useState(0);
  const [showPtrEipModal, setShowPtrEipModal] = useState(false);
  const [eipPtrInput, setEipPtrInput] = useState('');
  const [ec2ConfirmAction, setEc2ConfirmAction] = useState(null);

  // S3 state
  const [buckets, setBuckets] = useState([]);
  const [selectedBucket, setSelectedBucket] = useState(null);
  const [selectedBucketIndex, setSelectedBucketIndex] = useState(0);
  const [showAddBucket, setShowAddBucket] = useState(false);
  const [bucketFormData, setBucketFormData] = useState({
    name: '',
    region: 'us-east-1',
    iamAccess: 'none',
    iamUserName: '',
    enableCors: false,
  });
  const [createdIamResult, setCreatedIamResult] = useState(null);
  const [bucketPrefix, setBucketPrefix] = useState('');
  const [objects, setObjects] = useState([]);
  const [selectedObjectIndex, setSelectedObjectIndex] = useState(0);
  const [objectFormMode, setObjectFormMode] = useState(null); // null | 'upload' | 'download'
  const [objectFormData, setObjectFormData] = useState({
    localPath: '',
    key: '',
    destinationPath: '',
  });
  const [bucketRegion, setBucketRegion] = useState('us-east-1');
  const [bucketKeys, setBucketKeys] = useState([]);
  const [selectedKeyIndex, setSelectedKeyIndex] = useState(0);
  const [addKeyRole, setAddKeyRole] = useState(null); // null | 'put-only' | 'read-only'
  const [addKeyUserName, setAddKeyUserName] = useState('');
  const [keyConfirmAction, setKeyConfirmAction] = useState(null); // null | 'revoke' | 'recreate'
  const [keysReturnScreen, setKeysReturnScreen] = useState('s3-buckets');

  // Amazon SES state
  const [sesIdentities, setSesIdentities] = useState([]);
  const [selectedSesIndex, setSelectedSesIndex] = useState(0);
  const [showAddSesIdentity, setShowAddSesIdentity] = useState(false);
  const [sesIdentityInput, setSesIdentityInput] = useState('');
  const [showSesDkimModal, setShowSesDkimModal] = useState(false);
  const [selectedSesIdentity, setSelectedSesIdentity] = useState(null);
  const [sesSenderKeys, setSesSenderKeys] = useState([]);
  const [selectedSesKeyIndex, setSelectedSesKeyIndex] = useState(0);
  const [showAddSesKey, setShowAddSesKey] = useState(false);
  const [sesKeyUserName, setSesKeyUserName] = useState('');
  const [sesKeyConfirmAction, setSesKeyConfirmAction] = useState(null); // null | 'revoke' | 'recreate'
  const [createdSesKeyResult, setCreatedSesKeyResult] = useState(null);
  const [sesSessionPasswords, setSesSessionPasswords] = useState({});
  const [showSmtpTestForm, setShowSmtpTestForm] = useState(false);

  // AWS IoT Core + API Gateway Zero-Lambda Webhooks state
  const [iotOverview, setIotOverview] = useState(null);
  const [selectedIotChannelIndex, setSelectedIotChannelIndex] = useState(0);
  const [showAddIotChannel, setShowAddIotChannel] = useState(false);
  const [iotChannelInput, setIotChannelInput] = useState('');
  const [iotConfirmAction, setIotConfirmAction] = useState(null); // null | 'delete' | 'rotate' | 'decommission'
  const [selectedIotChannel, setSelectedIotChannel] = useState(null);
  const [iotDeviceKeys, setIotDeviceKeys] = useState([]);
  const [selectedIotKeyIndex, setSelectedIotKeyIndex] = useState(0);
  const [showAddIotKey, setShowAddIotKey] = useState(false);
  const [iotKeyUserName, setIotKeyUserName] = useState('');
  const [iotKeyConfirmAction, setIotKeyConfirmAction] = useState(null); // null | 'revoke' | 'recreate'
  const [createdIotKeyResult, setCreatedIotKeyResult] = useState(null);
  const [smtpTestFormData, setSmtpTestFormData] = useState({
    smtpHost: '',
    smtpPort: 587,
    smtpUsername: '',
    smtpPassword: '',
    fromEmail: '',
    toEmail: '',
    subject: '',
    body: '',
  });
  const [sesRuleSets, setSesRuleSets] = useState([]);
  const [selectedSesRuleSet, setSelectedSesRuleSet] = useState(null);
  const [sesReceiptRules, setSesReceiptRules] = useState([]);
  const [selectedReceivingIndex, setSelectedReceivingIndex] = useState(0);
  const [showReceivingRuleForm, setShowReceivingRuleForm] = useState(false);
  const [receivingRuleFormMode, setReceivingRuleFormMode] = useState('create');
  const [receivingRuleFormData, setReceivingRuleFormData] = useState(null);
  const [showCreateRuleSetForm, setShowCreateRuleSetForm] = useState(false);
  const [newRuleSetName, setNewRuleSetName] = useState('');

  // AWS Cost & Invoices state
  const [costTab, setCostTab] = useState('details'); // 'details' | 'invoices'
  const [costPeriod, setCostPeriod] = useState('mtd');
  const [costGroupBy, setCostGroupBy] = useState('SERVICE');
  const [costOverview, setCostOverview] = useState(null);
  const [invoicesOverview, setInvoicesOverview] = useState(null);
  const [costWarning, setCostWarning] = useState(null);
  const [invoicesWarning, setInvoicesWarning] = useState(null);
  const [selectedCostIndex, setSelectedCostIndex] = useState(0);
  const [costServiceDetail, setCostServiceDetail] = useState(null);
  const [showInvoiceDownloadForm, setShowInvoiceDownloadForm] = useState(false);
  const [invoiceDownloadTarget, setInvoiceDownloadTarget] = useState(null);
  const [invoiceDownloadPath, setInvoiceDownloadPath] = useState('');

  // Domain Tester & Registrar state
  const [domainTab, setDomainTab] = useState('check'); // 'check' | 'pricing' | 'owned'
  const [domainQuery, setDomainQuery] = useState('');
  const [onlyAvailableDomains, setOnlyAvailableDomains] = useState(false);
  const [domainCheckResult, setDomainCheckResult] = useState(null);
  const [tldPrices, setTldPrices] = useState([]);
  const [ownedDomainsOverview, setOwnedDomainsOverview] = useState(null);
  const [selectedDomainIndex, setSelectedDomainIndex] = useState(0);
  const [showDomainSearchForm, setShowDomainSearchForm] = useState(false);
  const [buyDomainTarget, setBuyDomainTarget] = useState(null);
  const [buyDomainFormData, setBuyDomainFormData] = useState({
    durationInYears: '1',
    firstName: '',
    lastName: '',
    contactType: 'PERSON',
    organizationName: '',
    email: '',
    phoneNumber: '',
    addressLine1: '',
    addressLine2: '',
    city: '',
    state: '',
    zipCode: '',
    countryCode: 'US',
  });

  // AWS Account Notifications state
  const [notificationsOverview, setNotificationsOverview] = useState(null);
  const [notificationsFilter, setNotificationsFilter] = useState('all'); // 'all' | 'managed' | 'attention'
  const [selectedNotificationIndex, setSelectedNotificationIndex] = useState(0);
  const [notificationDetail, setNotificationDetail] = useState(null);

  // Shared state
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [selectedRecordIndex, setSelectedRecordIndex] = useState(0);
  const [selectedRuleIndex, setSelectedRuleIndex] = useState(0);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const { exit } = useApp();

  // Load hosted zones when account is selected (Route53 flow)
  useEffect(() => {
    if (selectedAccount && screen === 'zone' && selectedResource?.id === 'route53') {
      loadHostedZonesAndHandleError(selectedAccount);
    }
  }, [selectedAccount, screen, selectedResource]);

  // Load security groups when account is selected (EC2 flow)
  useEffect(() => {
    if (selectedAccount && screen === 'sg' && selectedResource?.id === 'ec2') {
      loadSecurityGroupsAndHandleError(selectedAccount);
    }
  }, [selectedAccount, screen, selectedResource]);

  // Load EC2 instances and Elastic IPs when account is selected (EC2 Instances flow)
  useEffect(() => {
    if (selectedAccount && screen === 'ec2-instances' && selectedResource?.id === 'ec2-instances') {
      loadEc2InstancesAndEipsAndHandleError(selectedAccount);
    }
  }, [selectedAccount, screen, selectedResource]);

  // Load S3 buckets when account is selected (S3 flow)
  useEffect(() => {
    if (selectedAccount && screen === 's3-buckets' && selectedResource?.id === 's3') {
      loadBucketsAndHandleError(selectedAccount);
    }
  }, [selectedAccount, screen, selectedResource]);

  // Load AWS Cost & Invoices when entering cost screen
  useEffect(() => {
    if (selectedAccount && screen === 'cost' && selectedResource?.id === 'cost') {
      loadCostAndInvoices(selectedAccount, costPeriod, costGroupBy);
    }
  }, [selectedAccount, screen, selectedResource]);

  // Load Registered Domains when entering domain-tester screen
  useEffect(() => {
    if (selectedAccount && screen === 'domain-tester' && selectedResource?.id === 'domain-tester') {
      loadOwnedDomainsQuietly(selectedAccount);
    }
  }, [selectedAccount, screen, selectedResource]);

  // Load Account Notifications when entering notifications screen
  useEffect(() => {
    if (selectedAccount && screen === 'notifications' && selectedResource?.id === 'notifications') {
      loadNotificationsAndHandleError(selectedAccount);
    }
  }, [selectedAccount, screen, selectedResource]);

  // Load records when zone is selected
  useEffect(() => {
    if (selectedZone && screen === 'records') {
      loadRecordsAndHandleError(selectedAccount, selectedZone);
    }
  }, [selectedZone, screen]);

  // Load inbound rules when security group is selected
  useEffect(() => {
    if (selectedGroup && screen === 'rules') {
      loadRulesAndHandleError(selectedAccount, selectedGroup);
    }
  }, [selectedGroup, screen]);

  // Load S3 objects when bucket or prefix changes
  useEffect(() => {
    if (selectedAccount && selectedBucket && screen === 's3-objects') {
      loadBucketObjectsAndHandleError(selectedAccount, selectedBucket.name, bucketPrefix);
    }
  }, [selectedAccount, selectedBucket, bucketPrefix, screen]);

  // Load IAM keys when entering S3 keys screen
  useEffect(() => {
    if (selectedAccount && selectedBucket && screen === 's3-keys') {
      loadBucketKeysAndHandleError(selectedAccount, selectedBucket.name);
    }
  }, [selectedAccount, selectedBucket, screen]);

  // Load Amazon SES identities when account is selected (SES flow)
  useEffect(() => {
    if (selectedAccount && screen === 'ses-identities' && selectedResource?.id === 'ses') {
      loadSesIdentitiesAndHandleError(selectedAccount);
    }
  }, [selectedAccount, screen, selectedResource]);

  // Load SES SMTP sender keys when entering ses-keys screen
  useEffect(() => {
    if (selectedAccount && selectedSesIdentity && screen === 'ses-keys') {
      loadSesSenderKeysAndHandleError(selectedAccount, selectedSesIdentity.identityName);
    }
  }, [selectedAccount, selectedSesIdentity, screen]);

  // Load SES Email Receiving rule sets & active rule set when entering ses-receiving screen
  useEffect(() => {
    if (selectedAccount && screen === 'ses-receiving') {
      loadSesReceivingAndHandleError(selectedAccount, selectedSesRuleSet?.name);
    }
  }, [selectedAccount, screen]);

  // Load IoT Webhooks overview when entering iot-webhooks screen
  useEffect(() => {
    if (selectedAccount && screen === 'iot-webhooks' && selectedResource?.id === 'iot-webhooks') {
      loadIotOverviewAndHandleError(selectedAccount);
    }
  }, [selectedAccount, screen, selectedResource]);

  // Load IoT POS device keys when entering iot-keys screen
  useEffect(() => {
    if (selectedAccount && selectedIotChannel && screen === 'iot-keys') {
      loadIotDeviceKeysAndHandleError(selectedAccount, selectedIotChannel.channelId);
    }
  }, [selectedAccount, selectedIotChannel, screen]);

  // Reset state when switching resources
  useEffect(() => {
    if (selectedResource) {
      setAccounts(getAwsProfiles());
      setSelectedAccount(null);
      setSelectedZone(null);
      setHostedZones([]);
      setRecords([]);
      setSelectedGroup(null);
      setSecurityGroups([]);
      setRules([]);
      setEc2Instances([]);
      setElasticIps([]);
      setSelectedEc2Index(0);
      setShowEc2DetailsModal(false);
      setShowAllocateEipModal(false);
      setNewEipName('');
      setShowAssociateEipModal(false);
      setAssociateInstanceIdx(0);
      setEc2ConfirmAction(null);
      setBuckets([]);
      setSelectedBucket(null);
      setSelectedBucketIndex(0);
      setShowAddBucket(false);
      setCreatedIamResult(null);
      setBucketPrefix('');
      setObjects([]);
      setSelectedObjectIndex(0);
      setObjectFormMode(null);
      setBucketKeys([]);
      setSelectedKeyIndex(0);
      setAddKeyRole(null);
      setAddKeyUserName('');
      setKeyConfirmAction(null);
      setSesIdentities([]);
      setSelectedSesIndex(0);
      setShowAddSesIdentity(false);
      setSesIdentityInput('');
      setShowSesDkimModal(false);
      setSelectedSesIdentity(null);
      setSesSenderKeys([]);
      setSelectedSesKeyIndex(0);
      setShowAddSesKey(false);
      setSesKeyUserName('');
      setSesKeyConfirmAction(null);
      setCreatedSesKeyResult(null);
      setShowSmtpTestForm(false);
      setSesRuleSets([]);
      setSelectedSesRuleSet(null);
      setSesReceiptRules([]);
      setSelectedReceivingIndex(0);
      setShowReceivingRuleForm(false);
      setReceivingRuleFormData(null);
      setShowCreateRuleSetForm(false);
      setNewRuleSetName('');
      setIotOverview(null);
      setSelectedIotChannelIndex(0);
      setShowAddIotChannel(false);
      setIotChannelInput('');
      setIotConfirmAction(null);
      setSelectedIotChannel(null);
      setIotDeviceKeys([]);
      setSelectedIotKeyIndex(0);
      setShowAddIotKey(false);
      setIotKeyUserName('');
      setIotKeyConfirmAction(null);
      setCreatedIotKeyResult(null);
      setSelectedRecordIndex(0);
      setSelectedRuleIndex(0);
      setSelectedAccountIndex(0);
      setShowDeleteConfirm(false);
      setShowAddRecord(false);
      setShowAddRule(false);
      setAccountFormMode(null);
      setEditingProfile(null);
      setStatusMessage(null);
      setError(null);
    }
  }, [selectedResource]);

  const loadHostedZonesAndHandleError = async (account) => {
    setLoading(true);
    setError(null);
    try {
      const zones = await loadHostedZones(account);
      setHostedZones(zones);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const loadRecordsAndHandleError = async (account, zone) => {
    if (!zone) {
      setRecords([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const loadedRecords = await loadRecords(account, zone);
      setRecords(loadedRecords);
    } catch (err) {
      setError(err.message);
      setRecords([]);
    } finally {
      setLoading(false);
    }
  };

  const loadSecurityGroupsAndHandleError = async (account) => {
    setLoading(true);
    setError(null);
    try {
      const groups = await loadSecurityGroups(account);
      setSecurityGroups(groups);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const loadEc2InstancesAndEipsAndHandleError = async (account) => {
    setLoading(true);
    setError(null);
    try {
      const [loadedInstances, loadedEips] = await Promise.all([
        loadEc2Instances(account),
        loadElasticIps(account),
      ]);
      setEc2Instances(loadedInstances);
      setElasticIps(loadedEips);
      const total = loadedInstances.length + loadedEips.length;
      setSelectedEc2Index((prev) => (total === 0 ? 0 : Math.min(prev, total - 1)));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const toggleEc2Lock = async () => {
    if (!selectedAccount || selectedEc2Index >= ec2Instances.length) {
      setError('Select an EC2 instance row to toggle Reboot Lock.');
      return;
    }
    const inst = ec2Instances[selectedEc2Index];
    if (!inst) return;
    setLoading(true);
    setError(null);
    try {
      const msg = await setEc2RebootLock(selectedAccount, inst.instanceId, !inst.rebootLock);
      setStatusMessage(msg);
      await loadEc2InstancesAndEipsAndHandleError(selectedAccount);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const promptRebootEc2 = () => {
    if (selectedEc2Index >= ec2Instances.length) {
      setError('Select an EC2 instance row to reboot.');
      return;
    }
    const inst = ec2Instances[selectedEc2Index];
    if (!inst) return;
    if (inst.rebootLock) {
      setError(
        `Instance "${inst.name !== '-' ? inst.name : inst.instanceId}" has Reboot Lock enabled. Press 'l' to unlock before rebooting.`
      );
      return;
    }
    if (inst.state !== 'running') {
      setError(`Instance "${inst.instanceId}" is ${inst.state}. Only running instances can be rebooted.`);
      return;
    }
    setError(null);
    setStatusMessage(null);
    setEc2ConfirmAction({
      type: 'reboot',
      instanceId: inst.instanceId,
      label: 'EC2 Instance Reboot',
      message: `Reboot instance "${inst.name !== '-' ? inst.name : inst.instanceId}" (${inst.instanceId} · ${inst.publicIp})?`,
    });
  };

  const promptStartStopEc2 = async () => {
    if (!selectedAccount || selectedEc2Index >= ec2Instances.length) {
      setError('Select an EC2 instance row to start or stop.');
      return;
    }
    const inst = ec2Instances[selectedEc2Index];
    if (!inst) return;
    if (inst.state === 'stopped') {
      setLoading(true);
      setError(null);
      try {
        const msg = await startEc2Instance(selectedAccount, inst.instanceId);
        setStatusMessage(msg);
        await loadEc2InstancesAndEipsAndHandleError(selectedAccount);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
      return;
    }
    if (inst.rebootLock) {
      setError(
        `Instance "${inst.name !== '-' ? inst.name : inst.instanceId}" has Reboot Lock enabled. Press 'l' to unlock before stopping.`
      );
      return;
    }
    if (inst.state !== 'running') {
      setError(`Instance "${inst.instanceId}" is currently ${inst.state}.`);
      return;
    }
    setError(null);
    setStatusMessage(null);
    setEc2ConfirmAction({
      type: 'stop',
      instanceId: inst.instanceId,
      label: 'Stop EC2 Instance',
      message: `Stop running instance "${inst.name !== '-' ? inst.name : inst.instanceId}" (${inst.instanceId})?`,
    });
  };

  const submitAllocateEip = async () => {
    if (!selectedAccount) return;
    setLoading(true);
    setError(null);
    try {
      const created = await allocateElasticIp(selectedAccount, newEipName);
      setShowAllocateEipModal(false);
      setNewEipName('');
      setStatusMessage(
        `Allocated Elastic IP ${created.publicIp} (${created.allocationId}).`
      );
      await loadEc2InstancesAndEipsAndHandleError(selectedAccount);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const openAssociateEip = () => {
    if (selectedEc2Index < ec2Instances.length) {
      setError('Select an Elastic IP row in the bottom table to associate it with an instance.');
      return;
    }
    if (ec2Instances.length === 0) {
      setError('No EC2 instances available in this region to associate.');
      return;
    }
    setError(null);
    setStatusMessage(null);
    setAssociateInstanceIdx(0);
    setShowAssociateEipModal(true);
  };

  const submitAssociateEip = async (instanceId) => {
    const eip = elasticIps[selectedEc2Index - ec2Instances.length];
    if (!selectedAccount || !eip || !instanceId) return;
    setLoading(true);
    setError(null);
    try {
      const msg = await associateElasticIp(selectedAccount, eip.allocationId, instanceId);
      setShowAssociateEipModal(false);
      setStatusMessage(msg);
      await loadEc2InstancesAndEipsAndHandleError(selectedAccount);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const promptDisassociateEip = () => {
    if (selectedEc2Index < ec2Instances.length) {
      setError('Select an Elastic IP row to disassociate.');
      return;
    }
    const eip = elasticIps[selectedEc2Index - ec2Instances.length];
    if (!eip) return;
    if (!eip.associationId) {
      setError(`Elastic IP ${eip.publicIp} is already unassociated.`);
      return;
    }
    setError(null);
    setStatusMessage(null);
    setEc2ConfirmAction({
      type: 'disassociate-eip',
      associationId: eip.associationId,
      label: 'Disassociate Elastic IP',
      message: `Disassociate Elastic IP ${eip.publicIp} from ${eip.instanceName || eip.instanceId || eip.networkInterfaceId}?`,
    });
  };

  const openEditEipPtr = () => {
    if (selectedEc2Index < ec2Instances.length) {
      setError('Select an Elastic IP row in the bottom table to update or clear Reverse DNS.');
      return;
    }
    const eip = elasticIps[selectedEc2Index - ec2Instances.length];
    if (!eip) return;
    setError(null);
    setStatusMessage(null);
    setEipPtrInput(eip.ptrRecord ? eip.ptrRecord.replace(/\.$/, '') : '');
    setShowPtrEipModal(true);
  };

  const submitEditEipPtr = async () => {
    const eip = elasticIps[selectedEc2Index - ec2Instances.length];
    if (!selectedAccount || !eip) return;
    setLoading(true);
    setError(null);
    try {
      const trimmed = eipPtrInput.trim();
      const msg = trimmed
        ? await updateElasticIpReverseDns(selectedAccount, eip.allocationId, trimmed)
        : await resetElasticIpReverseDns(selectedAccount, eip.allocationId);
      setShowPtrEipModal(false);
      setEipPtrInput('');
      setStatusMessage(msg);
      await loadEc2InstancesAndEipsAndHandleError(selectedAccount);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const promptReleaseEip = () => {
    if (selectedEc2Index < ec2Instances.length) {
      setError('Select an unassociated Elastic IP row to release.');
      return;
    }
    const eip = elasticIps[selectedEc2Index - ec2Instances.length];
    if (!eip) return;
    if (eip.associationId) {
      setError(`Disassociate Elastic IP ${eip.publicIp} (press 'u') before releasing it.`);
      return;
    }
    setError(null);
    setStatusMessage(null);
    setEc2ConfirmAction({
      type: 'release-eip',
      allocationId: eip.allocationId,
      label: eip.ptrRecord ? 'Clear Reverse DNS & Release Elastic IP' : 'Release Elastic IP',
      message: eip.ptrRecord
        ? `Elastic IP ${eip.publicIp} (${eip.allocationId}) has Reverse DNS "${eip.ptrRecord}". AWS requires removing Reverse DNS first — confirm to automatically clear PTR and release this Elastic IP?`
        : `Release Elastic IP ${eip.publicIp} (${eip.allocationId}) back to Amazon's pool?`,
    });
  };

  const confirmEc2Action = async () => {
    if (!selectedAccount || !ec2ConfirmAction) return;
    const action = ec2ConfirmAction;
    setLoading(true);
    setError(null);
    try {
      let msg = '';
      if (action.type === 'reboot') {
        msg = await rebootEc2Instance(selectedAccount, action.instanceId);
      } else if (action.type === 'stop') {
        msg = await stopEc2Instance(selectedAccount, action.instanceId);
      } else if (action.type === 'disassociate-eip') {
        msg = await disassociateElasticIp(selectedAccount, action.associationId);
      } else if (action.type === 'release-eip') {
        msg = await releaseElasticIp(selectedAccount, action.allocationId);
      }
      setEc2ConfirmAction(null);
      setStatusMessage(msg);
      await loadEc2InstancesAndEipsAndHandleError(selectedAccount);
    } catch (err) {
      setError(err.message);
      setEc2ConfirmAction(null);
    } finally {
      setLoading(false);
    }
  };

  const loadRulesAndHandleError = async (account, group) => {
    if (!group) {
      setRules([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const loadedRules = await loadInboundRules(account, group);
      setRules(loadedRules);
    } catch (err) {
      setError(err.message);
      setRules([]);
    } finally {
      setLoading(false);
    }
  };

  // Route53: Add record
  const addRecord = async () => {
    if (!selectedZone || !newRecord.value) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await createRecord(selectedAccount, selectedZone, newRecord);
      setShowAddRecord(false);
      setNewRecord({ name: '', value: '', ttl: 300, type: 'A' });
      loadRecordsAndHandleError(selectedAccount, selectedZone);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // Route53: Delete record
  const deleteRecord = async () => {
    if (!selectedZone || records.length === 0) return;
    const recordToDelete = records[selectedRecordIndex];
    if (!recordToDelete) return;
    setLoading(true);
    setError(null);
    try {
      await deleteRecordService(selectedAccount, selectedZone, recordToDelete);
      setShowDeleteConfirm(false);
      loadRecordsAndHandleError(selectedAccount, selectedZone);
      if (selectedRecordIndex >= records.length - 1 && records.length > 1) {
        setSelectedRecordIndex(records.length - 2);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // EC2: Add rule
  const addRule = async () => {
    if (!selectedGroup) return;
    setLoading(true);
    setError(null);
    try {
      await addInboundRule(selectedAccount, selectedGroup, ruleData);
      setShowAddRule(false);
      setRuleData({ protocol: 'tcp', fromPort: 80, toPort: 80, source: '0.0.0.0/0', description: '' });
      loadRulesAndHandleError(selectedAccount, selectedGroup);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // EC2: Delete rule
  const deleteRule = async () => {
    if (!selectedGroup || rules.length === 0) return;
    const ruleToDelete = rules[selectedRuleIndex];
    if (!ruleToDelete) return;
    setLoading(true);
    setError(null);
    try {
      await deleteRuleService(selectedAccount, selectedGroup, ruleToDelete);
      setShowDeleteConfirm(false);
      loadRulesAndHandleError(selectedAccount, selectedGroup);
      if (selectedRuleIndex >= rules.length - 1 && rules.length > 1) {
        setSelectedRuleIndex(rules.length - 2);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // AWS Account management: Open add/edit forms, save, remove
  const openAddAccount = () => {
    setError(null);
    setStatusMessage(null);
    setEditingProfile(null);
    setAccountFormData(EMPTY_ACCOUNT_FORM);
    setAccountFormMode('add');
  };

  const openEditAccount = () => {
    const accountToEdit = accounts[selectedAccountIndex];
    if (!accountToEdit) return;
    setError(null);
    setStatusMessage(null);
    setEditingProfile(accountToEdit.profile);
    setAccountFormData({
      profile: accountToEdit.profile,
      region: accountToEdit.region || 'us-east-1',
      accessKeyId: accountToEdit.accessKeyId || '',
      secretAccessKey: '',
      sessionToken: accountToEdit.sessionToken || '',
    });
    setAccountFormMode('edit');
  };

  const cancelAccountForm = () => {
    setAccountFormMode(null);
    setEditingProfile(null);
    setShowPinSetupModal(false);
    setPinSetupInput('');
    setPinSetupConfirmInput('');
    setError(null);
  };

  const submitPinUnlock = (directVal) => {
    setError(null);
    try {
      const candidate = typeof directVal === 'string' && directVal ? directVal : pinUnlockInput;
      const unlockedAccounts = unlockWithPin(candidate);
      setAccounts(unlockedAccounts);
      setAuthStatus(getAuthStatus());
      setPinUnlockInput('');
      setScreen('resource');
    } catch (err) {
      setError(err.message);
      setPinUnlockInput('');
    }
  };

  const cancelPinSetup = () => {
    setShowPinSetupModal(false);
    setPinSetupInput('');
    setPinSetupConfirmInput('');
    setError(null);
  };

  const submitPinSetup = () => {
    setError(null);
    try {
      const cleanPin = validatePin(pinSetupInput);
      if (cleanPin !== (pinSetupConfirmInput || '').trim()) {
        throw new Error('6-digit PIN and confirmation PIN do not match.');
      }
      const targetProfile = accountFormData.profile.trim();
      const updatedAccounts = addAwsProfile({
        ...accountFormData,
        pin: cleanPin,
      });
      setAccounts(updatedAccounts);
      setAuthStatus(getAuthStatus());
      const newIndex = updatedAccounts.findIndex((a) => a.profile === targetProfile);
      if (newIndex >= 0) {
        setSelectedAccountIndex(newIndex);
      }
      setShowPinSetupModal(false);
      setPinSetupInput('');
      setPinSetupConfirmInput('');
      setAccountFormMode(null);
      setEditingProfile(null);
      setStatusMessage(
        `Created 6-digit PIN (salted hash) and encrypted account "${targetProfile}".`
      );
    } catch (err) {
      setError(err.message);
    }
  };

  const saveAccount = () => {
    setError(null);
    try {
      const targetProfile = validateProfileName(accountFormData.profile);
      const accessKeyId = (accountFormData.accessKeyId || '').trim();
      const secretAccessKey = (accountFormData.secretAccessKey || '').trim();
      if (!accessKeyId) {
        throw new Error('Access Key ID is required.');
      }
      if (accountFormMode === 'add' && !secretAccessKey) {
        throw new Error('Secret Access Key is required.');
      }

      const currentAuth = getAuthStatus();
      if (accountFormMode === 'add' && !currentAuth.hasPin && accounts.length === 0) {
        setPinSetupInput('');
        setPinSetupConfirmInput('');
        setShowPinSetupModal(true);
        return;
      }

      let updatedAccounts;
      if (accountFormMode === 'edit') {
        updatedAccounts = updateAwsProfile(editingProfile, accountFormData);
        setStatusMessage(`Account "${targetProfile}" updated in PIN-encrypted auth vault.`);
      } else {
        updatedAccounts = addAwsProfile(accountFormData);
        setStatusMessage(`Account "${targetProfile}" added to PIN-encrypted auth vault.`);
      }
      setAccounts(updatedAccounts);
      setAuthStatus(getAuthStatus());
      const newIndex = updatedAccounts.findIndex((a) => a.profile === targetProfile);
      if (newIndex >= 0) {
        setSelectedAccountIndex(newIndex);
      }
      setAccountFormMode(null);
      setEditingProfile(null);
    } catch (err) {
      setError(err.message);
    }
  };

  const deleteAccount = () => {
    const accountToRemove = accounts[selectedAccountIndex];
    if (!accountToRemove) return;
    setError(null);
    try {
      const updatedAccounts = removeAwsProfile(accountToRemove.profile);
      setAccounts(updatedAccounts);
      setAuthStatus(getAuthStatus());
      setShowDeleteConfirm(false);
      setSelectedAccountIndex((prev) =>
        updatedAccounts.length === 0 ? 0 : Math.min(prev, updatedAccounts.length - 1)
      );
      setStatusMessage(`Account "${accountToRemove.profile}" removed.`);
    } catch (err) {
      setError(err.message);
      setShowDeleteConfirm(false);
    }
  };

  // S3: Load, create, delete buckets & manage objects
  const loadBucketsAndHandleError = async (account) => {
    setLoading(true);
    setError(null);
    try {
      const loadedBuckets = await loadBuckets(account);
      setBuckets(loadedBuckets);
      setSelectedBucketIndex((prev) =>
        loadedBuckets.length === 0 ? 0 : Math.min(prev, loadedBuckets.length - 1)
      );
    } catch (err) {
      setError(err.message);
      setBuckets([]);
    } finally {
      setLoading(false);
    }
  };

  const loadBucketObjectsAndHandleError = async (account, bucketName, prefix) => {
    setLoading(true);
    setError(null);
    try {
      const loadedObjects = await loadBucketObjects(account, bucketName, prefix);
      setObjects(loadedObjects);
      setSelectedObjectIndex((prev) =>
        loadedObjects.length === 0 ? 0 : Math.min(prev, loadedObjects.length - 1)
      );
    } catch (err) {
      setError(err.message);
      setObjects([]);
    } finally {
      setLoading(false);
    }
  };

  const addBucket = async () => {
    if (!selectedAccount) return;
    setLoading(true);
    setError(null);
    try {
      // Validate bucket name and IAM user input up-front before making AWS calls
      const validBucketName = validateBucketName(bucketFormData.name);
      const iamAccess = bucketFormData.iamAccess || 'none';
      resolveBucketIamUsers(validBucketName, iamAccess, bucketFormData.iamUserName);

      const targetRegion = (bucketFormData.region || '').trim() || selectedAccount.region || 'us-east-1';
      const createdName = await createBucket(selectedAccount, {
        name: validBucketName,
        region: targetRegion,
      });

      if (bucketFormData.enableCors) {
        await setBucketCors(selectedAccount, createdName, true);
      }

      const createdUsers =
        iamAccess !== 'none'
          ? await createBucketIamUsers(
              selectedAccount,
              createdName,
              iamAccess,
              bucketFormData.iamUserName
            )
          : [];

      setShowAddBucket(false);
      setBucketFormData({
        name: '',
        region: selectedAccount.region || 'us-east-1',
        iamAccess: 'none',
        iamUserName: '',
        enableCors: false,
      });

      if (createdUsers.length > 0) {
        setCreatedIamResult({
          bucketName: createdName,
          region: targetRegion,
          users: createdUsers,
          isScopedIamUsers: true,
        });
        setStatusMessage(
          `Bucket "${createdName}" and ${createdUsers.length} IAM user${createdUsers.length > 1 ? 's' : ''} created.`
        );
      } else {
        if (selectedAccount.accessKeyId && selectedAccount.secretAccessKey) {
          setCreatedIamResult({
            bucketName: createdName,
            region: targetRegion,
            users: [
              {
                bucketName: createdName,
                userName: selectedAccount.profile,
                accessKeyId: selectedAccount.accessKeyId,
                secretAccessKey: selectedAccount.secretAccessKey,
              },
            ],
            isScopedIamUsers: false,
          });
        }
        setStatusMessage(`Bucket "${createdName}" created.`);
      }

      await loadBucketsAndHandleError(selectedAccount);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const dismissCreatedIamResult = () => {
    setCreatedIamResult(null);
  };

  const deleteBucket = async () => {
    const bucketToDelete = buckets[selectedBucketIndex];
    if (!selectedAccount || !bucketToDelete) return;
    setLoading(true);
    setError(null);
    try {
      await deleteBucketService(selectedAccount, bucketToDelete.name);
      setShowDeleteConfirm(false);
      setStatusMessage(`Bucket "${bucketToDelete.name}" deleted.`);
      await loadBucketsAndHandleError(selectedAccount);
    } catch (err) {
      setError(err.message);
      setShowDeleteConfirm(false);
    } finally {
      setLoading(false);
    }
  };

  const toggleBucketCors = async () => {
    if (!selectedAccount) return;
    const targetBucket =
      screen === 's3-objects' ? selectedBucket : buckets[selectedBucketIndex];
    if (!targetBucket) return;
    const nextEnabled = targetBucket.corsEnabled !== true;
    setLoading(true);
    setError(null);
    try {
      const result = await setBucketCors(selectedAccount, targetBucket.name, nextEnabled);
      setBuckets((prev) =>
        prev.map((b) =>
          b.name === targetBucket.name
            ? {
                ...b,
                corsEnabled: result.corsEnabled,
                corsSummary: result.corsSummary,
              }
            : b
        )
      );
      setSelectedBucket((prev) =>
        prev && prev.name === targetBucket.name
          ? {
              ...prev,
              corsEnabled: result.corsEnabled,
              corsSummary: result.corsSummary,
            }
          : prev
      );
      setStatusMessage(result.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const openUploadForm = () => {
    setError(null);
    setStatusMessage(null);
    setObjectFormData({
      localPath: '',
      key: bucketPrefix || '',
      destinationPath: '',
    });
    setObjectFormMode('upload');
  };

  const openDownloadForm = () => {
    const item = objects[selectedObjectIndex];
    if (!item) return;
    if (item.isFolder) {
      setError('Select a file (not a folder) to download.');
      return;
    }
    setError(null);
    setStatusMessage(null);
    setObjectFormData({
      localPath: '',
      key: item.key,
      destinationPath: `./${item.displayName}`,
    });
    setObjectFormMode('download');
  };

  const cancelObjectForm = () => {
    setObjectFormMode(null);
    setError(null);
  };

  const submitObjectForm = async () => {
    if (!selectedAccount || !selectedBucket) return;
    setLoading(true);
    setError(null);
    try {
      if (objectFormMode === 'upload') {
        const uploadedKey = await uploadObject(selectedAccount, selectedBucket.name, objectFormData);
        setObjectFormMode(null);
        setStatusMessage(`Uploaded "${uploadedKey}".`);
        await loadBucketObjectsAndHandleError(selectedAccount, selectedBucket.name, bucketPrefix);
      } else if (objectFormMode === 'download') {
        const item = objects[selectedObjectIndex];
        const savedPath = await downloadObject(
          selectedAccount,
          selectedBucket.name,
          item.key,
          objectFormData.destinationPath
        );
        setObjectFormMode(null);
        setStatusMessage(`Downloaded to ${savedPath}.`);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const deleteObject = async () => {
    const item = objects[selectedObjectIndex];
    if (!selectedAccount || !selectedBucket || !item || item.isFolder) return;
    setLoading(true);
    setError(null);
    try {
      await deleteObjectService(selectedAccount, selectedBucket.name, item.key);
      setShowDeleteConfirm(false);
      setStatusMessage(`Deleted "${item.key}".`);
      await loadBucketObjectsAndHandleError(selectedAccount, selectedBucket.name, bucketPrefix);
    } catch (err) {
      setError(err.message);
      setShowDeleteConfirm(false);
    } finally {
      setLoading(false);
    }
  };

  // S3 IAM Keys: Load, create, recreate, revoke
  const loadBucketKeysAndHandleError = async (account, bucketName) => {
    setLoading(true);
    setError(null);
    try {
      const [keys, region] = await Promise.all([
        listBucketIamUsers(account, bucketName),
        getBucketRegion(account, bucketName),
      ]);
      setBucketKeys(keys);
      setBucketRegion(region || account.region || 'us-east-1');
      setSelectedKeyIndex((prev) =>
        keys.length === 0 ? 0 : Math.min(prev, keys.length - 1)
      );
    } catch (err) {
      setError(err.message);
      setBucketKeys([]);
    } finally {
      setLoading(false);
    }
  };

  const openAddBucketKey = (role) => {
    setError(null);
    setStatusMessage(null);
    if (role === 'put-only') {
      const existingWrite = bucketKeys.find((u) => u.role === 'put-only');
      if (existingWrite) {
        setError(
          `Only one write (put-only) key is allowed per bucket. Select "${existingWrite.userName}" and press 'r' to recreate or 'd' to revoke.`
        );
        return;
      }
    }
    setAddKeyUserName('');
    setAddKeyRole(role);
  };

  const cancelAddBucketKey = () => {
    setAddKeyRole(null);
    setAddKeyUserName('');
    setError(null);
  };

  const submitAddBucketKey = async () => {
    if (!selectedAccount || !selectedBucket || !addKeyRole) return;
    const role = addKeyRole;
    setLoading(true);
    setError(null);
    try {
      const created = await createBucketIamUser(
        selectedAccount,
        selectedBucket.name,
        role,
        addKeyUserName
      );
      setAddKeyRole(null);
      setAddKeyUserName('');
      setCreatedIamResult({
        bucketName: selectedBucket.name,
        region: bucketRegion || selectedAccount.region || 'us-east-1',
        users: [created],
        isScopedIamUsers: true,
        title: `${role === 'put-only' ? 'Write' : 'Read'} IAM key created for "${selectedBucket.name}" (${bucketRegion || selectedAccount.region || 'us-east-1'})`,
      });
      setStatusMessage(
        `Created ${role === 'put-only' ? 'write (put-only)' : 'read (read-only)'} IAM user "${created.userName}".`
      );
      await loadBucketKeysAndHandleError(selectedAccount, selectedBucket.name);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const confirmBucketKeyAction = async () => {
    const target = bucketKeys[selectedKeyIndex];
    if (!selectedAccount || !selectedBucket || !target || !keyConfirmAction) return;
    const action = keyConfirmAction;
    setLoading(true);
    setError(null);
    try {
      if (action === 'revoke') {
        await revokeBucketIamUser(selectedAccount, target.userName);
        setKeyConfirmAction(null);
        setStatusMessage(`Revoked IAM user "${target.userName}".`);
        await loadBucketKeysAndHandleError(selectedAccount, selectedBucket.name);
      } else if (action === 'recreate') {
        const recreated = await recreateBucketIamUser(
          selectedAccount,
          selectedBucket.name,
          target.userName,
          target.role
        );
        setKeyConfirmAction(null);
        setCreatedIamResult({
          bucketName: selectedBucket.name,
          region: bucketRegion || selectedAccount.region || 'us-east-1',
          users: [recreated],
          isScopedIamUsers: true,
          title: `IAM key recreated for "${target.userName}" (${selectedBucket.name})`,
        });
        setStatusMessage(`Recreated access key for "${target.userName}".`);
        await loadBucketKeysAndHandleError(selectedAccount, selectedBucket.name);
      }
    } catch (err) {
      setError(err.message);
      setKeyConfirmAction(null);
    } finally {
      setLoading(false);
    }
  };

  // Amazon SES: Load, create, publish DKIM, delete identities
  const loadSesIdentitiesAndHandleError = async (account) => {
    setLoading(true);
    setError(null);
    try {
      const loaded = await loadSesIdentities(account, accounts);
      setSesIdentities(loaded);
      setSelectedSesIndex((prev) =>
        loaded.length === 0 ? 0 : Math.min(prev, loaded.length - 1)
      );
    } catch (err) {
      setError(err.message);
      setSesIdentities([]);
    } finally {
      setLoading(false);
    }
  };

  const addSesIdentity = async () => {
    if (!selectedAccount) return;
    setLoading(true);
    setError(null);
    try {
      const message = await createSesIdentityService(selectedAccount, sesIdentityInput, accounts);
      setShowAddSesIdentity(false);
      setSesIdentityInput('');
      setStatusMessage(message);
      await loadSesIdentitiesAndHandleError(selectedAccount);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const resendSesVerification = async () => {
    const target = sesIdentities[selectedSesIndex];
    if (!selectedAccount || !target) return;
    if (target.identityType !== 'EMAIL_ADDRESS') {
      setError('Resend verification email is only available for email address identities.');
      return;
    }
    if (target.verificationStatus === 'SUCCESS') {
      setStatusMessage(`SES identity "${target.identityName}" is already verified.`);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const message = await resendSesVerificationEmail(selectedAccount, target.identityName);
      setStatusMessage(message);
      await loadSesIdentitiesAndHandleError(selectedAccount);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const publishSesDkim = async () => {
    const target = sesIdentities[selectedSesIndex];
    if (!selectedAccount || !target) return;
    setLoading(true);
    setError(null);
    try {
      const message = await publishSesDkimToRoute53(
        selectedAccount,
        accounts,
        target.identityName,
        target.dkimTokens
      );
      setStatusMessage(message);
      await loadSesIdentitiesAndHandleError(selectedAccount);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const publishSesMx = async () => {
    const target = sesIdentities[selectedSesIndex];
    if (!selectedAccount || !target) return;
    if (target.identityType !== 'DOMAIN') {
      setError('Inbound MX records can only be published for SES domain identities.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const message = await publishSesMxToRoute53(
        selectedAccount,
        accounts,
        target.identityName
      );
      setStatusMessage(message);
      await loadSesIdentitiesAndHandleError(selectedAccount);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const deleteSesIdentity = async () => {
    const target = sesIdentities[selectedSesIndex];
    if (!selectedAccount || !target) return;
    setLoading(true);
    setError(null);
    try {
      await deleteSesIdentityService(selectedAccount, target.identityName);
      setShowDeleteConfirm(false);
      setStatusMessage(`Deleted SES identity "${target.identityName}".`);
      await loadSesIdentitiesAndHandleError(selectedAccount);
    } catch (err) {
      setError(err.message);
      setShowDeleteConfirm(false);
    } finally {
      setLoading(false);
    }
  };

  // Amazon SES SMTP Sender Keys & Integrated SMTP Tester
  const loadSesSenderKeysAndHandleError = async (account, identityName) => {
    setLoading(true);
    setError(null);
    try {
      const keys = await listSesSenderKeys(account, identityName);
      setSesSenderKeys(keys);
      setSelectedSesKeyIndex((prev) => (keys.length === 0 ? 0 : Math.min(prev, keys.length - 1)));
    } catch (err) {
      setError(err.message);
      setSesSenderKeys([]);
    } finally {
      setLoading(false);
    }
  };

  const submitAddSesKey = async () => {
    if (!selectedAccount || !selectedSesIdentity) return;
    setLoading(true);
    setError(null);
    try {
      const created = await createSesSenderKey(
        selectedAccount,
        selectedSesIdentity.identityName,
        sesKeyUserName
      );
      setShowAddSesKey(false);
      setSesKeyUserName('');
      setSesSessionPasswords((prev) => ({
        ...prev,
        [created.smtpUsername]: created.smtpPassword,
      }));
      setCreatedSesKeyResult(created);
      setStatusMessage(
        `Created SMTP sender key "${created.userName}" (AmazonSesSendingAccess) for "${selectedSesIdentity.identityName}".`
      );
      await loadSesSenderKeysAndHandleError(selectedAccount, selectedSesIdentity.identityName);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const cancelAddSesKey = () => {
    setShowAddSesKey(false);
    setSesKeyUserName('');
    setError(null);
  };

  const confirmSesKeyAction = async () => {
    const target = sesSenderKeys[selectedSesKeyIndex];
    if (!selectedAccount || !selectedSesIdentity || !target || !sesKeyConfirmAction) return;
    const action = sesKeyConfirmAction;
    setLoading(true);
    setError(null);
    try {
      if (action === 'revoke') {
        await revokeSesSenderKey(selectedAccount, target.userName);
        setSesKeyConfirmAction(null);
        setStatusMessage(`Revoked SMTP sender IAM user "${target.userName}".`);
        await loadSesSenderKeysAndHandleError(selectedAccount, selectedSesIdentity.identityName);
      } else if (action === 'recreate') {
        const recreated = await recreateSesSenderKey(
          selectedAccount,
          selectedSesIdentity.identityName,
          target.userName
        );
        setSesKeyConfirmAction(null);
        setSesSessionPasswords((prev) => ({
          ...prev,
          [recreated.smtpUsername]: recreated.smtpPassword,
        }));
        setCreatedSesKeyResult(recreated);
        setStatusMessage(`Recreated SMTP credentials for "${target.userName}".`);
        await loadSesSenderKeysAndHandleError(selectedAccount, selectedSesIdentity.identityName);
      }
    } catch (err) {
      setError(err.message);
      setSesKeyConfirmAction(null);
    } finally {
      setLoading(false);
    }
  };

  const openSmtpTester = (overrideCred = null) => {
    if (!selectedAccount || !selectedSesIdentity) return;
    const region = selectedAccount.region || 'us-east-1';
    const host = overrideCred?.smtpHost || getSesSmtpHost(region);
    const port = overrideCred?.smtpPort || 587;
    const highlighted = sesSenderKeys[selectedSesKeyIndex];
    const keyId = overrideCred?.smtpUsername || highlighted?.accessKeys?.[0]?.accessKeyId || '';
    const pass = overrideCred?.smtpPassword || sesSessionPasswords[keyId] || '';
    const fromEmail = selectedSesIdentity.identityName;

    setCreatedSesKeyResult(null);
    setError(null);
    setStatusMessage(null);
    setSmtpTestFormData({
      smtpHost: host,
      smtpPort: port,
      smtpUsername: keyId,
      smtpPassword: pass,
      fromEmail,
      toEmail: fromEmail,
      subject: `AWS SES SMTP Test — ${fromEmail}`,
      body: `SMTP test email sent from ${fromEmail} via ${host}:${port}.`,
    });
    setShowSmtpTestForm(true);
  };

  const submitSmtpTest = async () => {
    setLoading(true);
    setError(null);
    try {
      const msg = await sendSesSmtpTestEmail(smtpTestFormData);
      setShowSmtpTestForm(false);
      setStatusMessage(msg);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const cancelSmtpTest = () => {
    setShowSmtpTestForm(false);
    setError(null);
  };

  // Amazon SES Email Receiving (Receipt Rule Sets & S3 Delivery Rules)
  const loadSesReceivingAndHandleError = async (account, preferredSetName = null) => {
    setLoading(true);
    setError(null);
    try {
      const sets = await loadSesReceiptRuleSets(account);
      setSesRuleSets(sets);
      const targetName =
        (preferredSetName && sets.some((s) => s.name === preferredSetName) && preferredSetName) ||
        sets.find((s) => s.isActive)?.name ||
        sets[0]?.name ||
        null;

      if (targetName) {
        const detail = await describeSesReceiptRuleSet(account, targetName);
        setSelectedSesRuleSet({
          name: detail.name,
          createdTimestamp: detail.createdTimestamp,
          isActive: detail.isActive,
        });
        setSesReceiptRules(detail.rules || []);
        setSelectedReceivingIndex((prev) =>
          (detail.rules || []).length === 0 ? 0 : Math.min(prev, detail.rules.length - 1)
        );
      } else {
        setSelectedSesRuleSet(null);
        setSesReceiptRules([]);
        setSelectedReceivingIndex(0);
      }
    } catch (err) {
      setError(err.message);
      setSesRuleSets([]);
      setSelectedSesRuleSet(null);
      setSesReceiptRules([]);
    } finally {
      setLoading(false);
    }
  };

  const openAddReceivingRule = () => {
    if (!selectedSesRuleSet) {
      setError('Create or select a receipt rule set first (press c).');
      return;
    }
    setError(null);
    setStatusMessage(null);
    setReceivingRuleFormMode('create');
    setReceivingRuleFormData({
      name: '',
      recipients: '',
      bucketName: '',
      objectKeyPrefix: '',
      tlsPolicy: 'Optional',
      scanEnabled: 'y',
      encryptMessage: 'n',
      kmsKeyArn: '',
      ensureBucketPolicy: 'y',
      forwardEnabled: 'n',
      forwardTo: '',
      forwardFrom: '',
      forwardSubjectPrefix: '',
      forwardDeleteFromS3: 'y',
    });
    setShowReceivingRuleForm(true);
  };

  const openEditReceivingRule = () => {
    const rule = sesReceiptRules[selectedReceivingIndex];
    if (!rule || !selectedSesRuleSet) return;
    const s3 = rule.s3Action;
    const fwd = rule.forwardAction;
    setError(null);
    setStatusMessage(null);
    setReceivingRuleFormMode('edit');
    setReceivingRuleFormData({
      name: rule.name,
      enabled: rule.enabled,
      recipients: (rule.recipients || []).join(', '),
      bucketName: s3?.bucketName || '',
      objectKeyPrefix: s3?.objectKeyPrefix || '',
      tlsPolicy: rule.tlsPolicy === 'Require' ? 'Require' : 'Optional',
      scanEnabled: rule.scanEnabled ? 'y' : 'n',
      encryptMessage: s3?.kmsKeyArn ? 'y' : 'n',
      kmsKeyArn: s3?.kmsKeyArn || '',
      iamRoleArn: s3?.iamRoleArn || '',
      topicArn: s3?.topicArn || '',
      ensureBucketPolicy: 'n',
      forwardEnabled: fwd ? 'y' : 'n',
      forwardTo: (fwd?.forwardTo || []).join(', '),
      forwardFrom: fwd?.forwardFrom || '',
      forwardSubjectPrefix: fwd?.subjectPrefix || '',
      forwardDeleteFromS3: fwd ? (fwd.deleteAfterForward ? 'y' : 'n') : 'y',
    });
    setShowReceivingRuleForm(true);
  };

  const parseBoolFlag = (val, defaultVal = false) => {
    const clean = String(val ?? '').trim().toLowerCase();
    if (!clean) return defaultVal;
    return clean === 'y' || clean === 'yes' || clean === 'true' || clean === '1';
  };

  const submitReceivingRule = async () => {
    if (!selectedAccount || !selectedSesRuleSet || !receivingRuleFormData) return;
    setLoading(true);
    setError(null);
    try {
      const recipients = String(receivingRuleFormData.recipients || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const forwardEnabled = parseBoolFlag(receivingRuleFormData.forwardEnabled, false);
      const forwardTo = String(receivingRuleFormData.forwardTo || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const payload = {
        name: receivingRuleFormData.name,
        enabled:
          receivingRuleFormMode === 'edit' ? Boolean(receivingRuleFormData.enabled) : true,
        tlsPolicy: String(receivingRuleFormData.tlsPolicy || '')
          .trim()
          .toLowerCase()
          .startsWith('req')
          ? 'Require'
          : 'Optional',
        scanEnabled: parseBoolFlag(receivingRuleFormData.scanEnabled, true),
        recipients,
        bucketName: receivingRuleFormData.bucketName,
        objectKeyPrefix: receivingRuleFormData.objectKeyPrefix,
        encryptMessage: parseBoolFlag(receivingRuleFormData.encryptMessage, false),
        kmsKeyArn: receivingRuleFormData.kmsKeyArn,
        iamRoleArn: receivingRuleFormData.iamRoleArn || '',
        topicArn: receivingRuleFormData.topicArn || '',
        ensureBucketPolicy: parseBoolFlag(receivingRuleFormData.ensureBucketPolicy, false),
        forwardEnabled,
        forwardTo: forwardEnabled ? forwardTo : [],
        forwardFrom: forwardEnabled ? receivingRuleFormData.forwardFrom || '' : '',
        forwardSubjectPrefix: forwardEnabled
          ? receivingRuleFormData.forwardSubjectPrefix || ''
          : '',
        forwardDeleteFromS3: forwardEnabled
          ? parseBoolFlag(receivingRuleFormData.forwardDeleteFromS3, false)
          : false,
      };
      const msg =
        receivingRuleFormMode === 'edit'
          ? await updateSesReceiptRule(selectedAccount, selectedSesRuleSet.name, payload)
          : await createSesReceiptRule(selectedAccount, selectedSesRuleSet.name, payload);
      setShowReceivingRuleForm(false);
      setReceivingRuleFormData(null);
      setStatusMessage(msg);
      await loadSesReceivingAndHandleError(selectedAccount, selectedSesRuleSet.name);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const cancelReceivingRule = () => {
    setShowReceivingRuleForm(false);
    setReceivingRuleFormData(null);
    setError(null);
  };

  const toggleSelectedSesRule = async () => {
    const rule = sesReceiptRules[selectedReceivingIndex];
    if (!selectedAccount || !selectedSesRuleSet || !rule) return;
    setLoading(true);
    setError(null);
    try {
      const msg = await toggleSesReceiptRule(
        selectedAccount,
        selectedSesRuleSet.name,
        rule.name,
        !rule.enabled
      );
      setStatusMessage(msg);
      await loadSesReceivingAndHandleError(selectedAccount, selectedSesRuleSet.name);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const moveSelectedSesRule = async (direction) => {
    if (!selectedAccount || !selectedSesRuleSet || sesReceiptRules.length < 2) return;
    const targetIdx = selectedReceivingIndex + direction;
    if (targetIdx < 0 || targetIdx >= sesReceiptRules.length) return;

    const names = sesReceiptRules.map((r) => r.name);
    const [moved] = names.splice(selectedReceivingIndex, 1);
    names.splice(targetIdx, 0, moved);

    setLoading(true);
    setError(null);
    try {
      const msg = await reorderSesReceiptRuleSet(selectedAccount, selectedSesRuleSet.name, names);
      setSelectedReceivingIndex(targetIdx);
      setStatusMessage(msg);
      await loadSesReceivingAndHandleError(selectedAccount, selectedSesRuleSet.name);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const applySesBucketPolicyForSelected = async () => {
    const rule = sesReceiptRules[selectedReceivingIndex];
    const bucketName = rule?.s3Action?.bucketName;
    if (!selectedAccount || !bucketName) {
      setError('Selected rule does not have an S3 bucket action.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const msg = await ensureSesS3BucketPolicy(selectedAccount, bucketName);
      setStatusMessage(msg);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const switchSesRuleSet = async () => {
    if (!selectedAccount || sesRuleSets.length < 2) return;
    const currentIdx = sesRuleSets.findIndex((s) => s.name === selectedSesRuleSet?.name);
    const nextSet = sesRuleSets[(currentIdx + 1) % sesRuleSets.length];
    if (nextSet) {
      await loadSesReceivingAndHandleError(selectedAccount, nextSet.name);
    }
  };

  const submitCreateRuleSet = async () => {
    if (!selectedAccount) return;
    setLoading(true);
    setError(null);
    try {
      const msg = await createSesReceiptRuleSet(
        selectedAccount,
        newRuleSetName,
        sesRuleSets.length === 0
      );
      const created = newRuleSetName.trim();
      setShowCreateRuleSetForm(false);
      setNewRuleSetName('');
      setStatusMessage(msg);
      await loadSesReceivingAndHandleError(selectedAccount, created);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const cancelCreateRuleSet = () => {
    setShowCreateRuleSetForm(false);
    setNewRuleSetName('');
    setError(null);
  };

  const activateSelectedSesRuleSet = async () => {
    if (!selectedAccount || !selectedSesRuleSet) return;
    setLoading(true);
    setError(null);
    try {
      const msg = await setActiveSesReceiptRuleSet(selectedAccount, selectedSesRuleSet.name);
      setStatusMessage(msg);
      await loadSesReceivingAndHandleError(selectedAccount, selectedSesRuleSet.name);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const deleteSelectedSesRule = async () => {
    const rule = sesReceiptRules[selectedReceivingIndex];
    if (!selectedAccount || !selectedSesRuleSet || !rule) return;
    setLoading(true);
    setError(null);
    try {
      const msg = await deleteSesReceiptRule(selectedAccount, selectedSesRuleSet.name, rule.name);
      setShowDeleteConfirm(false);
      setStatusMessage(msg);
      await loadSesReceivingAndHandleError(selectedAccount, selectedSesRuleSet.name);
    } catch (err) {
      setError(err.message);
      setShowDeleteConfirm(false);
    } finally {
      setLoading(false);
    }
  };

  const loadIotOverviewAndHandleError = async (account) => {
    setLoading(true);
    setError(null);
    try {
      const data = await getIotWebhookOverview(account);
      setIotOverview(data);
      setSelectedIotChannelIndex((prev) =>
        Math.min(prev, Math.max(0, (data.channels?.length || 1) - 1))
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const loadIotDeviceKeysAndHandleError = async (account, channelId) => {
    setLoading(true);
    setError(null);
    try {
      const keys = await listIotDeviceKeys(account, channelId);
      setIotDeviceKeys(keys);
      setSelectedIotKeyIndex((prev) => Math.min(prev, Math.max(0, (keys.length || 1) - 1)));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const submitAddIotChannel = async (val) => {
    const channelId = (val ?? iotChannelInput).trim();
    if (!channelId) return;
    setLoading(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await createIotWebhookChannel(selectedAccount, channelId, true, '');
      setShowAddIotChannel(false);
      setIotChannelInput('');
      setStatusMessage(
        `Created webhook channel "${res.channel.channelId}" -> ${res.channel.iotTopic}`
      );
      if (res.deviceKey) {
        setCreatedIotKeyResult(res.deviceKey);
      }
      await loadIotOverviewAndHandleError(selectedAccount);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const confirmIotChannelAction = async () => {
    const channels = iotOverview?.channels || [];
    const warnings = iotOverview?.securityWarnings || [];
    const ch = channels[selectedIotChannelIndex];
    setLoading(true);
    setError(null);
    setStatusMessage(null);
    try {
      if (iotConfirmAction === 'delete' && ch) {
        await deleteIotWebhookChannel(selectedAccount, ch.channelId);
        setStatusMessage(`Deleted webhook channel "${ch.channelId}" and revoked its POS keys.`);
      } else if (iotConfirmAction === 'rotate' && ch) {
        await rotateIotWebhookSecret(selectedAccount, ch.channelId);
        setStatusMessage(`Rotated webhook capability URL for "${ch.channelId}".`);
      } else if (iotConfirmAction === 'decommission' && warnings[0]) {
        const msg = await decommissionIotSecurityWarning(
          selectedAccount,
          warnings[0].kind,
          warnings[0].resourceId
        );
        setStatusMessage(msg);
      }
      setIotConfirmAction(null);
      setShowDeleteConfirm(false);
      await loadIotOverviewAndHandleError(selectedAccount);
    } catch (err) {
      setError(err.message);
      setIotConfirmAction(null);
      setShowDeleteConfirm(false);
    } finally {
      setLoading(false);
    }
  };

  const submitAddIotKey = async (val) => {
    if (!selectedIotChannel) return;
    const customName = (val ?? iotKeyUserName).trim();
    setLoading(true);
    setError(null);
    setStatusMessage(null);
    try {
      const created = await createIotDeviceKey(
        selectedAccount,
        selectedIotChannel.channelId,
        customName
      );
      setShowAddIotKey(false);
      setIotKeyUserName('');
      setCreatedIotKeyResult(created);
      setStatusMessage(`Created POS WebSocket key "${created.userName}".`);
      await loadIotDeviceKeysAndHandleError(selectedAccount, selectedIotChannel.channelId);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const confirmIotKeyAction = async () => {
    const target = iotDeviceKeys[selectedIotKeyIndex];
    if (!target || !selectedIotChannel) {
      setIotKeyConfirmAction(null);
      return;
    }
    setLoading(true);
    setError(null);
    setStatusMessage(null);
    try {
      if (iotKeyConfirmAction === 'revoke') {
        await revokeIotDeviceKey(selectedAccount, target.userName);
        setStatusMessage(`Revoked POS WebSocket key "${target.userName}".`);
      } else if (iotKeyConfirmAction === 'recreate') {
        const recreated = await recreateIotDeviceKey(
          selectedAccount,
          selectedIotChannel.channelId,
          target.userName
        );
        setCreatedIotKeyResult(recreated);
        setStatusMessage(`Recreated POS WebSocket key for "${target.userName}".`);
      }
      setIotKeyConfirmAction(null);
      await loadIotDeviceKeysAndHandleError(selectedAccount, selectedIotChannel.channelId);
    } catch (err) {
      setError(err.message);
      setIotKeyConfirmAction(null);
    } finally {
      setLoading(false);
    }
  };

  const sendLiveTestWebhook = async (explicitUrl, explicitChannelId) => {
    const channels = iotOverview?.channels || [];
    const activeCh = selectedIotChannel || channels[selectedIotChannelIndex];
    const url = explicitUrl || activeCh?.webhookUrl;
    const chId = explicitChannelId || activeCh?.channelId || 'TESTSHOP';
    if (!url) return;
    setLoading(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await sendTestIotWebhook({
        webhookUrl: url,
        merchantCode: chId.replace(/[^a-z0-9]/gi, '').slice(0, 8).toUpperCase() || 'TESTSHOP',
      });
      if (res.ok) {
        setStatusMessage(
          `Test webhook delivered (HTTP ${res.statusCode} in ${res.latencyMs} ms, tx=${res.clientTransactionId}).`
        );
      } else {
        setError(`Webhook returned HTTP ${res.statusCode}: ${res.responseBody}`);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // AWS Cost & Invoices handlers
  const COST_PERIODS = ['mtd', 'last-month', '3m', '6m', '12m'];
  const COST_GROUPS = ['SERVICE', 'REGION', 'USAGE_TYPE'];

  const loadCostAndInvoices = async (account, periodVal = costPeriod, groupVal = costGroupBy, customStart = null, customEnd = null) => {
    if (!account) return;
    setLoading(true);
    setError(null);
    setCostWarning(null);
    setInvoicesWarning(null);
    try {
      const [costRes, invRes] = await Promise.allSettled([
        loadCostOverview(account, { period: periodVal, groupBy: groupVal, customStart, customEnd }),
        loadInvoices(account),
      ]);
      if (costRes.status === 'fulfilled') {
        setCostOverview(costRes.value);
      } else {
        setCostWarning(costRes.reason?.message || String(costRes.reason));
      }
      if (invRes.status === 'fulfilled') {
        setInvoicesOverview(invRes.value);
      } else {
        setInvoicesWarning(invRes.reason?.message || String(invRes.reason));
      }
    } finally {
      setLoading(false);
    }
  };

  const openCostRowAction = async () => {
    if (!selectedAccount) return;
    if (costTab === 'details') {
      const row = (costOverview?.groups || [])[selectedCostIndex];
      if (!row || costGroupBy !== 'SERVICE' || !costOverview) return;
      setLoading(true);
      setError(null);
      try {
        const detail = await loadServiceCostDetails(
          selectedAccount,
          row.name,
          costOverview.startDate,
          costOverview.endDate
        );
        setCostServiceDetail(detail);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    } else {
      const inv = (invoicesOverview?.invoices || [])[selectedCostIndex];
      if (!inv || !inv.billingYear || !inv.billingMonth) return;
      const start = `${String(inv.billingYear).padStart(4, '0')}-${String(inv.billingMonth).padStart(2, '0')}-01`;
      const ny = inv.billingMonth === 12 ? inv.billingYear + 1 : inv.billingYear;
      const nm = inv.billingMonth === 12 ? 1 : inv.billingMonth + 1;
      const end = `${String(ny).padStart(4, '0')}-${String(nm).padStart(2, '0')}-01`;
      setCostTab('details');
      setCostPeriod('custom');
      setSelectedCostIndex(0);
      await loadCostAndInvoices(selectedAccount, 'custom', 'SERVICE', start, end);
    }
  };

  const openInvoiceDownloadPrompt = () => {
    if (costTab !== 'invoices') return;
    const inv = (invoicesOverview?.invoices || [])[selectedCostIndex];
    if (!inv) return;
    setError(null);
    setStatusMessage(null);
    setInvoiceDownloadTarget(inv);
    setInvoiceDownloadPath(`./aws-invoice-${inv.billingPeriod}-${inv.invoiceId}.pdf`);
    setShowInvoiceDownloadForm(true);
  };

  const submitInvoiceDownload = async () => {
    if (!selectedAccount || !invoiceDownloadTarget) return;
    setLoading(true);
    setError(null);
    try {
      const res = await downloadInvoicePdf(
        selectedAccount,
        invoiceDownloadTarget.invoiceId,
        invoiceDownloadPath
      );
      setShowInvoiceDownloadForm(false);
      setInvoiceDownloadTarget(null);
      setStatusMessage(`Downloaded invoice #${res.invoiceId} (${res.bytesWritten} bytes) to ${res.savedPath}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // Domain Tester & Registrar handlers
  const loadOwnedDomainsQuietly = async (account, reportError = false) => {
    if (!account) return;
    setLoading(true);
    try {
      const data = await listRegisteredDomains(account);
      setOwnedDomainsOverview(data);
    } catch (err) {
      if (reportError) setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const loadTldPricesList = async (account) => {
    if (!account) return;
    setLoading(true);
    setError(null);
    try {
      const data = await listTldPrices(account);
      setTldPrices(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const submitDomainSearch = async () => {
    if (!selectedAccount) return;
    setShowDomainSearchForm(false);
    setLoading(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await checkDomain(selectedAccount, domainQuery, {
        includeSuggestions: true,
        onlyAvailable: onlyAvailableDomains,
        suggestionCount: 12,
      });
      setDomainCheckResult(res);
      setDomainTab('check');
      setSelectedDomainIndex(0);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const openBuySelectedDomain = () => {
    if (domainTab !== 'check' || !domainCheckResult) return;
    const rows = [
      {
        domainName: domainCheckResult.domainName,
        tld: domainCheckResult.tld,
        available: domainCheckResult.available,
        registrationPrice: domainCheckResult.price?.registrationPrice ?? null,
        currency: domainCheckResult.price?.currency || 'USD',
      },
      ...(domainCheckResult.suggestions || []),
    ];
    const target = rows[selectedDomainIndex];
    if (!target) return;
    if (!target.available) {
      setError(`Domain "${target.domainName}" is not available for registration.`);
      return;
    }
    setError(null);
    setStatusMessage(null);
    setBuyDomainTarget(target);
  };

  const prefillBuyContact = async (existingDomainName) => {
    if (!selectedAccount || !existingDomainName) return;
    setLoading(true);
    setError(null);
    try {
      const tpl = await getDomainContactTemplate(selectedAccount, existingDomainName);
      setBuyDomainFormData((prev) => ({ ...prev, ...tpl }));
      setStatusMessage(`Prefilled contact details from "${existingDomainName}".`);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const submitBuyDomain = async () => {
    if (!selectedAccount || !buyDomainTarget) return;
    setLoading(true);
    setError(null);
    try {
      const years = Math.max(1, Math.min(10, Number.parseInt(String(buyDomainFormData.durationInYears || '1'), 10) || 1));
      const maxPrice =
        buyDomainTarget.registrationPrice !== null
          ? Math.round(buyDomainTarget.registrationPrice * years * 100) / 100
          : null;
      const res = await registerDomain(selectedAccount, {
        domainName: buyDomainTarget.domainName,
        durationInYears: years,
        autoRenew: true,
        privacyProtect: true,
        contact: buyDomainFormData,
        maxPrice,
        currency: buyDomainTarget.currency || 'USD',
      });
      setBuyDomainTarget(null);
      setStatusMessage(res.message);
      await loadOwnedDomainsQuietly(selectedAccount);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const getFilteredNotifications = () => {
    const all = notificationsOverview?.notifications || [];
    if (notificationsFilter === 'managed') return all.filter((n) => n.category === 'managed');
    if (notificationsFilter === 'attention') {
      return all.filter((n) => {
        const st = String(n.eventStatus || '').toUpperCase();
        const nt = String(n.notificationType || '').toUpperCase();
        return st === 'UNHEALTHY' || nt === 'ALERT' || nt === 'WARNING';
      });
    }
    return all;
  };

  const loadNotificationsAndHandleError = async (account) => {
    if (!account) return;
    setLoading(true);
    setError(null);
    try {
      const data = await loadNotifications(account, 50);
      setNotificationsOverview(data);
      setSelectedNotificationIndex(0);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const openSelectedNotificationDetail = async () => {
    if (!selectedAccount) return;
    const item = getFilteredNotifications()[selectedNotificationIndex];
    if (!item) return;
    setLoading(true);
    setError(null);
    try {
      const detail = await loadNotificationDetail(
        selectedAccount,
        item.arn,
        item.category,
        item.hubRegion
      );
      setNotificationDetail(detail);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // Determine which context we're in
  const getCurrentList = () => {
    if (screen === 'manage-accounts') return accounts;
    if (screen === 's3-buckets') return buckets;
    if (screen === 's3-objects') return objects;
    if (screen === 's3-keys') return bucketKeys;
    if (screen === 'ses-identities') return sesIdentities;
    if (screen === 'ses-keys') return sesSenderKeys;
    if (screen === 'ses-receiving') return sesReceiptRules;
    if (screen === 'ec2-instances') return [...ec2Instances, ...elasticIps];
    if (screen === 'iot-webhooks') return iotOverview?.channels || [];
    if (screen === 'iot-keys') return iotDeviceKeys;
    if (screen === 'cost') {
      return costTab === 'details'
        ? costOverview?.groups || []
        : invoicesOverview?.invoices || [];
    }
    if (screen === 'domain-tester') {
      if (domainTab === 'pricing') return tldPrices;
      if (domainTab === 'owned') return ownedDomainsOverview?.domains || [];
      return domainCheckResult
        ? [domainCheckResult, ...(domainCheckResult.suggestions || [])]
        : [];
    }
    if (screen === 'notifications') return getFilteredNotifications();
    if (screen === 'rules') return rules;
    return records;
  };

  const getCurrentIndex = () => {
    if (screen === 'manage-accounts') return selectedAccountIndex;
    if (screen === 's3-buckets') return selectedBucketIndex;
    if (screen === 's3-objects') return selectedObjectIndex;
    if (screen === 's3-keys') return selectedKeyIndex;
    if (screen === 'ses-identities') return selectedSesIndex;
    if (screen === 'ses-keys') return selectedSesKeyIndex;
    if (screen === 'ses-receiving') return selectedReceivingIndex;
    if (screen === 'ec2-instances') return selectedEc2Index;
    if (screen === 'iot-webhooks') return selectedIotChannelIndex;
    if (screen === 'iot-keys') return selectedIotKeyIndex;
    if (screen === 'cost') return selectedCostIndex;
    if (screen === 'domain-tester') return selectedDomainIndex;
    if (screen === 'notifications') return selectedNotificationIndex;
    if (screen === 'rules') return selectedRuleIndex;
    return selectedRecordIndex;
  };

  const currentRecords = getCurrentList();
  const currentIndex = getCurrentIndex();

  // Keyboard navigation handlers
  const navigationActions = {
    handleDeleteConfirm:
      screen === 'iot-webhooks'
        ? confirmIotChannelAction
        : screen === 'iot-keys'
          ? confirmIotKeyAction
          : screen === 'ec2-instances'
        ? confirmEc2Action
        : screen === 's3-keys'
          ? confirmBucketKeyAction
          : screen === 'ses-keys'
            ? confirmSesKeyAction
            : screen === 'ses-receiving'
              ? deleteSelectedSesRule
              : screen === 'ses-identities'
              ? deleteSesIdentity
              : screen === 'manage-accounts'
                ? deleteAccount
                : screen === 's3-buckets'
                  ? deleteBucket
                  : screen === 's3-objects'
                    ? deleteObject
                    : screen === 'rules'
                      ? deleteRule
                      : deleteRecord,
    handleDeleteCancel: () => {
      setShowDeleteConfirm(false);
      setKeyConfirmAction(null);
      setSesKeyConfirmAction(null);
      setEc2ConfirmAction(null);
      setIotConfirmAction(null);
      setIotKeyConfirmAction(null);
    },
    handleAddRecord: (recordType) => {
      if (screen === 'iot-webhooks') {
        setError(null);
        setStatusMessage(null);
        setIotChannelInput('');
        setShowAddIotChannel(true);
        return;
      }
      if (screen === 'iot-keys') {
        setError(null);
        setStatusMessage(null);
        setIotKeyUserName('');
        setShowAddIotKey(true);
        return;
      }
      if (screen === 'manage-accounts') {
        openAddAccount();
      } else if (screen === 's3-buckets') {
        setError(null);
        setStatusMessage(null);
        setBucketFormData({
          name: '',
          region: selectedAccount?.region || 'us-east-1',
          iamAccess: 'none',
          iamUserName: '',
          enableCors: false,
        });
        setShowAddBucket(true);
      } else if (screen === 's3-objects') {
        openUploadForm();
      } else if (screen === 's3-keys') {
        openAddBucketKey(recordType === 'put-only' ? 'put-only' : 'read-only');
      } else if (screen === 'ses-identities') {
        setError(null);
        setStatusMessage(null);
        setSesIdentityInput('');
        setShowAddSesIdentity(true);
      } else if (screen === 'ses-keys') {
        setError(null);
        setStatusMessage(null);
        setSesKeyUserName('');
        setShowAddSesKey(true);
      } else if (screen === 'ses-receiving') {
        openAddReceivingRule();
      } else if (screen === 'rules') {
        setRuleData({ protocol: 'tcp', fromPort: 80, toPort: 80, source: '0.0.0.0/0', description: '' });
        setShowAddRule(true);
      } else {
        setNewRecord({ name: '', value: '', ttl: 300, type: recordType || 'A' });
        setShowAddRecord(true);
      }
    },
    handleEditItem: () => {
      if (screen === 'manage-accounts') {
        openEditAccount();
      } else if (screen === 'ses-receiving') {
        openEditReceivingRule();
      }
    },
    handleSelectItem: () => {
      if (screen === 's3-buckets') {
        const bucket = buckets[selectedBucketIndex];
        if (!bucket) return;
        setSelectedBucket(bucket);
        setBucketPrefix('');
        setSelectedObjectIndex(0);
        setStatusMessage(null);
        setError(null);
        setScreen('s3-objects');
      } else if (screen === 's3-objects') {
        const item = objects[selectedObjectIndex];
        if (item?.isFolder) {
          setBucketPrefix(item.key);
          setSelectedObjectIndex(0);
          setStatusMessage(null);
          setError(null);
        }
      }
    },
    handleDownloadItem: () => {
      if (screen === 's3-objects') {
        openDownloadForm();
      }
    },
    handleManageKeys: () => {
      if (screen === 's3-buckets') {
        const bucket = buckets[selectedBucketIndex];
        if (!bucket) return;
        setSelectedBucket(bucket);
        setKeysReturnScreen('s3-buckets');
        setSelectedKeyIndex(0);
        setBucketKeys([]);
        setAddKeyRole(null);
        setKeyConfirmAction(null);
        setStatusMessage(null);
        setError(null);
        setScreen('s3-keys');
      } else if (screen === 's3-objects' && selectedBucket) {
        setKeysReturnScreen('s3-objects');
        setSelectedKeyIndex(0);
        setBucketKeys([]);
        setAddKeyRole(null);
        setKeyConfirmAction(null);
        setStatusMessage(null);
        setError(null);
        setScreen('s3-keys');
      }
    },
    handleToggleBucketCors: () => {
      if (screen === 's3-buckets' || screen === 's3-objects') {
        toggleBucketCors();
      }
    },
    handleRecreateKey: () => {
      if (screen === 's3-keys' && bucketKeys[selectedKeyIndex]) {
        setError(null);
        setStatusMessage(null);
        setKeyConfirmAction('recreate');
      } else if (screen === 'ses-keys' && sesSenderKeys[selectedSesKeyIndex]) {
        setError(null);
        setStatusMessage(null);
        setSesKeyConfirmAction('recreate');
      } else if (screen === 'iot-keys' && iotDeviceKeys[selectedIotKeyIndex]) {
        setError(null);
        setStatusMessage(null);
        setIotKeyConfirmAction('recreate');
      }
    },
    handleManageIotKeys: () => {
      if (screen === 'iot-webhooks') {
        const ch = (iotOverview?.channels || [])[selectedIotChannelIndex];
        if (!ch) return;
        setSelectedIotChannel(ch);
        setIotDeviceKeys([]);
        setSelectedIotKeyIndex(0);
        setShowAddIotKey(false);
        setIotKeyConfirmAction(null);
        setCreatedIotKeyResult(null);
        setStatusMessage(null);
        setError(null);
        setScreen('iot-keys');
      }
    },
    handleRotateIotSecret: () => {
      if (screen === 'iot-webhooks') {
        const ch = (iotOverview?.channels || [])[selectedIotChannelIndex];
        if (!ch) return;
        setError(null);
        setStatusMessage(null);
        setIotConfirmAction('rotate');
      }
    },
    handleTestIotWebhook: () => {
      if (screen === 'iot-webhooks' || screen === 'iot-keys') {
        sendLiveTestWebhook();
      }
    },
    handleDecommissionIotWarning: () => {
      if (screen === 'iot-webhooks' && (iotOverview?.securityWarnings || []).length > 0) {
        setError(null);
        setStatusMessage(null);
        setIotConfirmAction('decommission');
      }
    },
    handleCostTabSwitch: () => {
      setCostTab((prev) => (prev === 'details' ? 'invoices' : 'details'));
      setSelectedCostIndex(0);
    },
    handleCostCyclePeriod: () => {
      const idx = COST_PERIODS.indexOf(costPeriod);
      const next = COST_PERIODS[(idx + 1) % COST_PERIODS.length];
      setCostPeriod(next);
      setSelectedCostIndex(0);
      loadCostAndInvoices(selectedAccount, next, costGroupBy);
    },
    handleCostCycleGroupBy: () => {
      const idx = COST_GROUPS.indexOf(costGroupBy);
      const next = COST_GROUPS[(idx + 1) % COST_GROUPS.length];
      setCostGroupBy(next);
      setSelectedCostIndex(0);
      loadCostAndInvoices(selectedAccount, costPeriod, next);
    },
    handleCostRefresh: () => {
      loadCostAndInvoices(selectedAccount, costPeriod, costGroupBy);
    },
    handleCostSelectRow: () => {
      openCostRowAction();
    },
    handleCostDownloadInvoice: () => {
      openInvoiceDownloadPrompt();
    },
    handleDomainTabSwitch: () => {
      const order = ['check', 'pricing', 'owned'];
      const next = order[(order.indexOf(domainTab) + 1) % order.length];
      setDomainTab(next);
      setSelectedDomainIndex(0);
      if (next === 'pricing' && tldPrices.length === 0) {
        loadTldPricesList(selectedAccount);
      } else if (next === 'owned' && !ownedDomainsOverview) {
        loadOwnedDomainsQuietly(selectedAccount, true);
      }
    },
    handleDomainOpenSearch: () => {
      setError(null);
      setStatusMessage(null);
      setShowDomainSearchForm(true);
    },
    handleDomainToggleOnlyAvail: () => {
      setOnlyAvailableDomains((prev) => !prev);
    },
    handleDomainOpenBuy: () => {
      openBuySelectedDomain();
    },
    handleDomainRefresh: () => {
      if (domainTab === 'pricing') {
        loadTldPricesList(selectedAccount);
      } else if (domainTab === 'owned') {
        loadOwnedDomainsQuietly(selectedAccount, true);
      } else if (domainQuery.trim()) {
        submitDomainSearch();
      }
    },
    handleNotificationsOpenDetail: () => {
      openSelectedNotificationDetail();
    },
    handleNotificationsCycleFilter: () => {
      const order = ['all', 'managed', 'attention'];
      const next = order[(order.indexOf(notificationsFilter) + 1) % order.length];
      setNotificationsFilter(next);
      setSelectedNotificationIndex(0);
    },
    handleNotificationsRefresh: () => {
      loadNotificationsAndHandleError(selectedAccount);
    },
    handleManageSesKeys: () => {
      if (screen === 'ses-identities') {
        const target = sesIdentities[selectedSesIndex];
        if (!target) return;
        if (target.identityType !== 'EMAIL_ADDRESS') {
          setError('SMTP sender keys are managed per email address identity. Select an [EMAIL] row.');
          return;
        }
        setSelectedSesIdentity(target);
        setSesSenderKeys([]);
        setSelectedSesKeyIndex(0);
        setShowAddSesKey(false);
        setSesKeyConfirmAction(null);
        setCreatedSesKeyResult(null);
        setShowSmtpTestForm(false);
        setStatusMessage(null);
        setError(null);
        setScreen('ses-keys');
      }
    },
    handleTestSesSmtp: () => {
      if (screen === 'ses-keys') {
        openSmtpTester();
      }
    },
    handleOpenSesReceiving: () => {
      if (screen === 'ses-identities') {
        setStatusMessage(null);
        setError(null);
        setScreen('ses-receiving');
      }
    },
    handleToggleSesRule: () => {
      if (screen === 'ses-receiving') {
        toggleSelectedSesRule();
      }
    },
    handleUpgradeSesForwarder: async () => {
      if (screen !== 'ses-receiving' || !selectedAccount || !selectedSesRuleSet) return;
      const rule = sesReceiptRules[selectedReceivingIndex];
      const fnName = rule?.forwardAction?.functionName;
      if (!fnName) {
        setError('Selected rule has no managed Lambda forwarder to upgrade.');
        return;
      }
      setLoading(true);
      setError(null);
      setStatusMessage(null);
      try {
        const msg = await upgradeSesForwarderRuntime(selectedAccount, fnName);
        setStatusMessage(msg);
        await loadSesReceivingAndHandleError(selectedAccount, selectedSesRuleSet.name);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    },
    handleMoveSesRuleUp: () => {
      if (screen === 'ses-receiving') {
        moveSelectedSesRule(-1);
      }
    },
    handleMoveSesRuleDown: () => {
      if (screen === 'ses-receiving') {
        moveSelectedSesRule(1);
      }
    },
    handleEnsureSesBucketPolicy: () => {
      if (screen === 'ses-receiving') {
        applySesBucketPolicyForSelected();
      }
    },
    handleSwitchSesRuleSet: () => {
      if (screen === 'ses-receiving') {
        switchSesRuleSet();
      }
    },
    handleCreateSesRuleSet: () => {
      if (screen === 'ses-receiving') {
        setError(null);
        setStatusMessage(null);
        setNewRuleSetName('');
        setShowCreateRuleSetForm(true);
      }
    },
    handleActivateSesRuleSet: () => {
      if (screen === 'ses-receiving') {
        activateSelectedSesRuleSet();
      }
    },
    handlePublishSesDkim: () => {
      if (screen === 'ses-identities') {
        publishSesDkim();
      }
    },
    handlePublishSesMx: () => {
      if (screen === 'ses-identities') {
        publishSesMx();
      }
    },
    handleResendSesVerification: () => {
      if (screen === 'ses-identities') {
        resendSesVerification();
      }
    },
    handleViewSesDkim: () => {
      if (screen === 'ses-identities') {
        const target = sesIdentities[selectedSesIndex];
        if (!target) return;
        setError(null);
        setStatusMessage(null);
        setShowSesDkimModal(true);
      }
    },
    handleToggleEc2Lock: () => {
      if (screen === 'ec2-instances') {
        toggleEc2Lock();
      }
    },
    handleRebootEc2Instance: () => {
      if (screen === 'ec2-instances') {
        promptRebootEc2();
      }
    },
    handleStartStopEc2Instance: () => {
      if (screen === 'ec2-instances') {
        promptStartStopEc2();
      }
    },
    handleViewEc2Details: () => {
      if (screen === 'ec2-instances') {
        if (selectedEc2Index < ec2Instances.length) {
          setError(null);
          setStatusMessage(null);
          setShowEc2DetailsModal(true);
        } else {
          openAssociateEip();
        }
      }
    },
    handleAllocateEip: () => {
      if (screen === 'ec2-instances') {
        setError(null);
        setStatusMessage(null);
        setNewEipName('');
        setShowAllocateEipModal(true);
      }
    },
    handleAssociateEip: () => {
      if (screen === 'ec2-instances') {
        openAssociateEip();
      }
    },
    handleEditEipPtr: () => {
      if (screen === 'ec2-instances') {
        openEditEipPtr();
      }
    },
    handleDisassociateEip: () => {
      if (screen === 'ec2-instances') {
        promptDisassociateEip();
      }
    },
    handleReleaseEip: () => {
      if (screen === 'ec2-instances') {
        promptReleaseEip();
      }
    },
    handleTabEc2Section: () => {
      if (screen === 'ec2-instances') {
        if (selectedEc2Index < ec2Instances.length && elasticIps.length > 0) {
          setSelectedEc2Index(ec2Instances.length);
        } else if (ec2Instances.length > 0) {
          setSelectedEc2Index(0);
        }
      }
    },
    handleDeleteRecord: () => {
      if (screen === 's3-objects' && objects[selectedObjectIndex]?.isFolder) {
        setError('Folders cannot be deleted directly. Open the folder and delete objects inside.');
        return;
      }
      if (screen === 's3-keys') {
        if (!bucketKeys[selectedKeyIndex]) return;
        setError(null);
        setStatusMessage(null);
        setKeyConfirmAction('revoke');
        return;
      }
      if (screen === 'ses-keys') {
        if (!sesSenderKeys[selectedSesKeyIndex]) return;
        setError(null);
        setStatusMessage(null);
        setSesKeyConfirmAction('revoke');
        return;
      }
      if (screen === 'iot-webhooks') {
        if (!(iotOverview?.channels || [])[selectedIotChannelIndex]) return;
        setError(null);
        setStatusMessage(null);
        setIotConfirmAction('delete');
        return;
      }
      if (screen === 'iot-keys') {
        if (!iotDeviceKeys[selectedIotKeyIndex]) return;
        setError(null);
        setStatusMessage(null);
        setIotKeyConfirmAction('revoke');
        return;
      }
      setError(null);
      setStatusMessage(null);
      setShowDeleteConfirm(true);
    },
    handleUpArrow: () => {
      if (screen === 'manage-accounts') {
        setSelectedAccountIndex((prev) => Math.max(0, prev - 1));
      } else if (screen === 's3-buckets') {
        setSelectedBucketIndex((prev) => Math.max(0, prev - 1));
      } else if (screen === 's3-objects') {
        setSelectedObjectIndex((prev) => Math.max(0, prev - 1));
      } else if (screen === 's3-keys') {
        setSelectedKeyIndex((prev) => Math.max(0, prev - 1));
      } else if (screen === 'ses-identities') {
        setSelectedSesIndex((prev) => Math.max(0, prev - 1));
      } else if (screen === 'ses-keys') {
        setSelectedSesKeyIndex((prev) => Math.max(0, prev - 1));
      } else if (screen === 'ses-receiving') {
        setSelectedReceivingIndex((prev) => Math.max(0, prev - 1));
      } else if (screen === 'ec2-instances') {
        setSelectedEc2Index((prev) => Math.max(0, prev - 1));
      } else if (screen === 'iot-webhooks') {
        setSelectedIotChannelIndex((prev) => Math.max(0, prev - 1));
      } else if (screen === 'iot-keys') {
        setSelectedIotKeyIndex((prev) => Math.max(0, prev - 1));
      } else if (screen === 'cost') {
        setSelectedCostIndex((prev) => Math.max(0, prev - 1));
      } else if (screen === 'domain-tester') {
        setSelectedDomainIndex((prev) => Math.max(0, prev - 1));
      } else if (screen === 'notifications') {
        setSelectedNotificationIndex((prev) => Math.max(0, prev - 1));
      } else if (screen === 'rules') {
        setSelectedRuleIndex(prev => Math.max(0, prev - 1));
      } else {
        setSelectedRecordIndex(prev => Math.max(0, prev - 1));
      }
    },
    handleDownArrow: () => {
      if (screen === 'manage-accounts') {
        setSelectedAccountIndex((prev) => Math.min(accounts.length - 1, prev + 1));
      } else if (screen === 's3-buckets') {
        setSelectedBucketIndex((prev) => Math.min(buckets.length - 1, prev + 1));
      } else if (screen === 's3-objects') {
        setSelectedObjectIndex((prev) => Math.min(objects.length - 1, prev + 1));
      } else if (screen === 's3-keys') {
        setSelectedKeyIndex((prev) => Math.min(bucketKeys.length - 1, prev + 1));
      } else if (screen === 'ses-identities') {
        setSelectedSesIndex((prev) => Math.min(sesIdentities.length - 1, prev + 1));
      } else if (screen === 'ses-keys') {
        setSelectedSesKeyIndex((prev) => Math.min(sesSenderKeys.length - 1, prev + 1));
      } else if (screen === 'ses-receiving') {
        setSelectedReceivingIndex((prev) => Math.min(sesReceiptRules.length - 1, prev + 1));
      } else if (screen === 'ec2-instances') {
        const total = ec2Instances.length + elasticIps.length;
        setSelectedEc2Index((prev) => Math.min(Math.max(0, total - 1), prev + 1));
      } else if (screen === 'iot-webhooks') {
        const total = (iotOverview?.channels || []).length;
        setSelectedIotChannelIndex((prev) => Math.min(Math.max(0, total - 1), prev + 1));
      } else if (screen === 'iot-keys') {
        setSelectedIotKeyIndex((prev) => Math.min(Math.max(0, iotDeviceKeys.length - 1), prev + 1));
      } else if (screen === 'cost') {
        const total =
          costTab === 'details'
            ? (costOverview?.groups || []).length
            : (invoicesOverview?.invoices || []).length;
        setSelectedCostIndex((prev) => Math.min(Math.max(0, total - 1), prev + 1));
      } else if (screen === 'domain-tester') {
        const total =
          domainTab === 'pricing'
            ? tldPrices.length
            : domainTab === 'owned'
              ? (ownedDomainsOverview?.domains || []).length
              : domainCheckResult
                ? 1 + (domainCheckResult.suggestions || []).length
                : 0;
        setSelectedDomainIndex((prev) => Math.min(Math.max(0, total - 1), prev + 1));
      } else if (screen === 'notifications') {
        const total = getFilteredNotifications().length;
        setSelectedNotificationIndex((prev) => Math.min(Math.max(0, total - 1), prev + 1));
      } else if (screen === 'rules') {
        setSelectedRuleIndex(prev => Math.min(rules.length - 1, prev + 1));
      } else {
        setSelectedRecordIndex(prev => Math.min(records.length - 1, prev + 1));
      }
    },
    handleEscape: () => {
      if (createdIamResult) {
        dismissCreatedIamResult();
      } else if (createdSesKeyResult) {
        setCreatedSesKeyResult(null);
      } else if (createdIotKeyResult) {
        setCreatedIotKeyResult(null);
      } else if (costServiceDetail) {
        setCostServiceDetail(null);
      } else if (showInvoiceDownloadForm) {
        setShowInvoiceDownloadForm(false);
        setInvoiceDownloadTarget(null);
      } else if (showDomainSearchForm) {
        setShowDomainSearchForm(false);
      } else if (buyDomainTarget) {
        setBuyDomainTarget(null);
      } else if (notificationDetail) {
        setNotificationDetail(null);
      } else if (showAddIotChannel) {
        setShowAddIotChannel(false);
        setError(null);
      } else if (showAddIotKey) {
        setShowAddIotKey(false);
        setError(null);
      } else if (showSmtpTestForm) {
        cancelSmtpTest();
      } else if (showReceivingRuleForm) {
        cancelReceivingRule();
      } else if (showCreateRuleSetForm) {
        cancelCreateRuleSet();
      } else if (showAddSesKey) {
        cancelAddSesKey();
      } else if (showSesDkimModal) {
        setShowSesDkimModal(false);
      } else if (showEc2DetailsModal) {
        setShowEc2DetailsModal(false);
      } else if (showAllocateEipModal) {
        setShowAllocateEipModal(false);
        setError(null);
      } else if (showAssociateEipModal) {
        setShowAssociateEipModal(false);
        setError(null);
      } else if (showPtrEipModal) {
        setShowPtrEipModal(false);
        setError(null);
      } else if (addKeyRole) {
        cancelAddBucketKey();
      } else if (showAddSesIdentity) {
        setShowAddSesIdentity(false);
        setError(null);
      } else if (showPinSetupModal) {
        cancelPinSetup();
      } else if (accountFormMode) {
        cancelAccountForm();
      } else if (objectFormMode) {
        cancelObjectForm();
      } else if (showAddBucket) {
        setShowAddBucket(false);
        setError(null);
      } else if (showAddRecord) {
        setShowAddRecord(false);
      } else if (showAddRule) {
        setShowAddRule(false);
      } else if (screen === 'ses-receiving') {
        setScreen('ses-identities');
        setShowReceivingRuleForm(false);
        setReceivingRuleFormData(null);
        setShowCreateRuleSetForm(false);
        setStatusMessage(null);
        setError(null);
      } else if (screen === 'ses-keys') {
        setScreen('ses-identities');
        setSelectedSesIdentity(null);
        setSesSenderKeys([]);
        setSelectedSesKeyIndex(0);
        setShowAddSesKey(false);
        setSesKeyConfirmAction(null);
        setCreatedSesKeyResult(null);
        setShowSmtpTestForm(false);
        setStatusMessage(null);
        setError(null);
      } else if (screen === 's3-keys') {
        setScreen(keysReturnScreen || 's3-buckets');
        setBucketKeys([]);
        setSelectedKeyIndex(0);
        setAddKeyRole(null);
        setKeyConfirmAction(null);
        setStatusMessage(null);
        setError(null);
      } else if (screen === 's3-objects') {
        if (bucketPrefix) {
          setBucketPrefix(getParentPrefix(bucketPrefix));
          setSelectedObjectIndex(0);
          setStatusMessage(null);
          setError(null);
        } else {
          setScreen('s3-buckets');
          setSelectedBucket(null);
          setObjects([]);
          setSelectedObjectIndex(0);
          setStatusMessage(null);
          setError(null);
        }
      } else if (screen === 's3-buckets') {
        setScreen('account');
        setSelectedAccount(null);
        setBuckets([]);
        setSelectedBucket(null);
        setSelectedBucketIndex(0);
        setStatusMessage(null);
        setError(null);
      } else if (screen === 'ses-identities') {
        setScreen('account');
        setSelectedAccount(null);
        setSesIdentities([]);
        setSelectedSesIndex(0);
        setShowAddSesIdentity(false);
        setStatusMessage(null);
        setError(null);
      } else if (screen === 'ec2-instances') {
        setScreen('account');
        setSelectedAccount(null);
        setEc2Instances([]);
        setElasticIps([]);
        setSelectedEc2Index(0);
        setShowEc2DetailsModal(false);
        setShowAllocateEipModal(false);
        setShowAssociateEipModal(false);
        setShowPtrEipModal(false);
        setEc2ConfirmAction(null);
        setStatusMessage(null);
        setError(null);
      } else if (screen === 'iot-keys') {
        setScreen('iot-webhooks');
        setSelectedIotChannel(null);
        setIotDeviceKeys([]);
        setSelectedIotKeyIndex(0);
        setShowAddIotKey(false);
        setIotKeyConfirmAction(null);
        setCreatedIotKeyResult(null);
        setStatusMessage(null);
        setError(null);
        loadIotOverviewAndHandleError(selectedAccount);
      } else if (screen === 'iot-webhooks') {
        setScreen('account');
        setSelectedAccount(null);
        setIotOverview(null);
        setSelectedIotChannelIndex(0);
        setShowAddIotChannel(false);
        setIotConfirmAction(null);
        setCreatedIotKeyResult(null);
        setStatusMessage(null);
        setError(null);
      } else if (screen === 'cost') {
        setScreen('account');
        setSelectedAccount(null);
        setCostOverview(null);
        setInvoicesOverview(null);
        setCostServiceDetail(null);
        setShowInvoiceDownloadForm(false);
        setSelectedCostIndex(0);
        setStatusMessage(null);
        setError(null);
      } else if (screen === 'domain-tester') {
        setScreen('account');
        setSelectedAccount(null);
        setDomainCheckResult(null);
        setTldPrices([]);
        setOwnedDomainsOverview(null);
        setBuyDomainTarget(null);
        setShowDomainSearchForm(false);
        setSelectedDomainIndex(0);
        setStatusMessage(null);
        setError(null);
      } else if (screen === 'notifications') {
        setScreen('account');
        setSelectedAccount(null);
        setNotificationsOverview(null);
        setNotificationDetail(null);
        setSelectedNotificationIndex(0);
        setStatusMessage(null);
        setError(null);
      } else if (screen === 'records' || screen === 'rules') {
        if (screen === 'records') {
          setScreen('zone');
          setSelectedZone(null);
        } else {
          setScreen('sg');
          setSelectedGroup(null);
        }
      } else if (screen === 'zone' || screen === 'sg') {
        setScreen('account');
        setSelectedAccount(null);
        setHostedZones([]);
        setSelectedZone(null);
        setSecurityGroups([]);
        setSelectedGroup(null);
      } else if (screen === 'account' || screen === 'manage-accounts') {
        setScreen('resource');
        setSelectedResource(null);
        setStatusMessage(null);
        setError(null);
      } else if (screen === 'resource' || screen === 'pin-unlock') {
        exit();
      }
    },
    exit,
  };

  const navigationState = {
    screen,
    showAddRecord:
      screen === 'pin-unlock' ||
      showPinSetupModal ||
      showAddRecord ||
      showAddRule ||
      showAddBucket ||
      showAddSesIdentity ||
      showSesDkimModal ||
      showAddSesKey ||
      showSmtpTestForm ||
      showReceivingRuleForm ||
      showCreateRuleSetForm ||
      showEc2DetailsModal ||
      showAllocateEipModal ||
      showAssociateEipModal ||
      showPtrEipModal ||
      Boolean(accountFormMode) ||
      Boolean(objectFormMode) ||
      Boolean(addKeyRole) ||
      Boolean(createdIamResult) ||
      Boolean(createdSesKeyResult) ||
      Boolean(createdIotKeyResult) ||
      showAddIotChannel ||
      showAddIotKey ||
      Boolean(costServiceDetail) ||
      showInvoiceDownloadForm ||
      showDomainSearchForm ||
      Boolean(buyDomainTarget) ||
      Boolean(notificationDetail),
    showDeleteConfirm:
      showDeleteConfirm ||
      Boolean(keyConfirmAction) ||
      Boolean(sesKeyConfirmAction) ||
      Boolean(ec2ConfirmAction) ||
      Boolean(iotConfirmAction) ||
      Boolean(iotKeyConfirmAction),
    records: currentRecords,
    selectedRecordIndex: currentIndex,
  };

  // Use the keyboard navigation hook
  useKeyboardNavigation(navigationState, navigationActions);

  return (
    <App
      screen={screen}
      setScreen={setScreen}
      accounts={accounts}
      selectedAccount={selectedAccount}
      setSelectedAccount={setSelectedAccount}
      hostedZones={hostedZones}
      selectedZone={selectedZone}
      setSelectedZone={setSelectedZone}
      records={records}
      loading={loading}
      error={error}
      showAddRecord={showAddRecord}
      setShowAddRecord={setShowAddRecord}
      newRecord={newRecord}
      setNewRecord={setNewRecord}
      addRecord={addRecord}
      selectedRecordIndex={selectedRecordIndex}
      showDeleteConfirm={showDeleteConfirm}
      setShowDeleteConfirm={setShowDeleteConfirm}
      deleteRecord={deleteRecord}
      selectedResource={selectedResource}
      setSelectedResource={setSelectedResource}
      securityGroups={securityGroups}
      selectedGroup={selectedGroup}
      setSelectedGroup={setSelectedGroup}
      rules={rules}
      showAddRule={showAddRule}
      setShowAddRule={setShowAddRule}
      ruleData={ruleData}
      setRuleData={setRuleData}
      addRule={addRule}
      selectedRuleIndex={selectedRuleIndex}
      deleteRule={deleteRule}
      selectedAccountIndex={selectedAccountIndex}
      authStatus={authStatus}
      pinUnlockInput={pinUnlockInput}
      setPinUnlockInput={setPinUnlockInput}
      submitPinUnlock={submitPinUnlock}
      accountFormMode={accountFormMode}
      editingProfile={editingProfile}
      accountFormData={accountFormData}
      setAccountFormData={setAccountFormData}
      saveAccount={saveAccount}
      cancelAccountForm={cancelAccountForm}
      showPinSetupModal={showPinSetupModal}
      pinSetupInput={pinSetupInput}
      setPinSetupInput={setPinSetupInput}
      pinSetupConfirmInput={pinSetupConfirmInput}
      setPinSetupConfirmInput={setPinSetupConfirmInput}
      submitPinSetup={submitPinSetup}
      cancelPinSetup={cancelPinSetup}
      statusMessage={statusMessage}
      buckets={buckets}
      selectedBucket={selectedBucket}
      selectedBucketIndex={selectedBucketIndex}
      showAddBucket={showAddBucket}
      setShowAddBucket={setShowAddBucket}
      bucketFormData={bucketFormData}
      setBucketFormData={setBucketFormData}
      addBucket={addBucket}
      createdIamResult={createdIamResult}
      dismissCreatedIamResult={dismissCreatedIamResult}
      bucketPrefix={bucketPrefix}
      objects={objects}
      selectedObjectIndex={selectedObjectIndex}
      objectFormMode={objectFormMode}
      objectFormData={objectFormData}
      setObjectFormData={setObjectFormData}
      submitObjectForm={submitObjectForm}
      cancelObjectForm={cancelObjectForm}
      bucketRegion={bucketRegion}
      bucketKeys={bucketKeys}
      selectedKeyIndex={selectedKeyIndex}
      addKeyRole={addKeyRole}
      addKeyUserName={addKeyUserName}
      setAddKeyUserName={setAddKeyUserName}
      submitAddBucketKey={submitAddBucketKey}
      cancelAddBucketKey={cancelAddBucketKey}
      keyConfirmAction={keyConfirmAction}
      sesIdentities={sesIdentities}
      selectedSesIndex={selectedSesIndex}
      showAddSesIdentity={showAddSesIdentity}
      setShowAddSesIdentity={setShowAddSesIdentity}
      sesIdentityInput={sesIdentityInput}
      setSesIdentityInput={setSesIdentityInput}
      addSesIdentity={addSesIdentity}
      showSesDkimModal={showSesDkimModal}
      setShowSesDkimModal={setShowSesDkimModal}
      publishSesDkim={publishSesDkim}
      publishSesMx={publishSesMx}
      selectedSesIdentity={selectedSesIdentity}
      sesSenderKeys={sesSenderKeys}
      selectedSesKeyIndex={selectedSesKeyIndex}
      showAddSesKey={showAddSesKey}
      sesKeyUserName={sesKeyUserName}
      setSesKeyUserName={setSesKeyUserName}
      submitAddSesKey={submitAddSesKey}
      cancelAddSesKey={cancelAddSesKey}
      sesKeyConfirmAction={sesKeyConfirmAction}
      createdSesKeyResult={createdSesKeyResult}
      dismissCreatedSesKeyResult={() => setCreatedSesKeyResult(null)}
      openSmtpTesterWithCred={(cred) => openSmtpTester(cred)}
      showSmtpTestForm={showSmtpTestForm}
      smtpTestFormData={smtpTestFormData}
      setSmtpTestFormData={setSmtpTestFormData}
      submitSmtpTest={submitSmtpTest}
      cancelSmtpTest={cancelSmtpTest}
      sesRuleSets={sesRuleSets}
      selectedSesRuleSet={selectedSesRuleSet}
      sesReceiptRules={sesReceiptRules}
      selectedReceivingIndex={selectedReceivingIndex}
      showReceivingRuleForm={showReceivingRuleForm}
      receivingRuleFormMode={receivingRuleFormMode}
      receivingRuleFormData={receivingRuleFormData}
      setReceivingRuleFormData={setReceivingRuleFormData}
      submitReceivingRule={submitReceivingRule}
      cancelReceivingRule={cancelReceivingRule}
      showCreateRuleSetForm={showCreateRuleSetForm}
      newRuleSetName={newRuleSetName}
      setNewRuleSetName={setNewRuleSetName}
      submitCreateRuleSet={submitCreateRuleSet}
      cancelCreateRuleSet={cancelCreateRuleSet}
      ec2Instances={ec2Instances}
      elasticIps={elasticIps}
      selectedEc2Index={selectedEc2Index}
      showEc2DetailsModal={showEc2DetailsModal}
      setShowEc2DetailsModal={setShowEc2DetailsModal}
      showAllocateEipModal={showAllocateEipModal}
      setShowAllocateEipModal={setShowAllocateEipModal}
      newEipName={newEipName}
      setNewEipName={setNewEipName}
      submitAllocateEip={submitAllocateEip}
      showAssociateEipModal={showAssociateEipModal}
      setShowAssociateEipModal={setShowAssociateEipModal}
      associateInstanceIdx={associateInstanceIdx}
      setAssociateInstanceIdx={setAssociateInstanceIdx}
      submitAssociateEip={submitAssociateEip}
      showPtrEipModal={showPtrEipModal}
      setShowPtrEipModal={setShowPtrEipModal}
      eipPtrInput={eipPtrInput}
      setEipPtrInput={setEipPtrInput}
      submitEditEipPtr={submitEditEipPtr}
      ec2ConfirmAction={ec2ConfirmAction}
      iotOverview={iotOverview}
      selectedIotChannelIndex={selectedIotChannelIndex}
      showAddIotChannel={showAddIotChannel}
      iotChannelInput={iotChannelInput}
      setIotChannelInput={setIotChannelInput}
      submitAddIotChannel={submitAddIotChannel}
      cancelAddIotChannel={() => {
        setShowAddIotChannel(false);
        setError(null);
      }}
      iotConfirmAction={iotConfirmAction}
      selectedIotChannel={selectedIotChannel}
      iotDeviceKeys={iotDeviceKeys}
      selectedIotKeyIndex={selectedIotKeyIndex}
      showAddIotKey={showAddIotKey}
      iotKeyUserName={iotKeyUserName}
      setIotKeyUserName={setIotKeyUserName}
      submitAddIotKey={submitAddIotKey}
      cancelAddIotKey={() => {
        setShowAddIotKey(false);
        setError(null);
      }}
      iotKeyConfirmAction={iotKeyConfirmAction}
      createdIotKeyResult={createdIotKeyResult}
      dismissCreatedIotKeyResult={() => setCreatedIotKeyResult(null)}
      sendLiveTestWebhook={sendLiveTestWebhook}
      costTab={costTab}
      costPeriod={costPeriod}
      costGroupBy={costGroupBy}
      costOverview={costOverview}
      invoicesOverview={invoicesOverview}
      costWarning={costWarning}
      invoicesWarning={invoicesWarning}
      selectedCostIndex={selectedCostIndex}
      costServiceDetail={costServiceDetail}
      closeCostServiceDetail={() => setCostServiceDetail(null)}
      showInvoiceDownloadForm={showInvoiceDownloadForm}
      invoiceDownloadTarget={invoiceDownloadTarget}
      invoiceDownloadPath={invoiceDownloadPath}
      setInvoiceDownloadPath={setInvoiceDownloadPath}
      submitInvoiceDownload={submitInvoiceDownload}
      cancelInvoiceDownload={() => {
        setShowInvoiceDownloadForm(false);
        setInvoiceDownloadTarget(null);
      }}
      domainTab={domainTab}
      domainQuery={domainQuery}
      setDomainQuery={setDomainQuery}
      onlyAvailableDomains={onlyAvailableDomains}
      domainCheckResult={domainCheckResult}
      tldPrices={tldPrices}
      ownedDomainsOverview={ownedDomainsOverview}
      selectedDomainIndex={selectedDomainIndex}
      showDomainSearchForm={showDomainSearchForm}
      submitDomainSearch={submitDomainSearch}
      cancelDomainSearch={() => setShowDomainSearchForm(false)}
      buyDomainTarget={buyDomainTarget}
      buyDomainFormData={buyDomainFormData}
      setBuyDomainFormData={setBuyDomainFormData}
      prefillBuyContact={prefillBuyContact}
      submitBuyDomain={submitBuyDomain}
      cancelBuyDomain={() => setBuyDomainTarget(null)}
      notificationsOverview={notificationsOverview}
      notificationsFilter={notificationsFilter}
      selectedNotificationIndex={selectedNotificationIndex}
      notificationDetail={notificationDetail}
      closeNotificationDetail={() => setNotificationDetail(null)}
    />
  );
};

render(<CLI />);
