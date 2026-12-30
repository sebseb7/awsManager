import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Database,
  Edit2,
  FolderOpen,
  Lock,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  AwsProfile,
  S3Bucket,
  SesIdentity,
  SesReceiptRule,
  SesReceiptRuleSetDetail,
  SesReceiptRuleSetSummary,
} from '../types';

interface Props {
  account: AwsProfile;
  identities: SesIdentity[];
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

interface RuleFormState {
  mode: 'create' | 'edit';
  name: string;
  enabled: boolean;
  tlsPolicy: 'Optional' | 'Require';
  scanEnabled: boolean;
  recipients: string[];
  recipientDraft: string;
  bucketName: string;
  useCustomBucket: boolean;
  objectKeyPrefix: string;
  encryptMessage: boolean;
  kmsKeyArn: string;
  iamRoleArn: string;
  topicArn: string;
  ensureBucketPolicy: boolean;
  forwardEnabled: boolean;
  forwardTo: string[];
  forwardToDraft: string;
  forwardFrom: string;
  forwardSubjectPrefix: string;
  forwardDeleteFromS3: boolean;
  otherActionTypes: string[];
}

const makeEmptyRuleForm = (defaultBucket: string, defaultForwardFrom: string): RuleFormState => ({
  mode: 'create',
  name: '',
  enabled: true,
  tlsPolicy: 'Optional',
  scanEnabled: true,
  recipients: [],
  recipientDraft: '',
  bucketName: defaultBucket,
  useCustomBucket: !defaultBucket,
  objectKeyPrefix: '',
  encryptMessage: false,
  kmsKeyArn: '',
  iamRoleArn: '',
  topicArn: '',
  ensureBucketPolicy: true,
  forwardEnabled: false,
  forwardTo: [],
  forwardToDraft: '',
  forwardFrom: defaultForwardFrom,
  forwardSubjectPrefix: '',
  forwardDeleteFromS3: true,
  otherActionTypes: [],
});

export const SesReceivingView: React.FC<Props> = ({
  account,
  identities,
  onError,
  onSuccess,
}) => {
  const [ruleSets, setRuleSets] = useState<SesReceiptRuleSetSummary[]>([]);
  const [selectedSetName, setSelectedSetName] = useState<string>('');
  const [ruleSetDetail, setRuleSetDetail] = useState<SesReceiptRuleSetDetail | null>(null);
  const [buckets, setBuckets] = useState<S3Bucket[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');

  const [showCreateSetModal, setShowCreateSetModal] = useState(false);
  const [newSetName, setNewSetName] = useState('');
  const [newSetActive, setNewSetActive] = useState(true);
  const [deleteSetTarget, setDeleteSetTarget] = useState<SesReceiptRuleSetSummary | null>(null);

  const [ruleForm, setRuleForm] = useState<RuleFormState | null>(null);
  const [deleteRuleTarget, setDeleteRuleTarget] = useState<SesReceiptRule | null>(null);
  const [applyingBucketPolicy, setApplyingBucketPolicy] = useState(false);

  const verifiedDomains = identities
    .filter((i) => i.identityType === 'DOMAIN')
    .map((i) => i.identityName);

  const verifiedSenderSuggestions = Array.from(
    new Set([
      ...identities
        .filter((i) => i.identityType === 'EMAIL_ADDRESS' && i.verificationStatus === 'SUCCESS')
        .map((i) => i.identityName),
      ...identities
        .filter((i) => i.identityType === 'DOMAIN' && i.verificationStatus === 'SUCCESS')
        .map((i) => `forward@${i.identityName}`),
      ...verifiedDomains.map((dom) => `forward@${dom}`),
    ])
  ).slice(0, 6);

  const defaultForwardFrom = verifiedSenderSuggestions[0] || '';

  const loadRuleSetDetail = async (setName: string) => {
    if (!setName) {
      setRuleSetDetail(null);
      return;
    }
    const detail = await api.describeSesReceiptRuleSet(account.profile, setName);
    setRuleSetDetail(detail);
  };

  const loadAll = async (preferredSetName?: string) => {
    setLoading(true);
    try {
      const [sets, bucketList] = await Promise.all([
        api.listSesReceiptRuleSets(account.profile),
        api.listBuckets(account.profile).catch(() => [] as S3Bucket[]),
      ]);
      setRuleSets(sets);
      setBuckets(bucketList);

      const targetName =
        (preferredSetName && sets.some((s) => s.name === preferredSetName) && preferredSetName) ||
        (selectedSetName && sets.some((s) => s.name === selectedSetName) && selectedSetName) ||
        sets.find((s) => s.isActive)?.name ||
        sets[0]?.name ||
        '';

      setSelectedSetName(targetName);
      if (targetName) {
        const detail = await api.describeSesReceiptRuleSet(account.profile, targetName);
        setRuleSetDetail(detail);
      } else {
        setRuleSetDetail(null);
      }
    } catch (e) {
      onError(String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setSearch('');
    setRuleForm(null);
    setDeleteRuleTarget(null);
    setDeleteSetTarget(null);
    setSelectedSetName('');
    loadAll();
  }, [account.profile, account.region]);

  const handleSelectRuleSet = async (nextName: string) => {
    setSelectedSetName(nextName);
    setLoading(true);
    try {
      await loadRuleSetDetail(nextName);
    } catch (e) {
      onError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleCreateRuleSet = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const msg = await api.createSesReceiptRuleSet(account.profile, newSetName, newSetActive);
      const createdName = newSetName.trim();
      setShowCreateSetModal(false);
      setNewSetName('');
      onSuccess(msg);
      await loadAll(createdName);
    } catch (err) {
      onError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleActivateRuleSet = async (name: string) => {
    setLoading(true);
    try {
      const msg = await api.setActiveSesReceiptRuleSet(account.profile, name);
      onSuccess(msg);
      await loadAll(name);
    } catch (err) {
      onError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteRuleSet = async () => {
    if (!deleteSetTarget) return;
    setLoading(true);
    try {
      const msg = await api.deleteSesReceiptRuleSet(account.profile, deleteSetTarget.name);
      setDeleteSetTarget(null);
      onSuccess(msg);
      await loadAll();
    } catch (err) {
      onError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const openCreateRuleModal = () => {
    const defaultBucket = buckets[0]?.name || '';
    setRuleForm(makeEmptyRuleForm(defaultBucket, defaultForwardFrom));
  };

  const openEditRuleModal = (rule: SesReceiptRule) => {
    const s3 = rule.s3Action;
    const fwd = rule.forwardAction;
    const bucketName = s3?.bucketName || buckets[0]?.name || '';
    const knownBucket = buckets.some((b) => b.name === bucketName);
    setRuleForm({
      mode: 'edit',
      name: rule.name,
      enabled: rule.enabled,
      tlsPolicy: rule.tlsPolicy === 'Require' ? 'Require' : 'Optional',
      scanEnabled: rule.scanEnabled,
      recipients: [...(rule.recipients || [])],
      recipientDraft: '',
      bucketName,
      useCustomBucket: Boolean(bucketName && !knownBucket),
      objectKeyPrefix: s3?.objectKeyPrefix || '',
      encryptMessage: Boolean(s3?.kmsKeyArn),
      kmsKeyArn: s3?.kmsKeyArn || '',
      iamRoleArn: s3?.iamRoleArn || '',
      topicArn: s3?.topicArn || '',
      ensureBucketPolicy: false,
      forwardEnabled: Boolean(fwd),
      forwardTo: [...(fwd?.forwardTo || [])],
      forwardToDraft: '',
      forwardFrom: fwd?.forwardFrom || defaultForwardFrom,
      forwardSubjectPrefix: fwd?.subjectPrefix || '',
      forwardDeleteFromS3: fwd ? Boolean(fwd.deleteAfterForward) : true,
      otherActionTypes: [...(rule.otherActionTypes || [])],
    });
  };

  const addRecipientToForm = (rawValue: string) => {
    if (!ruleForm) return;
    const parts = rawValue
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;

    const nextRecipients = [...ruleForm.recipients];
    for (const part of parts) {
      if (!nextRecipients.includes(part)) {
        nextRecipients.push(part);
      }
    }
    const nextName =
      ruleForm.mode === 'create' && !ruleForm.name.trim() ? parts[0] : ruleForm.name;
    setRuleForm({
      ...ruleForm,
      name: nextName,
      recipients: nextRecipients,
      recipientDraft: '',
    });
  };

  const removeRecipientFromForm = (recipient: string) => {
    if (!ruleForm) return;
    setRuleForm({
      ...ruleForm,
      recipients: ruleForm.recipients.filter((r) => r !== recipient),
    });
  };

  const addForwardToForm = (rawValue: string) => {
    if (!ruleForm) return;
    const parts = rawValue
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;

    const nextTargets = [...ruleForm.forwardTo];
    for (const part of parts) {
      if (!nextTargets.some((existing) => existing.toLowerCase() === part.toLowerCase())) {
        nextTargets.push(part);
      }
    }
    setRuleForm({
      ...ruleForm,
      forwardTo: nextTargets,
      forwardToDraft: '',
    });
  };

  const removeForwardFromForm = (email: string) => {
    if (!ruleForm) return;
    setRuleForm({
      ...ruleForm,
      forwardTo: ruleForm.forwardTo.filter((r) => r !== email),
    });
  };

  const handleApplyBucketPolicy = async () => {
    if (!ruleForm || !ruleForm.bucketName.trim()) {
      onError('Select or enter an S3 bucket name first.');
      return;
    }
    setApplyingBucketPolicy(true);
    try {
      const msg = await api.ensureSesS3BucketPolicy(account.profile, ruleForm.bucketName.trim());
      onSuccess(msg);
      const refreshedBuckets = await api.listBuckets(account.profile).catch(() => buckets);
      setBuckets(refreshedBuckets);
    } catch (err) {
      onError(String(err));
    } finally {
      setApplyingBucketPolicy(false);
    }
  };

  const handleSubmitRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleForm || !selectedSetName) return;

    const pendingRecipients = ruleForm.recipientDraft.trim()
      ? [
          ...ruleForm.recipients,
          ...ruleForm.recipientDraft
            .split(',')
            .map((s) => s.trim())
            .filter((s) => s && !ruleForm.recipients.includes(s)),
        ]
      : ruleForm.recipients;

    const pendingForwardTo = ruleForm.forwardToDraft.trim()
      ? [
          ...ruleForm.forwardTo,
          ...ruleForm.forwardToDraft
            .split(',')
            .map((s) => s.trim())
            .filter(
              (s) =>
                s && !ruleForm.forwardTo.some((existing) => existing.toLowerCase() === s.toLowerCase())
            ),
        ]
      : ruleForm.forwardTo;

    setLoading(true);
    try {
      const payload = {
        name: ruleForm.name.trim(),
        enabled: ruleForm.enabled,
        tlsPolicy: ruleForm.tlsPolicy,
        scanEnabled: ruleForm.scanEnabled,
        recipients: pendingRecipients,
        bucketName: ruleForm.bucketName.trim(),
        objectKeyPrefix: ruleForm.objectKeyPrefix.trim() || undefined,
        encryptMessage: ruleForm.encryptMessage,
        kmsKeyArn: ruleForm.kmsKeyArn.trim() || undefined,
        iamRoleArn: ruleForm.iamRoleArn.trim() || undefined,
        topicArn: ruleForm.topicArn.trim() || undefined,
        ensureBucketPolicy: ruleForm.ensureBucketPolicy,
        forwardEnabled: ruleForm.forwardEnabled,
        forwardTo: ruleForm.forwardEnabled ? pendingForwardTo : undefined,
        forwardFrom: ruleForm.forwardEnabled ? ruleForm.forwardFrom.trim() || undefined : undefined,
        forwardSubjectPrefix: ruleForm.forwardEnabled
          ? ruleForm.forwardSubjectPrefix.trim() || undefined
          : undefined,
        forwardDeleteFromS3: ruleForm.forwardEnabled ? ruleForm.forwardDeleteFromS3 : undefined,
      };
      const msg =
        ruleForm.mode === 'edit'
          ? await api.updateSesReceiptRule(account.profile, selectedSetName, payload)
          : await api.createSesReceiptRule(account.profile, selectedSetName, payload);
      setRuleForm(null);
      onSuccess(msg);
      await loadAll(selectedSetName);
    } catch (err) {
      onError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleToggleRule = async (rule: SesReceiptRule) => {
    if (!selectedSetName) return;
    setLoading(true);
    try {
      const msg = await api.toggleSesReceiptRule(
        account.profile,
        selectedSetName,
        rule.name,
        !rule.enabled
      );
      onSuccess(msg);
      await loadRuleSetDetail(selectedSetName);
    } catch (err) {
      onError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleMoveRule = async (ruleName: string, direction: -1 | 1) => {
    if (!ruleSetDetail || !selectedSetName) return;
    const names = ruleSetDetail.rules.map((r) => r.name);
    const idx = names.indexOf(ruleName);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= names.length) return;

    const reordered = [...names];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(targetIdx, 0, moved);

    setLoading(true);
    try {
      const msg = await api.reorderSesReceiptRuleSet(account.profile, selectedSetName, reordered);
      onSuccess(msg);
      await loadRuleSetDetail(selectedSetName);
    } catch (err) {
      onError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteRule = async () => {
    if (!deleteRuleTarget || !selectedSetName) return;
    setLoading(true);
    try {
      const msg = await api.deleteSesReceiptRule(
        account.profile,
        selectedSetName,
        deleteRuleTarget.name
      );
      setDeleteRuleTarget(null);
      onSuccess(msg);
      await loadRuleSetDetail(selectedSetName);
    } catch (err) {
      onError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleUpgradeForwarderRuntime = async (functionName: string) => {
    setLoading(true);
    try {
      const msg = await api.upgradeSesForwarderRuntime(account.profile, functionName);
      onSuccess(msg);
      if (selectedSetName) {
        await loadRuleSetDetail(selectedSetName);
      }
    } catch (err) {
      onError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleUpgradeAllForwarders = async () => {
    const outdated = allRules
      .map((r) => r.forwardAction)
      .filter((f): f is NonNullable<typeof f> => Boolean(f && f.runtimeOutdated));
    if (outdated.length === 0) return;
    setLoading(true);
    try {
      for (const fwd of outdated) {
        await api.upgradeSesForwarderRuntime(account.profile, fwd.functionName);
      }
      onSuccess(
        `Upgraded ${outdated.length} SES forwarder Lambda${outdated.length === 1 ? '' : 's'} to nodejs26.x.`
      );
      if (selectedSetName) {
        await loadRuleSetDetail(selectedSetName);
      }
    } catch (err) {
      onError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const selectedSetSummary = ruleSets.find((s) => s.name === selectedSetName) || null;
  const allRules = ruleSetDetail?.rules || [];
  const outdatedForwarders = allRules.filter((r) => Boolean(r.forwardAction?.runtimeOutdated));
  const enabledCount = allRules.filter((r) => r.enabled).length;
  const disabledCount = allRules.length - enabledCount;
  const query = search.trim().toLowerCase();
  const filteredRules = allRules.filter((rule) => {
    if (!query) return true;
    return (
      rule.name.toLowerCase().includes(query) ||
      rule.recipients.some((r) => r.toLowerCase().includes(query)) ||
      (rule.s3Action?.bucketName || '').toLowerCase().includes(query) ||
      (rule.s3Action?.objectKeyPrefix || '').toLowerCase().includes(query) ||
      (rule.forwardAction?.forwardTo || []).some((f) => f.toLowerCase().includes(query)) ||
      (rule.forwardAction?.forwardFrom || '').toLowerCase().includes(query)
    );
  });

  return (
    <div>
      <div className="toolbar">
        <div className="toolbar-group">
          <select
            aria-label="Receipt Rule Set"
            className="account-select"
            value={selectedSetName}
            disabled={loading || ruleSets.length === 0}
            onChange={(e) => handleSelectRuleSet(e.target.value)}
          >
            {ruleSets.length === 0 ? (
              <option value="">No rule sets found</option>
            ) : (
              ruleSets.map((set) => (
                <option key={set.name} value={set.name}>
                  {set.name} {set.isActive ? '(Active)' : ''}
                </option>
              ))
            )}
          </select>

          {selectedSetSummary && (
            <span className={`badge ${selectedSetSummary.isActive ? 'badge-green' : 'badge-type'}`}>
              {selectedSetSummary.isActive ? 'Active Rule Set' : 'Inactive'}
            </span>
          )}

          {selectedSetSummary && !selectedSetSummary.isActive && (
            <button
              className="btn btn-sm"
              onClick={() => handleActivateRuleSet(selectedSetSummary.name)}
              disabled={loading}
            >
              <Check size={13} /> Set Active
            </button>
          )}
        </div>

        <div className="toolbar-group">
          <button
            className="btn"
            onClick={() => {
              setNewSetName('');
              setNewSetActive(ruleSets.length === 0);
              setShowCreateSetModal(true);
            }}
            disabled={loading}
          >
            <Plus size={14} /> New Rule Set
          </button>
          {selectedSetSummary && (
            <button
              className="btn btn-danger"
              title={
                selectedSetSummary.isActive
                  ? 'Active rule set cannot be deleted until another rule set is activated'
                  : `Delete rule set ${selectedSetSummary.name}`
              }
              disabled={loading || selectedSetSummary.isActive}
              onClick={() => setDeleteSetTarget(selectedSetSummary)}
            >
              <Trash2 size={14} /> Delete Set
            </button>
          )}
          <button className="btn" onClick={() => loadAll(selectedSetName)} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
          <button
            className="btn btn-primary"
            disabled={loading || !selectedSetName}
            onClick={openCreateRuleModal}
          >
            <Plus size={14} /> Add Rule
          </button>
        </div>
      </div>

      {ruleSets.length > 0 && (
        <div className="toolbar" style={{ marginBottom: 12 }}>
          <div className="toolbar-group">
            <input
              className="search-input"
              placeholder="Filter rules, recipients, S3 buckets, or forward targets..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="toolbar-group" style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
            <span>
              Enabled: <strong style={{ color: 'var(--green)' }}>{enabledCount}</strong>
            </span>
            <span>·</span>
            <span>
              Disabled: <strong style={{ color: 'var(--text)' }}>{disabledCount}</strong>
            </span>
            <span>·</span>
            <span>
              Total: <strong style={{ color: 'var(--text)' }}>{allRules.length}</strong>
            </span>
          </div>
        </div>
      )}

      {outdatedForwarders.length > 0 && (
        <div className="banner banner-warning ses-action-banner">
          <div className="ses-action-banner-body">
            <div className="ses-action-banner-title">
              <AlertTriangle size={15} />
              Outdated Lambda Forwarder Runtime ({outdatedForwarders.length})
            </div>
            <div className="ses-action-banner-desc">
              {outdatedForwarders.length} SES forwarding Lambda
              {outdatedForwarders.length === 1 ? ' uses' : 's use'} an older Node.js runtime (
              <code className="mono">
                {Array.from(
                  new Set(
                    outdatedForwarders
                      .map((r) => r.forwardAction?.runtime)
                      .filter(Boolean)
                  )
                ).join(', ')}
              </code>
              ). Upgrade to <code className="mono">nodejs26.x</code> (AWS support through Apr 2029).
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={loading}
            onClick={handleUpgradeAllForwarders}
          >
            {outdatedForwarders.length > 1
              ? `Upgrade All (${outdatedForwarders.length}) to nodejs26.x`
              : 'Upgrade to nodejs26.x'}
          </button>
        </div>
      )}

      <div className="card">
        {loading && ruleSets.length === 0 ? (
          <div className="empty-state">Loading SES receipt rule sets...</div>
        ) : ruleSets.length === 0 ? (
          <div className="empty-state">
            <h3>No SES receipt rule sets found</h3>
            <p style={{ marginBottom: 14 }}>
              Create a receipt rule set in {account.region || 'us-east-1'} to route incoming
              domain emails to an Amazon S3 bucket.
            </p>
            <button
              className="btn btn-primary"
              onClick={() => {
                setNewSetName('');
                setNewSetActive(true);
                setShowCreateSetModal(true);
              }}
            >
              <Plus size={14} /> Create Rule Set
            </button>
          </div>
        ) : filteredRules.length === 0 ? (
          <div className="empty-state">
            <h3>No receipt rules found</h3>
            <p>
              {allRules.length === 0
                ? `Add an S3 delivery rule to "${selectedSetName}" to store incoming email.`
                : 'No receipt rules match the current filter.'}
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="ses-table">
              <thead>
                <tr>
                  <th style={{ width: 82 }}>#</th>
                  <th>Rule Name</th>
                  <th>Status</th>
                  <th>Recipient Conditions</th>
                  <th>S3 Delivery &amp; Forwarding</th>
                  <th>Security</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredRules.map((rule) => {
                  const fullIdx = allRules.findIndex((r) => r.name === rule.name);
                  const s3 = rule.s3Action;
                  return (
                    <tr key={rule.name}>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          <span className="mono" style={{ minWidth: 18, color: 'var(--text-muted)' }}>
                            {fullIdx + 1}
                          </span>
                          <button
                            type="button"
                            className="btn btn-sm"
                            title="Move rule up"
                            disabled={loading || Boolean(query) || fullIdx <= 0}
                            onClick={() => handleMoveRule(rule.name, -1)}
                          >
                            <ArrowUp size={11} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            title="Move rule down"
                            disabled={
                              loading || Boolean(query) || fullIdx < 0 || fullIdx >= allRules.length - 1
                            }
                            onClick={() => handleMoveRule(rule.name, 1)}
                          >
                            <ArrowDown size={11} />
                          </button>
                        </div>
                      </td>
                      <td style={{ fontWeight: 600 }}>
                        <span className="mono">{rule.name}</span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className={`badge ${rule.enabled ? 'badge-green' : 'badge-type'}`}
                          style={{ border: 'none', cursor: 'pointer' }}
                          title={rule.enabled ? 'Click to disable rule' : 'Click to enable rule'}
                          disabled={loading}
                          onClick={() => handleToggleRule(rule)}
                        >
                          {rule.enabled ? 'Enabled' : 'Disabled'}
                        </button>
                      </td>
                      <td>
                        {rule.recipients.length === 0 ? (
                          <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                            All verified domains
                          </span>
                        ) : (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                            {rule.recipients.map((rec) => (
                              <span key={rec} className="badge badge-blue mono">
                                {rec}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td>
                        {s3 || rule.forwardAction ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            {s3 && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <Database size={13} color="var(--accent)" />
                                <span className="mono" style={{ fontWeight: 600 }}>
                                  {s3.bucketName}
                                </span>
                                {s3.objectKeyPrefix && (
                                  <span
                                    className="badge mono"
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
                                  >
                                    <FolderOpen size={11} /> {s3.objectKeyPrefix}
                                  </span>
                                )}
                                {s3.kmsKeyArn && (
                                  <span
                                    className="badge badge-green"
                                    title={`KMS Encrypted: ${s3.kmsKeyArn}`}
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
                                  >
                                    <Lock size={10} /> KMS
                                  </span>
                                )}
                                {s3.iamRoleArn && (
                                  <span className="badge badge-blue" title={s3.iamRoleArn}>
                                    IAM Role
                                  </span>
                                )}
                                {s3.topicArn && (
                                  <span className="badge badge-type" title={s3.topicArn}>
                                    SNS
                                  </span>
                                )}
                              </div>
                            )}
                            {rule.forwardAction && (
                              <div
                                style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}
                                title={`Lambda: ${rule.forwardAction.functionName}${rule.forwardAction.forwardFrom ? ` · From: ${rule.forwardAction.forwardFrom}` : ''}`}
                              >
                                <span
                                  className="badge badge-green"
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                                >
                                  <Send size={10} /> Forward
                                </span>
                                {rule.forwardAction.forwardTo.length > 0 ? (
                                  rule.forwardAction.forwardTo.map((dest) => (
                                    <span key={dest} className="badge badge-blue mono">
                                      {dest}
                                    </span>
                                  ))
                                ) : (
                                  <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                                    {rule.forwardAction.functionName}
                                  </span>
                                )}
                                {rule.forwardAction.subjectPrefix && (
                                  <span className="badge mono" style={{ fontSize: 11 }}>
                                    {rule.forwardAction.subjectPrefix}
                                  </span>
                                )}
                                {rule.forwardAction.deleteAfterForward && (
                                  <span
                                    className="badge badge-type"
                                    style={{ fontSize: 11 }}
                                    title="Raw email is deleted from S3 immediately after forwarding succeeds"
                                  >
                                    Auto-delete S3
                                  </span>
                                )}
                                {rule.forwardAction.runtime &&
                                  (rule.forwardAction.runtimeOutdated ? (
                                    <button
                                      type="button"
                                      className="btn btn-sm"
                                      style={{
                                        borderColor: 'rgba(245, 158, 11, 0.45)',
                                        color: 'var(--accent)',
                                        fontSize: 11,
                                      }}
                                      disabled={loading}
                                      title={`Upgrade ${rule.forwardAction.functionName} from ${rule.forwardAction.runtime} to nodejs26.x`}
                                      onClick={() =>
                                        handleUpgradeForwarderRuntime(
                                          rule.forwardAction!.functionName
                                        )
                                      }
                                    >
                                      {rule.forwardAction.runtime} → nodejs26.x
                                    </button>
                                  ) : (
                                    <span
                                      className="badge mono"
                                      style={{ fontSize: 10.5, color: 'var(--text-muted)' }}
                                    >
                                      {rule.forwardAction.runtime}
                                    </span>
                                  ))}
                              </div>
                            )}
                            {rule.otherActionTypes.length > 0 && (
                              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                                + {rule.otherActionTypes.join(', ')}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                            {rule.otherActionTypes.length > 0 ? (
                              rule.otherActionTypes.map((act) => (
                                <span key={act} className="badge">
                                  {act}
                                </span>
                              ))
                            ) : (
                              <span style={{ color: 'var(--text-muted)' }}>No actions</span>
                            )}
                          </div>
                        )}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          <span
                            className={`badge ${
                              rule.tlsPolicy === 'Require' ? 'badge-blue' : 'badge-type'
                            }`}
                          >
                            TLS: {rule.tlsPolicy}
                          </span>
                          <span
                            className={`badge ${rule.scanEnabled ? 'badge-green' : ''}`}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
                          >
                            <ShieldCheck size={11} />
                            {rule.scanEnabled ? 'Scan On' : 'Scan Off'}
                          </span>
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
                          <button
                            className="btn btn-sm"
                            onClick={() => openEditRuleModal(rule)}
                            disabled={loading}
                          >
                            <Edit2 size={12} /> Edit
                          </button>
                          <button
                            className="btn btn-danger btn-sm"
                            title="Delete Receipt Rule"
                            onClick={() => setDeleteRuleTarget(rule)}
                            disabled={loading}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showCreateSetModal && (
        <div className="modal-backdrop">
          <form className="modal" onSubmit={handleCreateRuleSet}>
            <div className="modal-header">
              <h3>Create SES Receipt Rule Set</h3>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowCreateSetModal(false)}
              >
                <X size={14} />
              </button>
            </div>
            <div className="modal-body">
              <div className="field">
                <label>Rule Set Name</label>
                <input
                  placeholder="stdweed2b"
                  maxLength={64}
                  value={newSetName}
                  onChange={(e) => setNewSetName(e.target.value)}
                  required
                />
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  1–64 chars: letters, digits, hyphens (-), underscores (_), periods (.). Must start
                  and end with a letter or digit.
                </span>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={newSetActive}
                  onChange={(e) => setNewSetActive(e.target.checked)}
                />
                <span>Set as active receipt rule set in {account.region || 'us-east-1'}</span>
              </label>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn"
                onClick={() => setShowCreateSetModal(false)}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={loading}>
                Create Rule Set
              </button>
            </div>
          </form>
        </div>
      )}

      {ruleForm && (
        <div className="modal-backdrop">
          <form className="modal modal-xl" onSubmit={handleSubmitRule}>
            <div className="modal-header">
              <h3>
                {ruleForm.mode === 'edit'
                  ? `Edit Receipt Rule — ${ruleForm.name}`
                  : `Add Receipt Rule to "${selectedSetName}"`}
              </h3>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setRuleForm(null)}
              >
                <X size={14} />
              </button>
            </div>
            <div className="modal-body">
              <div className="keys-section" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <strong style={{ fontSize: 13 }}>1. Rule Settings</strong>
                <div className="field-row">
                  <div className="field">
                    <label>Rule Name</label>
                    <input
                      placeholder="amygdalaai.com"
                      maxLength={64}
                      value={ruleForm.name}
                      disabled={ruleForm.mode === 'edit'}
                      onChange={(e) => setRuleForm({ ...ruleForm, name: e.target.value })}
                      required
                    />
                  </div>
                  <div className="field">
                    <label>Transport Layer Security (TLS)</label>
                    <select
                      value={ruleForm.tlsPolicy}
                      onChange={(e) =>
                        setRuleForm({
                          ...ruleForm,
                          tlsPolicy: e.target.value === 'Require' ? 'Require' : 'Optional',
                        })
                      }
                    >
                      <option value="Optional">Optional</option>
                      <option value="Require">Required</option>
                    </select>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={ruleForm.enabled}
                      onChange={(e) => setRuleForm({ ...ruleForm, enabled: e.target.checked })}
                    />
                    <span>Enabled</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={ruleForm.scanEnabled}
                      onChange={(e) =>
                        setRuleForm({ ...ruleForm, scanEnabled: e.target.checked })
                      }
                    />
                    <span>Spam and virus scanning</span>
                  </label>
                </div>
              </div>

              <div className="keys-section" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <strong style={{ fontSize: 13 }}>2. Recipient Conditions (optional)</strong>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    style={{
                      flex: 1,
                      background: 'var(--bg-elevated)',
                      border: '1px solid var(--border)',
                      borderRadius: 'var(--radius)',
                      color: 'var(--text)',
                      padding: '7px 11px',
                      fontSize: 13,
                    }}
                    placeholder="amygdalaai.com or user@amygdalaai.com"
                    value={ruleForm.recipientDraft}
                    onChange={(e) => setRuleForm({ ...ruleForm, recipientDraft: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addRecipientToForm(ruleForm.recipientDraft);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn"
                    onClick={() => addRecipientToForm(ruleForm.recipientDraft)}
                  >
                    <Plus size={13} /> Add
                  </button>
                </div>
                {ruleForm.recipients.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {ruleForm.recipients.map((rec) => (
                      <span
                        key={rec}
                        className="badge badge-blue mono"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                      >
                        {rec}
                        <button
                          type="button"
                          aria-label={`Remove ${rec}`}
                          onClick={() => removeRecipientFromForm(rec)}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            color: 'inherit',
                            cursor: 'pointer',
                            display: 'inline-flex',
                          }}
                        >
                          <X size={11} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                {verifiedDomains.length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      Verified SES domains:
                    </span>
                    {verifiedDomains.map((dom) => (
                      <button
                        key={dom}
                        type="button"
                        className="btn btn-sm mono"
                        onClick={() => addRecipientToForm(dom)}
                      >
                        + {dom}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="keys-section" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 13 }}>3. Deliver to Amazon S3 Bucket (S3Action)</strong>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={applyingBucketPolicy || !ruleForm.bucketName.trim()}
                    onClick={handleApplyBucketPolicy}
                  >
                    <ShieldCheck size={12} />{' '}
                    {applyingBucketPolicy
                      ? 'Creating / Applying...'
                      : buckets.some((b) => b.name === ruleForm.bucketName.trim())
                        ? 'Apply SES Bucket Policy'
                        : 'Create Bucket & Apply Policy'}
                  </button>
                </div>
                <div className="field-row">
                  <div className="field">
                    <label>S3 Bucket</label>
                    {buckets.length > 0 && !ruleForm.useCustomBucket ? (
                      <select
                        aria-label="S3 Bucket"
                        value={ruleForm.bucketName}
                        onChange={(e) => {
                          if (e.target.value === '__custom__') {
                            setRuleForm({
                              ...ruleForm,
                              useCustomBucket: true,
                              bucketName: '',
                              ensureBucketPolicy: true,
                            });
                          } else {
                            setRuleForm({ ...ruleForm, bucketName: e.target.value });
                          }
                        }}
                        required
                      >
                        {buckets.map((b) => (
                          <option key={b.name} value={b.name}>
                            {b.name}
                          </option>
                        ))}
                        <option value="__custom__">+ Create / enter new bucket name...</option>
                      </select>
                    ) : (
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input
                          style={{ flex: 1 }}
                          placeholder="my-domain-ses-inbound-tmp"
                          value={ruleForm.bucketName}
                          onChange={(e) =>
                            setRuleForm({
                              ...ruleForm,
                              bucketName: e.target.value,
                              ensureBucketPolicy:
                                ruleForm.ensureBucketPolicy ||
                                !buckets.some((b) => b.name === e.target.value.trim()),
                            })
                          }
                          required
                        />
                        <button
                          type="button"
                          className="btn btn-sm"
                          title="Generate a globally unique S3 bucket name"
                          onClick={() => {
                            const suffix = Math.random().toString(36).slice(2, 8);
                            const reg = (account.region || 'us-east-1').toLowerCase();
                            setRuleForm({
                              ...ruleForm,
                              bucketName: `ses-inbound-${reg}-${suffix}`,
                              ensureBucketPolicy: true,
                            });
                          }}
                        >
                          Unique Name
                        </button>
                        {buckets.length > 0 && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() =>
                              setRuleForm({
                                ...ruleForm,
                                useCustomBucket: false,
                                bucketName: buckets[0]?.name || '',
                              })
                            }
                          >
                            List
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="field">
                    <label>Object Key Prefix (optional)</label>
                    <input
                      placeholder="amygdalaai.com/"
                      value={ruleForm.objectKeyPrefix}
                      onChange={(e) =>
                        setRuleForm({ ...ruleForm, objectKeyPrefix: e.target.value })
                      }
                    />
                  </div>
                </div>

                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={ruleForm.ensureBucketPolicy}
                    onChange={(e) =>
                      setRuleForm({ ...ruleForm, ensureBucketPolicy: e.target.checked })
                    }
                  />
                  <span>
                    Create S3 bucket in <code className="mono">{account.region || 'us-east-1'}</code> if
                    missing &amp; ensure policy allows Amazon SES writes (<code className="mono">AllowSESPuts</code>)
                  </span>
                </label>

                <div className="field-row">
                  <div className="field">
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <input
                        type="checkbox"
                        checked={ruleForm.encryptMessage}
                        onChange={(e) =>
                          setRuleForm({ ...ruleForm, encryptMessage: e.target.checked })
                        }
                      />
                      <span>Message Encryption (KMS)</span>
                    </label>
                    <input
                      placeholder="Leave blank for default aws/ses KMS key"
                      value={ruleForm.kmsKeyArn}
                      disabled={!ruleForm.encryptMessage}
                      onChange={(e) => setRuleForm({ ...ruleForm, kmsKeyArn: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>IAM Role ARN (optional)</label>
                    <input
                      placeholder="arn:aws:iam::123456789012:role/ses-s3-role"
                      value={ruleForm.iamRoleArn}
                      onChange={(e) => setRuleForm({ ...ruleForm, iamRoleArn: e.target.value })}
                    />
                  </div>
                </div>

                <div className="field">
                  <label>SNS Topic ARN (optional)</label>
                  <input
                    placeholder="arn:aws:sns:eu-central-1:123456789012:ses-inbound"
                    value={ruleForm.topicArn}
                    onChange={(e) => setRuleForm({ ...ruleForm, topicArn: e.target.value })}
                  />
                </div>

                {ruleForm.mode === 'edit' && ruleForm.otherActionTypes.length > 0 && (
                  <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    Note: Existing other actions ({ruleForm.otherActionTypes.join(', ')}) on this
                    rule will be preserved.
                  </p>
                )}
              </div>

              <div className="keys-section" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 13 }}>
                    4. External Email Forwarding (Auto-Managed AWS Lambda)
                  </strong>
                  <span className="badge badge-type">Optional</span>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={ruleForm.forwardEnabled}
                    onChange={(e) =>
                      setRuleForm({ ...ruleForm, forwardEnabled: e.target.checked })
                    }
                  />
                  <span>
                    Forward received emails to external email address(es) outside AWS
                  </span>
                </label>

                {ruleForm.forwardEnabled && (
                  <>
                    <div className="field">
                      <label>Forward Destination Email(s)</label>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <input
                          style={{ flex: 1 }}
                          placeholder="you@gmail.com, team@outlook.com"
                          value={ruleForm.forwardToDraft}
                          onChange={(e) =>
                            setRuleForm({ ...ruleForm, forwardToDraft: e.target.value })
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              addForwardToForm(ruleForm.forwardToDraft);
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="btn"
                          onClick={() => addForwardToForm(ruleForm.forwardToDraft)}
                        >
                          <Plus size={13} /> Add Target
                        </button>
                      </div>
                      {ruleForm.forwardTo.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                          {ruleForm.forwardTo.map((dest) => (
                            <span
                              key={dest}
                              className="badge badge-green mono"
                              style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                            >
                              {dest}
                              <button
                                type="button"
                                aria-label={`Remove forward target ${dest}`}
                                onClick={() => removeForwardFromForm(dest)}
                                style={{
                                  background: 'transparent',
                                  border: 'none',
                                  color: 'inherit',
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                }}
                              >
                                <X size={11} />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="field-row">
                      <div className="field">
                        <label>Verified SES From Address</label>
                        <input
                          placeholder="forward@example.com"
                          value={ruleForm.forwardFrom}
                          onChange={(e) =>
                            setRuleForm({ ...ruleForm, forwardFrom: e.target.value })
                          }
                          required={ruleForm.forwardEnabled}
                        />
                        {verifiedSenderSuggestions.length > 0 && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                            <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                              Quick fill:
                            </span>
                            {verifiedSenderSuggestions.map((addr) => (
                              <button
                                key={addr}
                                type="button"
                                className="btn btn-sm mono"
                                onClick={() => setRuleForm({ ...ruleForm, forwardFrom: addr })}
                              >
                                {addr}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="field">
                        <label>Subject Prefix (optional)</label>
                        <input
                          placeholder="[Fwd]"
                          maxLength={64}
                          value={ruleForm.forwardSubjectPrefix}
                          onChange={(e) =>
                            setRuleForm({ ...ruleForm, forwardSubjectPrefix: e.target.value })
                          }
                        />
                      </div>
                    </div>

                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={ruleForm.forwardDeleteFromS3}
                        onChange={(e) =>
                          setRuleForm({ ...ruleForm, forwardDeleteFromS3: e.target.checked })
                        }
                      />
                      <span>
                        Delete raw email from S3 immediately after forwarding succeeds (use S3 only as temporary buffer)
                      </span>
                    </label>

                    <p style={{ fontSize: 11.5, color: 'var(--text-muted)', margin: 0, lineHeight: 1.45 }}>
                      Auto-provisions an isolated Node.js 22 Lambda (<code className="mono">awsmanager-ses-fwd-*</code>)
                      and IAM role (<code className="mono">/ses-forwarder-roles/</code>) that reads the raw email from S3,
                      rewrites <code className="mono">From:</code> to your verified SES sender (preserving <code className="mono">Reply-To:</code> and attachments),
                      and relays via <code className="mono">ses:SendRawEmail</code>. External recipients require SES Production access
                      (or verified email identities while in Sandbox).
                    </p>
                  </>
                )}
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn" onClick={() => setRuleForm(null)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={loading}>
                {ruleForm.mode === 'edit' ? 'Save Changes' : 'Create Rule'}
              </button>
            </div>
          </form>
        </div>
      )}

      {deleteRuleTarget && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <h3>Delete Receipt Rule</h3>
            </div>
            <div className="modal-body">
              <p>
                Delete receipt rule <code className="mono">{deleteRuleTarget.name}</code> from rule
                set <code className="mono">{selectedSetName}</code>?
              </p>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setDeleteRuleTarget(null)}>
                Cancel
              </button>
              <button className="btn btn-danger" onClick={handleDeleteRule} disabled={loading}>
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteSetTarget && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <h3>Delete Receipt Rule Set</h3>
            </div>
            <div className="modal-body">
              <p>
                Delete inactive receipt rule set <code className="mono">{deleteSetTarget.name}</code>{' '}
                and all its rules?
              </p>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setDeleteSetTarget(null)}>
                Cancel
              </button>
              <button className="btn btn-danger" onClick={handleDeleteRuleSet} disabled={loading}>
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
