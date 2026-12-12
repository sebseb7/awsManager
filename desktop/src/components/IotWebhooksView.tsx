import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Eye,
  EyeOff,
  Gauge,
  KeyRound,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  AwsProfile,
  CreatedIotDeviceKey,
  IotSecurityWarning,
  IotWebhookChannel,
  IotWebhookOverview,
} from '../types';
import { IotDeviceKeysModal } from './IotDeviceKeysModal';

interface Props {
  account: AwsProfile;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

const maskWebhookUrl = (url: string, secret: string): string => {
  if (!secret || secret.length <= 10) return url;
  const maskedSecret = `${secret.slice(0, 7)}••••••••${secret.slice(-4)}`;
  return url.replace(secret, maskedSecret);
};

export const IotWebhooksView: React.FC<Props> = ({ account, onError, onSuccess }) => {
  const [overview, setOverview] = useState<IotWebhookOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [revealedChannels, setRevealedChannels] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Create channel modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newChannelId, setNewChannelId] = useState('');
  const [createInitialKey, setCreateInitialKey] = useState(true);
  const [customUserName, setCustomUserName] = useState('');

  // Stage throttling modal
  const [showThrottleModal, setShowThrottleModal] = useState(false);
  const [rateLimitInput, setRateLimitInput] = useState('50');
  const [burstLimitInput, setBurstLimitInput] = useState('100');

  // Rotate / Delete / Decommission confirmation modals
  const [rotateTarget, setRotateTarget] = useState<IotWebhookChannel | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<IotWebhookChannel | null>(null);
  const [decommissionTarget, setDecommissionTarget] = useState<IotSecurityWarning | null>(null);

  // POS keys & tester modal
  const [keysModalState, setKeysModalState] = useState<{
    channel: IotWebhookChannel;
    initialCreatedKey?: CreatedIotDeviceKey | null;
    initialTab?: 'keys' | 'tester';
  } | null>(null);

