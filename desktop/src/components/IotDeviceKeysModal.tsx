import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { api, formatDate } from '../api';
import type {
  AwsProfile,
  CreatedIotDeviceKey,
  IotDeviceKeyUser,
  IotWebhookChannel,
  WebhookTestResult,
} from '../types';

interface Props {
  account: AwsProfile;
  channel: IotWebhookChannel;
  initialCreatedKey?: CreatedIotDeviceKey | null;
  initialTab?: 'keys' | 'tester';
  onClose: () => void;
  onChanged?: () => void;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

export const buildPos420IotQrJson = (cred: CreatedIotDeviceKey): string =>
  JSON.stringify({
    pos420settings: 1,
    sumupwebhook: cred.webhookUrl,
    sumupiotendpoint: cred.iotEndpoint,
    sumupiotregion: cred.region,
    sumupiottopic: cred.iotTopic,
    sumupiotclientprefix: cred.clientPrefix,
    sumupiotaccesskey: cred.accessKeyId,
    sumupiotsecretkey: cred.secretAccessKey,
  });

export const IotDeviceKeysModal: React.FC<Props> = ({
  account,
  channel,
  initialCreatedKey = null,
  initialTab = 'keys',
  onClose,
  onChanged,
  onError,
  onSuccess,
}) => {
  const [activeTab, setActiveTab] = useState<'keys' | 'tester'>(initialTab);
  const [users, setUsers] = useState<IotDeviceKeyUser[]>([]);
  const [loading, setLoading] = useState(false);

  const [showAddKey, setShowAddKey] = useState(false);
  const [customUserName, setCustomUserName] = useState('');

  const [confirmAction, setConfirmAction] = useState<{
    type: 'revoke' | 'recreate';
    user: IotDeviceKeyUser;
  } | null>(null);

  const [createdKeyModal, setCreatedKeyModal] = useState<{
    title: string;
    cred: CreatedIotDeviceKey;
  } | null>(
    initialCreatedKey
      ? {
          title: `POS WebSocket Key & QR Ready — ${channel.channelId}`,
          cred: initialCreatedKey,
        }
      : null
  );
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Live Webhook Push Tester state
  const [merchantCode, setMerchantCode] = useState(
    channel.channelId.replace(/[^a-z0-9]/gi, '').slice(0, 8).toUpperCase() || 'TESTSHOP'
  );
  const [clientTransactionId, setClientTransactionId] = useState(
    () => `test-tx-${Date.now()}`
  );
  const [testingPush, setTestingPush] = useState(false);
  const [testResult, setTestResult] = useState<WebhookTestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const qrPayloadJson = useMemo(
    () => (createdKeyModal ? buildPos420IotQrJson(createdKeyModal.cred) : ''),
    [createdKeyModal]
  );

  useEffect(() => {
    if (!qrPayloadJson) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(qrPayloadJson, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 250,
      color: { dark: '#000000', light: '#ffffff' },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [qrPayloadJson]);

  const loadKeys = async () => {
    setLoading(true);
    try {
      const list = await api.listIotDeviceKeys(account.profile, channel.channelId);
      setUsers(list);
    } catch (err) {
      onError(String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadKeys();
  }, [account.profile, channel.channelId]);

  const copyText = async (label: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedField(label);
    setTimeout(() => setCopiedField(null), 1600);
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const created = await api.createIotDeviceKey(
        account.profile,
        channel.channelId,
        customUserName
      );
      setCustomUserName('');
      setShowAddKey(false);
      onSuccess(
        `Created scoped POS WebSocket IAM key "${created.userName}" for channel "${channel.channelId}".`
      );
      setCreatedKeyModal({
        title: `POS WebSocket Key Created — ${channel.channelId}`,
        cred: created,
      });
      await loadKeys();
      onChanged?.();
    } catch (err) {
      onError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmAction = async () => {
    if (!confirmAction) return;
    const { type, user } = confirmAction;
    setLoading(true);
    try {
      if (type === 'revoke') {
        await api.revokeIotDeviceKey(account.profile, user.userName);
        onSuccess(`Revoked POS WebSocket IAM user "${user.userName}".`);
        setConfirmAction(null);
        await loadKeys();
        onChanged?.();
      } else {
        const recreated = await api.recreateIotDeviceKey(
          account.profile,
          channel.channelId,
          user.userName
        );
        onSuccess(`Recreated POS WebSocket key for "${user.userName}".`);
        setConfirmAction(null);
        setCreatedKeyModal({
          title: `POS WebSocket Key Recreated — ${user.userName}`,
          cred: recreated,
        });
        await loadKeys();
        onChanged?.();
      }
    } catch (err) {
      onError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleTestPush = async (e: React.FormEvent) => {
    e.preventDefault();
    setTestingPush(true);
    setTestResult(null);
    setTestError(null);
    try {
      const res = await api.sendTestIotWebhook({
        webhookUrl: channel.webhookUrl,
        merchantCode,
        clientTransactionId,
      });
      setTestResult(res);
      if (res.ok) {
        onSuccess(
          `Test webhook delivered (HTTP ${res.statusCode} in ${res.latencyMs} ms) -> ${channel.iotTopic}`
        );
      }
    } catch (err) {
      setTestError(String(err));
    } finally {
      setTestingPush(false);
    }
  };

  const renderKeyIds = (u: IotDeviceKeyUser) => {
    if (u.accessKeys.length === 0) {
      return <span style={{ color: 'var(--text-muted)' }}>No active keys</span>;
    }
    return u.accessKeys.map((k) => (
      <div key={k.accessKeyId} className="mono" style={{ fontSize: 12 }}>
        {k.accessKeyId}{' '}
        <span style={{ color: k.status === 'Active' ? 'var(--green)' : 'var(--text-muted)' }}>
          ({k.status})
        </span>
      </div>
    ));
  };

  return (
    <>
      <div className="modal-backdrop">
        <div className="modal modal-wide" style={{ maxWidth: 820 }}>
          <div className="modal-header">
            <h3>
              <KeyRound size={15} style={{ marginRight: 6, verticalAlign: 'middle' }} />
              Channel &ldquo;{channel.channelId}&rdquo; — POS WebSocket Keys &amp; Live Tester
            </h3>
            <button className="btn btn-sm" onClick={onClose}>
              <X size={14} />
            </button>
          </div>

          <div className="modal-body">
            <div className="tab-bar">
              <button
                type="button"
                className={`tab-btn ${activeTab === 'keys' ? 'active' : ''}`}
                onClick={() => setActiveTab('keys')}
              >
                POS WebSocket Keys ({users.length})
              </button>
              <button
                type="button"
                className={`tab-btn ${activeTab === 'tester' ? 'active' : ''}`}
                onClick={() => setActiveTab('tester')}
              >
                Live Webhook Push Tester
              </button>
            </div>

            {activeTab === 'keys' ? (
              <>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                    Scoped IAM users under <code className="mono">/iot-webhook-users/</code> (subscribe-only{' '}
                    <code className="mono">wss://:443</code> on{' '}
                    <code className="mono">{channel.iotTopic}</code>, client ID{' '}
                    <code className="mono">{channel.clientPrefix}-*</code>)
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={loadKeys}
                      disabled={loading}
                    >
                      <RefreshCw size={13} /> Refresh
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setShowAddKey((prev) => !prev)}
                      disabled={loading}
                    >
                      <Plus size={13} /> Add POS Key &amp; QR
                    </button>
                  </div>
                </div>

                {showAddKey && (
                  <form
                    onSubmit={handleCreateKey}
                    className="card"
                    style={{
                      padding: 14,
                      background: 'var(--bg-elevated)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                    }}
                  >
                    <div className="field">
                      <label>Custom IAM Username (optional)</label>
                      <input
                        className="mono"
                        placeholder={`iot-${channel.channelId}`}
                        value={customUserName}
                        onChange={(e) => setCustomUserName(e.target.value)}
                      />
                      <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        Leave blank to auto-name. Multiple tablets in the same shop can share one
                        key safely (each tablet appends its own unique device ID suffix).
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setShowAddKey(false)}
                      >
                        Cancel
                      </button>
                      <button type="submit" className="btn btn-primary btn-sm" disabled={loading}>
                        Create Key &amp; Show QR
                      </button>
                    </div>
                  </form>
                )}

                <div className="card" style={{ overflow: 'hidden' }}>
                  {users.length === 0 ? (
                    <div className="empty-state" style={{ padding: 28 }}>
                      <h4>No POS WebSocket Keys Yet</h4>
                      <p>
                        Create a scoped WebSocket IAM key to generate a single scannable{' '}
                        <code className="mono">pos420settings</code> QR code for Pos420 tablets.
                      </p>
                    </div>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>IAM User</th>
                            <th>Access Key ID</th>
                            <th>Created</th>
                            <th>Last Used</th>
                            <th style={{ textAlign: 'right' }}>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {users.map((u) => (
                            <tr key={u.userName}>
                              <td className="mono">{u.userName}</td>
                              <td>{renderKeyIds(u)}</td>
                              <td>{formatDate(u.createdAt)}</td>
                              <td>{u.lastUsedAt || 'Never'}</td>
                              <td>
                                <div
                                  style={{
                                    display: 'flex',
                                    gap: 6,
                                    justifyContent: 'flex-end',
                                    flexWrap: 'wrap',
                                  }}
                                >
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    title="Rotate access key and display new Pos420 QR code"
                                    onClick={() => setConfirmAction({ type: 'recreate', user: u })}
                                    disabled={loading}
                                  >
                                    <RotateCcw size={13} /> Rotate &amp; QR
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-danger btn-sm"
                                    title="Revoke and delete IAM user"
                                    onClick={() => setConfirmAction({ type: 'revoke', user: u })}
                                    disabled={loading}
                                  >
                                    <Trash2 size={13} /> Revoke
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <form onSubmit={handleTestPush} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="field">
                  <label>Target Capability Webhook URL (API Gateway v1)</label>
                  <input className="mono" value={channel.webhookUrl} readOnly />
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    Sends a live HTTPS POST validated by API Gateway&apos;s Draft-04 JSON Schema +
                    VTL sanitizer directly into MQTT topic{' '}
                    <code className="mono">{channel.iotTopic}</code> (QoS 1).
                  </span>
                </div>

                <div className="field-row">
                  <div className="field">
                    <label>Merchant Code</label>
                    <input
                      className="mono"
                      value={merchantCode}
                      onChange={(e) => setMerchantCode(e.target.value.toUpperCase())}
                      placeholder="MK10CL2A"
                      required
                    />
                  </div>
                  <div className="field">
                    <label>Client Transaction ID</label>
                    <input
                      className="mono"
                      value={clientTransactionId}
                      onChange={(e) => setClientTransactionId(e.target.value)}
                      placeholder="test-tx-..."
                      required
                    />
                  </div>
                </div>

                {testError && <div className="banner banner-error">{testError}</div>}

                {testResult && (
                  <div className={`banner ${testResult.ok ? 'banner-success' : 'banner-error'}`}>
                    <strong>
                      HTTP {testResult.statusCode} ({testResult.latencyMs} ms)
                    </strong>{' '}
                    — <code className="mono">solo.transaction.updated</code> for{' '}
                    <code className="mono">{testResult.clientTransactionId}</code>
                    {testResult.responseBody ? ` · ${testResult.responseBody}` : ''}
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setClientTransactionId(`test-tx-${Date.now()}`)}
                  >
                    New Tx ID
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={testingPush}>
                    <Send size={14} /> {testingPush ? 'Sending HTTPS POST...' : 'Send Test Webhook'}
                  </button>
                </div>
              </form>
            )}
          </div>

          <div className="modal-footer">
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      </div>

      {confirmAction && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <h3>
                {confirmAction.type === 'revoke'
                  ? `Revoke POS Key "${confirmAction.user.userName}"?`
                  : `Rotate POS Key "${confirmAction.user.userName}"?`}
              </h3>
              <button className="btn btn-sm" onClick={() => setConfirmAction(null)}>
                <X size={14} />
              </button>
            </div>
            <div className="modal-body">
              <p>
                {confirmAction.type === 'revoke'
                  ? `This permanently deletes IAM user "${confirmAction.user.userName}" and disconnects any Pos420 terminal using its key.`
                  : `This deletes the current access key for "${confirmAction.user.userName}", issues a fresh key pair, and displays a new Pos420 QR code.`}
              </p>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setConfirmAction(null)} disabled={loading}>
                Cancel
              </button>
              <button
                className={`btn ${confirmAction.type === 'revoke' ? 'btn-danger' : 'btn-primary'}`}
                onClick={handleConfirmAction}
                disabled={loading}
              >
                {confirmAction.type === 'revoke' ? 'Revoke Key' : 'Rotate & Generate QR'}
              </button>
            </div>
          </div>
        </div>
      )}

      {createdKeyModal && (
        <div className="modal-backdrop">
          <div className="modal modal-wide" style={{ maxWidth: 680 }}>
            <div className="modal-header">
              <h3>{createdKeyModal.title}</h3>
              <button className="btn btn-sm" onClick={() => setCreatedKeyModal(null)}>
                <X size={14} />
              </button>
            </div>
            <div className="modal-body">
              <div className="banner banner-error" style={{ marginBottom: 0 }}>
                Scan this QR code in Pos420 (Settings &rarr; SumUp &rarr; Scan from AWS Manager) or
                save the Secret Access Key now — AWS will not display it again.
              </div>

              <div className="cred-grid">
                <span className="cred-label">IAM User</span>
                <span className="cred-val mono">{createdKeyModal.cred.userName}</span>
                <button
                  className="btn btn-sm"
                  onClick={() => copyText('user', createdKeyModal.cred.userName)}
                >
                  {copiedField === 'user' ? <Check size={13} /> : <Copy size={13} />}
                </button>

                <span className="cred-label">Webhook URL</span>
                <span className="cred-val mono" style={{ wordBreak: 'break-all' }}>
                  {createdKeyModal.cred.webhookUrl}
                </span>
                <button
                  className="btn btn-sm"
                  onClick={() => copyText('webhook', createdKeyModal.cred.webhookUrl)}
                >
                  {copiedField === 'webhook' ? <Check size={13} /> : <Copy size={13} />}
                </button>

                <span className="cred-label">IoT WSS Endpoint</span>
                <span className="cred-val mono">{createdKeyModal.cred.iotEndpoint}</span>
                <button
                  className="btn btn-sm"
                  onClick={() => copyText('endpoint', createdKeyModal.cred.iotEndpoint)}
                >
                  {copiedField === 'endpoint' ? <Check size={13} /> : <Copy size={13} />}
                </button>

                <span className="cred-label">MQTT Topic</span>
                <span className="cred-val mono">{createdKeyModal.cred.iotTopic}</span>
                <button
                  className="btn btn-sm"
                  onClick={() => copyText('topic', createdKeyModal.cred.iotTopic)}
                >
                  {copiedField === 'topic' ? <Check size={13} /> : <Copy size={13} />}
                </button>

                <span className="cred-label">Client ID Prefix</span>
                <span className="cred-val mono">{createdKeyModal.cred.clientPrefix}-*</span>
                <span />

                <span className="cred-label">Access Key ID</span>
                <span className="cred-val mono">{createdKeyModal.cred.accessKeyId}</span>
                <button
                  className="btn btn-sm"
                  onClick={() => copyText('ak', createdKeyModal.cred.accessKeyId)}
                >
                  {copiedField === 'ak' ? <Check size={13} /> : <Copy size={13} />}
                </button>

                <span className="cred-label">Secret Access Key</span>
                <span className="cred-val mono">{createdKeyModal.cred.secretAccessKey}</span>
                <button
                  className="btn btn-sm"
                  onClick={() => copyText('sk', createdKeyModal.cred.secretAccessKey)}
                >
                  {copiedField === 'sk' ? <Check size={13} /> : <Copy size={13} />}
                </button>
              </div>

              {qrDataUrl && (
                <div className="qr-box">
                  <img src={qrDataUrl} alt="Pos420 IoT Webhook Credentials QR Code" />
                </div>
              )}

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  QR format: <code className="mono">pos420settings</code> v1 ({qrPayloadJson.length}{' '}
                  bytes · webhook + wss SigV4 credentials)
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => copyText('qrjson', qrPayloadJson)}
                >
                  {copiedField === 'qrjson' ? <Check size={13} /> : <Copy size={13} />} Copy QR JSON
                </button>
              </div>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setCreatedKeyModal(null);
                  setActiveTab('tester');
                }}
              >
                <Send size={13} /> Test Live Push
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setCreatedKeyModal(null)}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