  const loadOverview = async () => {
    setLoading(true);
    try {
      const data = await api.getIotWebhookOverview(account.profile);
      setOverview(data);
      setRateLimitInput(String(data.stageRateLimit || 50));
      setBurstLimitInput(String(data.stageBurstLimit || 100));
    } catch (err) {
      onError(String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setSearch('');
    loadOverview();
  }, [account.profile, account.region]);

  const copyText = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const result = await api.createIotWebhookChannel(
        account.profile,
        newChannelId,
        createInitialKey,
        customUserName
      );
      setShowCreateModal(false);
      setNewChannelId('');
      setCustomUserName('');
      onSuccess(
        `Provisioned zero-Lambda webhook channel "${result.channel.channelId}" -> ${result.channel.iotTopic}`
      );
      await loadOverview();
      if (result.deviceKey) {
        setKeysModalState({
          channel: result.channel,
          initialCreatedKey: result.deviceKey,
          initialTab: 'keys',
        });
      }
    } catch (err) {
      onError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleRotateSecret = async () => {
    if (!rotateTarget) return;
    setLoading(true);
    try {
      const updated = await api.rotateIotWebhookSecret(account.profile, rotateTarget.channelId);
      setRotateTarget(null);
      onSuccess(
        `Rotated webhook capability token for "${updated.channelId}". Update SumUp return_url on POS terminals.`
      );
      await loadOverview();
    } catch (err) {
      onError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteChannel = async () => {
    if (!deleteTarget) return;
    setLoading(true);
    try {
      await api.deleteIotWebhookChannel(account.profile, deleteTarget.channelId);
      const removedId = deleteTarget.channelId;
      setDeleteTarget(null);
      onSuccess(`Deleted webhook channel "${removedId}" and revoked its scoped POS keys.`);
      await loadOverview();
    } catch (err) {
      onError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleSaveThrottling = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const rate = Number(rateLimitInput);
      const burst = Number(burstLimitInput);
      await api.updateIotStageThrottling(account.profile, rate, burst);
      setShowThrottleModal(false);
      onSuccess(`Updated stage throttling to ${rate} req/s (burst ${burst}).`);
      await loadOverview();
    } catch (err) {
      onError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleDecommissionWarning = async () => {
    if (!decommissionTarget) return;
    setLoading(true);
    try {
      const msg = await api.decommissionIotSecurityWarning(
        account.profile,
        decommissionTarget.kind,
        decommissionTarget.resourceId
      );
      setDecommissionTarget(null);
      onSuccess(msg);
      await loadOverview();
    } catch (err) {
      onError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const channels = overview?.channels || [];
  const filteredChannels = channels.filter((c) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      c.channelId.toLowerCase().includes(q) ||
      c.iotTopic.toLowerCase().includes(q) ||
      c.clientPrefix.toLowerCase().includes(q)
    );
  });

  return (
    <div>
      {/* Relay Infrastructure Overview Card */}
      <div
        className="card"
        style={{
          padding: '14px 18px',
          marginBottom: 16,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Radio size={15} color="var(--green)" />
            <strong>Zero-Lambda API Gateway &rarr; AWS IoT Core WebSocket Relay</strong>
            {overview?.relayApiId ? (
              <span className="badge badge-green">
                Active · {overview.relayApiName} ({overview.relayApiId}/{overview.stageName})
              </span>
            ) : (
              <span className="badge">Auto-provisioned on first channel</span>
            )}
            <span className="badge badge-blue">
              <ShieldCheck size={11} style={{ marginRight: 3, verticalAlign: 'middle' }} />
              Draft-04 Schema + VTL Sanitizer
            </span>
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
            IoT WSS Endpoint:{' '}
            <code className="mono" style={{ color: 'var(--text)' }}>
              {overview?.iotEndpoint
                ? `wss://${overview.iotEndpoint}:443/mqtt`
                : 'Loading endpoint...'}
            </code>
            {overview?.relayApiId && (
              <>
                {' · '}Stage Limit:{' '}
                <code className="mono">
                  {overview.stageRateLimit} req/s (burst {overview.stageBurstLimit})
                </code>
              </>
            )}
          </div>
        </div>

        {overview?.relayApiId && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setShowThrottleModal(true)}
            disabled={loading}
          >
            <Gauge size={13} /> Stage Throttling
          </button>
        )}
      </div>

      {/* Security Audit Warnings (e.g. legacy AllowAllIoT or unvalidated prototype APIs) */}
      {(overview?.securityWarnings || []).map((w) => (
        <div
          key={w.id}
          className="banner banner-error"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            marginBottom: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <AlertTriangle size={16} style={{ flexShrink: 0 }} />
            <div>
              <strong>Security Audit ({w.severity.toUpperCase()}):</strong> {w.detail}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            style={{ flexShrink: 0 }}
            onClick={() => setDecommissionTarget(w)}
            disabled={loading}
          >
            <Trash2 size={13} /> Decommission
          </button>
        </div>
      ))}

      {/* Toolbar */}
      <div className="toolbar">
        <div className="toolbar-group">
          <input
            className="search-input"
            placeholder="Filter channels by shop / merchant ID..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
            {filteredChannels.length} channel{filteredChannels.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="toolbar-group">
          <button className="btn" onClick={loadOverview} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
          <button
            className="btn btn-primary"
            onClick={() => setShowCreateModal(true)}
            disabled={loading}
          >
            <Plus size={14} /> Create Webhook Channel
          </button>
        </div>
      </div>

      {/* Channels Table */}
      <div className="card">
        {loading && !overview ? (
          <div className="empty-state">
            <p>Loading AWS IoT Core &amp; API Gateway webhook channels...</p>
          </div>
        ) : filteredChannels.length === 0 ? (
          <div className="empty-state">
            <h3>No SumUp / IoT Webhook Channels Yet</h3>
            <p style={{ marginBottom: 14 }}>
              Create an isolated per-shop webhook channel to deploy a schema-validated,
              rate-limited capability URL and a scannable <code className="mono">pos420settings</code>{' '}
              WebSocket QR code.
            </p>
            <button className="btn btn-primary" onClick={() => setShowCreateModal(true)}>
              <Plus size={14} /> Create First Webhook Channel
            </button>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Channel / Shop</th>
                  <th>MQTT Topic &amp; Client IDs</th>
                  <th>Capability Webhook URL (192-bit Token)</th>
                  <th>POS Keys</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredChannels.map((ch) => {
                  const revealed = Boolean(revealedChannels[ch.channelId]);
                  const displayedUrl = revealed
                    ? ch.webhookUrl
                    : maskWebhookUrl(ch.webhookUrl, ch.hookSecret);

                  return (
                    <tr key={ch.channelId}>
                      <td>
                        <strong className="mono">{ch.channelId}</strong>
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{ch.region}</div>
                      </td>
                      <td>
                        <div className="mono" style={{ fontSize: 12.5 }}>
                          {ch.iotTopic}
                        </div>
                        <div
                          className="mono"
                          style={{ fontSize: 11.5, color: 'var(--text-muted)' }}
                        >
                          Client: {ch.clientPrefix}-*
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <code
                            className="mono"
                            style={{
                              fontSize: 12,
                              wordBreak: 'break-all',
                              maxWidth: 360,
                            }}
                          >
                            {displayedUrl}
                          </code>
                          <button
                            type="button"
                            className="btn btn-sm"
                            title={revealed ? 'Hide token' : 'Reveal full URL'}
                            onClick={() =>
                              setRevealedChannels((prev) => ({
                                ...prev,
                                [ch.channelId]: !prev[ch.channelId],
                              }))
                            }
                          >
                            {revealed ? <EyeOff size={12} /> : <Eye size={12} />}
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            title="Copy full HTTPS return_url"
                            onClick={() => copyText(`url:${ch.channelId}`, ch.webhookUrl)}
                          >
                            {copiedId === `url:${ch.channelId}` ? (
                              <Check size={12} />
                            ) : (
                              <Copy size={12} />
                            )}
                          </button>
                        </div>
                      </td>
                      <td>
                        <span className={`badge ${ch.keyCount > 0 ? 'badge-green' : ''}`}>
                          {ch.keyCount} key{ch.keyCount === 1 ? '' : 's'}
                        </span>
                      </td>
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
                            title="Manage scoped POS WebSocket IAM keys & Pos420 QR codes"
                            onClick={() =>
                              setKeysModalState({
                                channel: ch,
                                initialTab: 'keys',
                              })
                            }
                          >
                            <KeyRound size={13} /> POS Keys &amp; QR
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            title="Send a live test solo.transaction.updated webhook"
                            onClick={() =>
                              setKeysModalState({
                                channel: ch,
                                initialTab: 'tester',
                              })
                            }
                          >
                            <Send size={13} /> Test
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            title="Rotate 192-bit webhook URL secret without revoking POS MQTT keys"
                            onClick={() => setRotateTarget(ch)}
                            disabled={loading}
                          >
                            <RotateCcw size={13} /> Rotate URL
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            title="Delete channel and revoke all POS keys"
                            onClick={() => setDeleteTarget(ch)}
                            disabled={loading}
                          >
                            <Trash2 size={13} />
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

      {/* Create Webhook Channel Modal */}
      {showCreateModal && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <h3>Create Isolated Shop / Merchant Webhook Channel</h3>
              <button className="btn btn-sm" onClick={() => setShowCreateModal(false)}>
                <X size={14} />
              </button>
            </div>
            <form onSubmit={handleCreateChannel}>
              <div className="modal-body">
                <div className="field">
                  <label>Channel / Shop Identifier</label>
                  <input
                    className="mono"
                    placeholder="berlin-mitte or mk10cl2a"
                    value={newChannelId}
                    onChange={(e) =>
                      setNewChannelId(
                        e.target.value
                          .toLowerCase()
                          .replace(/[^a-z0-9-]/g, '-')
                          .slice(0, 32)
                      )
                    }
                    autoFocus
                    required
                  />
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    Isolates webhooks onto MQTT topic{' '}
                    <code className="mono">
                      pos420/webhooks/{newChannelId.trim() || '<channel>'}
                    </code>{' '}
                    with unique per-tablet client IDs{' '}
                    <code className="mono">pos-{newChannelId.trim() || '<channel>'}-*</code>.
                  </span>
                </div>

                <label className="perm-check" style={{ alignItems: 'flex-start', gap: 8 }}>
                  <input
                    type="checkbox"
                    style={{ marginTop: 3 }}
                    checked={createInitialKey}
                    onChange={(e) => setCreateInitialKey(e.target.checked)}
                  />
                  <span>
                    Create initial scoped POS WebSocket IAM key &amp; display{' '}
                    <code className="mono">pos420settings</code> QR code
                  </span>
                </label>

                {createInitialKey && (
                  <div className="field">
                    <label>Custom IAM Username (optional)</label>
                    <input
                      className="mono"
                      placeholder={`iot-${newChannelId.trim() || 'shop'}`}
                      value={customUserName}
                      onChange={(e) => setCustomUserName(e.target.value)}
                    />
                  </div>
                )}
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn"
                  onClick={() => setShowCreateModal(false)}
                  disabled={loading}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={loading || newChannelId.trim().length < 2}
                >
                  {loading ? 'Provisioning in AWS...' : 'Create Channel'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Stage Throttling Modal */}
      {showThrottleModal && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <h3>API Gateway Stage Throttling ({overview?.stageName || 'v1'})</h3>
              <button className="btn btn-sm" onClick={() => setShowThrottleModal(false)}>
                <X size={14} />
              </button>
            </div>
            <form onSubmit={handleSaveThrottling}>
              <div className="modal-body">
                <div className="field">
                  <label>Steady-State Rate Limit (requests / second)</label>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    className="mono"
                    value={rateLimitInput}
                    onChange={(e) => setRateLimitInput(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label>Burst Limit (concurrent requests)</label>
                  <input
                    type="number"
                    min={1}
                    max={5000}
                    className="mono"
                    value={burstLimitInput}
                    onChange={(e) => setBurstLimitInput(e.target.value)}
                    required
                  />
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    Protects your AWS account from unexpected bill spikes or DDoS floods against
                    public webhook URLs.
                  </span>
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn"
                  onClick={() => setShowThrottleModal(false)}
                  disabled={loading}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={loading}>
                  Save Throttling
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Rotate Webhook URL Confirmation */}
      {rotateTarget && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <h3>Rotate Webhook URL for &ldquo;{rotateTarget.channelId}&rdquo;?</h3>
              <button className="btn btn-sm" onClick={() => setRotateTarget(null)}>
                <X size={14} />
              </button>
            </div>
            <div className="modal-body">
              <p>
                This replaces the 192-bit <code className="mono">wh_...</code> capability token on
                API Gateway and immediately invalidates the old webhook URL. Existing POS MQTT
                WebSocket keys keep working, but you must update the SumUp Webhook URL on your POS
                terminals.
              </p>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setRotateTarget(null)} disabled={loading}>
                Cancel
              </button>
              <button className="btn btn-primary" onClick={handleRotateSecret} disabled={loading}>
                Rotate Secret URL
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Channel Confirmation */}
      {deleteTarget && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <h3>Delete Channel &ldquo;{deleteTarget.channelId}&rdquo;?</h3>
              <button className="btn btn-sm" onClick={() => setDeleteTarget(null)}>
                <X size={14} />
              </button>
            </div>
            <div className="modal-body">
              <p>
                This removes the API Gateway route for{' '}
                <code className="mono">{deleteTarget.channelId}</code>, redeploys stage{' '}
                <code className="mono">v1</code>, and revokes all scoped POS WebSocket IAM keys
                associated with this channel.
              </p>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setDeleteTarget(null)} disabled={loading}>
                Cancel
              </button>
              <button className="btn btn-danger" onClick={handleDeleteChannel} disabled={loading}>
                Delete Channel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Decommission Legacy Resource Confirmation */}
      {decommissionTarget && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <h3>Decommission &ldquo;{decommissionTarget.resourceName}&rdquo;?</h3>
              <button className="btn btn-sm" onClick={() => setDecommissionTarget(null)}>
                <X size={14} />
              </button>
            </div>
            <div className="modal-body">
              <p>{decommissionTarget.detail}</p>
              <p style={{ marginTop: 10 }}>
                Make sure any POS devices have already been migrated to a scoped{' '}
                <code className="mono">pos420-webhooks</code> channel before removing this legacy
                resource.
              </p>
            </div>
            <div className="modal-footer">
              <button
                className="btn"
                onClick={() => setDecommissionTarget(null)}
                disabled={loading}
              >
                Cancel
              </button>
              <button
                className="btn btn-danger"
                onClick={handleDecommissionWarning}
                disabled={loading}
              >
                Decommission Now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* POS WebSocket Keys & Live Tester Modal */}
      {keysModalState && (
        <IotDeviceKeysModal
          account={account}
          channel={keysModalState.channel}
          initialCreatedKey={keysModalState.initialCreatedKey}
          initialTab={keysModalState.initialTab}
          onClose={() => setKeysModalState(null)}
          onChanged={loadOverview}
          onError={onError}
          onSuccess={onSuccess}
        />
      )}
    </div>
  );
};
