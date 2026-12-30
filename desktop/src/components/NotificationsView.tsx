import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  Copy,
  ExternalLink,
  Info,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import { api, formatDate } from '../api';
import type {
  AwsProfile,
  NotificationDetail,
  NotificationSummaryItem,
  NotificationsOverview,
} from '../types';

interface Props {
  account: AwsProfile;
  initialOverview?: NotificationsOverview | null;
  onOverviewLoaded?: (overview: NotificationsOverview) => void;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

type SourceFilter = 'all' | 'managed' | 'user';
type SeverityFilter = 'all' | 'attention';

const isAttention = (n: NotificationSummaryItem): boolean => {
  const st = (n.eventStatus || '').toUpperCase();
  const nt = (n.notificationType || '').toUpperCase();
  return st === 'UNHEALTHY' || nt === 'ALERT' || nt === 'WARNING';
};

const statusBadgeClass = (status: string): string => {
  const up = (status || '').toUpperCase();
  if (up === 'UNHEALTHY') return 'badge badge-red';
  if (up === 'HEALTHY') return 'badge badge-green';
  return 'badge';
};

const typeBadgeClass = (type: string): string => {
  const up = (type || '').toUpperCase();
  if (up === 'ALERT') return 'badge badge-red';
  if (up === 'WARNING') return 'badge badge-type';
  if (up === 'ANNOUNCEMENT') return 'badge badge-blue';
  return 'badge';
};

export const NotificationsView: React.FC<Props> = ({
  account,
  initialOverview = null,
  onOverviewLoaded,
  onError,
  onSuccess,
}) => {
  const [overview, setOverview] = useState<NotificationsOverview | null>(initialOverview);
  const [loading, setLoading] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('all');
  const [search, setSearch] = useState('');

  const [selectedSummary, setSelectedSummary] = useState<NotificationSummaryItem | null>(null);
  const [detail, setDetail] = useState<NotificationDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [copiedArn, setCopiedArn] = useState(false);

  const detailDialogRef = useRef<HTMLDialogElement | null>(null);
  const idPrefix = useId();

  const loadNotifications = async () => {
    setLoading(true);
    try {
      const data = await api.listNotifications(account.profile, 50);
      setOverview(data);
      onOverviewLoaded?.(data);
    } catch (e) {
      onError(String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setSearch('');
    setSelectedSummary(null);
    setDetail(null);
    loadNotifications();
  }, [account.profile]);

  useEffect(() => {
    const dlg = detailDialogRef.current;
    if (!dlg) return;
    if (selectedSummary || detail || loadingDetail) {
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [selectedSummary, detail, loadingDetail]);

  const handleOpenDetail = async (item: NotificationSummaryItem) => {
    setSelectedSummary(item);
    setDetail(null);
    setCopiedArn(false);
    setLoadingDetail(true);
    try {
      const d = await api.getNotificationDetail(
        account.profile,
        item.arn,
        item.category,
        item.hubRegion
      );
      setDetail(d);
    } catch (e) {
      setLoadingDetail(false);
      setSelectedSummary(null);
      onError(String(e));
      return;
    }
    setLoadingDetail(false);
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedArn(true);
      onSuccess(`Copied ${label} to clipboard.`);
      setTimeout(() => setCopiedArn(false), 1800);
    } catch {
      onError(`Could not copy ${label} to clipboard.`);
    }
  };

  const allItems = overview?.notifications || [];
  const q = search.trim().toLowerCase();

  const filtered = useMemo(() => {
    return allItems.filter((n) => {
      if (sourceFilter !== 'all' && n.category !== sourceFilter) return false;
      if (severityFilter === 'attention' && !isAttention(n)) return false;
      if (!q) return true;
      return (
        n.headline.toLowerCase().includes(q) ||
        n.source.toLowerCase().includes(q) ||
        n.eventType.toLowerCase().includes(q) ||
        n.eventOriginRegion.toLowerCase().includes(q) ||
        n.notificationType.toLowerCase().includes(q) ||
        n.arn.toLowerCase().includes(q)
      );
    });
  }, [allItems, sourceFilter, severityFilter, q]);

  return (
    <div>
      {/* KPI Summary Cards */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">
            <span>Total Notifications</span>
            <Bell size={14} color="var(--accent)" />
          </div>
          <div className="kpi-value mono">{overview ? allItems.length : '—'}</div>
          <div className="kpi-sub">
            {overview
              ? `${overview.managedCount} AWS managed · ${overview.userCount} custom`
              : loading
              ? 'Loading AWS Notifications Center...'
              : 'AWS User Notifications'}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Action Required / Alerts</span>
            <ShieldAlert
              size={14}
              color={(overview?.alertCount ?? 0) > 0 ? 'var(--accent)' : 'var(--green)'}
            />
          </div>
          <div
            className="kpi-value mono"
            style={{ color: (overview?.alertCount ?? 0) > 0 ? 'var(--accent)' : 'var(--green)' }}
          >
            {overview ? overview.alertCount : '—'}
          </div>
          <div className="kpi-sub">
            {overview
              ? `${overview.unhealthyCount} unhealthy · alerts & warnings`
              : 'Health & account alerts'}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>AWS Managed Events</span>
            <Info size={14} color="var(--blue)" />
          </div>
          <div className="kpi-value mono">{overview ? overview.managedCount : '—'}</div>
          <div className="kpi-sub">Health, Billing, Account &amp; Security</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Notification Hubs</span>
            <Bell size={14} color="var(--text-muted)" />
          </div>
          <div className="kpi-value mono" style={{ fontSize: 16, paddingTop: 4 }}>
            {overview
              ? overview.hubRegions.length > 0
                ? overview.hubRegions.join(', ')
                : 'Global (us-east-1)'
              : '—'}
          </div>
          <div className="kpi-sub">
            {overview?.hubRegions.length
              ? `${overview.hubRegions.length} registered hub region(s)`
              : 'Works on Basic Support plan'}
          </div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="toolbar">
        <div className="toolbar-group">
          <div className="tab-bar" role="tablist" aria-label="Notification sources">
            <button
              type="button"
              id={`${idPrefix}-src-all`}
              role="tab"
              aria-selected={sourceFilter === 'all'}
              className={`tab-btn ${sourceFilter === 'all' ? 'active' : ''}`}
              onClick={() => setSourceFilter('all')}
            >
              All ({allItems.length})
            </button>
            <button
              type="button"
              id={`${idPrefix}-src-managed`}
              role="tab"
              aria-selected={sourceFilter === 'managed'}
              className={`tab-btn ${sourceFilter === 'managed' ? 'active' : ''}`}
              onClick={() => setSourceFilter('managed')}
            >
              AWS Managed ({overview?.managedCount ?? 0})
            </button>
            <button
              type="button"
              id={`${idPrefix}-src-user`}
              role="tab"
              aria-selected={sourceFilter === 'user'}
              className={`tab-btn ${sourceFilter === 'user' ? 'active' : ''}`}
              onClick={() => setSourceFilter('user')}
            >
              Custom ({overview?.userCount ?? 0})
            </button>
          </div>

          <input
            type="search"
            className="search-input"
            aria-label="Filter notifications"
            placeholder="Filter headline, service, region..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="toolbar-group">
          <label className="perm-check">
            <input
              type="checkbox"
              checked={severityFilter === 'attention'}
              onChange={(e) => setSeverityFilter(e.target.checked ? 'attention' : 'all')}
            />
            <span>Alerts &amp; Unhealthy only</span>
          </label>
          <button type="button" className="btn" onClick={loadNotifications} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {overview?.managedWarning && (
        <div className="banner banner-warning">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={15} color="var(--accent)" />
            <span>{overview.managedWarning}</span>
          </span>
        </div>
      )}

      {overview?.userWarning && (
        <div className="banner banner-warning">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={15} color="var(--accent)" />
            <span>{overview.userWarning}</span>
          </span>
        </div>
      )}

      {/* Notifications Table */}
      <div className="card">
        {loading && !overview ? (
          <div className="empty-state">Loading AWS Account Notifications...</div>
        ) : filtered.length === 0 ? (
          <div className="empty-state">
            <Bell size={28} color="var(--text-muted)" style={{ marginBottom: 8 }} />
            <h3>No account notifications</h3>
            <p>
              {allItems.length === 0
                ? 'No AWS Health, Billing, or User Notifications were returned for this account.'
                : 'No notifications match your current filter.'}
            </p>
          </div>
        ) : (
          <div
            className="table-wrap"
            tabIndex={0}
            role="region"
            aria-label="AWS Account Notifications Table"
          >
            <table>
              <thead>
                <tr>
                  <th>Headline</th>
                  <th>Type / Status</th>
                  <th>Source / Region</th>
                  <th>Received</th>
                  <th style={{ width: 96 }}>Details</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((item) => (
                  <tr
                    key={item.arn}
                    className="clickable-row"
                    onClick={() => handleOpenDetail(item)}
                  >
                    <td>
                      <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                        {isAttention(item) && <AlertTriangle size={14} color="var(--accent)" />}
                        <span>{item.headline}</span>
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                        <span className="mono">{item.eventType || item.source}</span>
                        {item.eventCount > 1 && (
                          <span style={{ marginLeft: 8 }}>· {item.eventCount} aggregated events</span>
                        )}
                      </div>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                        <span className={typeBadgeClass(item.notificationType)}>
                          {item.notificationType}
                        </span>
                        <span className={statusBadgeClass(item.eventStatus)}>
                          {item.eventStatus}
                        </span>
                      </div>
                    </td>
                    <td>
                      <div className="mono" style={{ fontSize: 12 }}>
                        {item.source}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        {item.eventOriginRegion} ·{' '}
                        {item.category === 'managed' ? 'AWS Managed' : 'Custom Hub'}
                      </div>
                    </td>
                    <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                      {formatDate(item.creationTime)}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenDetail(item);
                        }}
                      >
                        Read
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Full Notification Event Native Modal Dialog */}
      <dialog
        ref={detailDialogRef}
        className="native-modal native-modal-wide"
        aria-labelledby={`${idPrefix}-notif-dlg-title`}
        onClose={() => {
          setSelectedSummary(null);
          setDetail(null);
          setLoadingDetail(false);
        }}
      >
        <div className="modal-header">
          <h3 id={`${idPrefix}-notif-dlg-title`} style={{ paddingRight: 12 }}>
            {detail?.headline || selectedSummary?.headline || 'Notification Details'}
          </h3>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="Close notification details"
            onClick={() => detailDialogRef.current?.close()}
          >
            <X size={14} />
          </button>
        </div>
        <div className="modal-body">
          {loadingDetail && !detail ? (
            <div className="empty-state" style={{ padding: 24 }}>
              Loading full notification body...
            </div>
          ) : detail ? (
            <>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <span className={typeBadgeClass(detail.notificationType)}>
                  {detail.notificationType}
                </span>
                <span className={statusBadgeClass(detail.eventStatus)}>{detail.eventStatus}</span>
                <span className="badge badge-blue">
                  {detail.category === 'managed' ? 'AWS Managed' : 'Custom Notification'}
                </span>
                {detail.eventOriginRegion && (
                  <span className="region-pill">{detail.eventOriginRegion}</span>
                )}
                <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)', marginLeft: 'auto' }}>
                  {formatDate(detail.creationTime)}
                </span>
              </div>

              {(detail.dimensions.length > 0 || detail.startTime || detail.endTime) && (
                <div className="cred-grid" style={{ gridTemplateColumns: '160px 1fr' }}>
                  {detail.source && (
                    <>
                      <span className="cred-label">Service / Source</span>
                      <span className="cred-val">{detail.source}</span>
                    </>
                  )}
                  {detail.eventType && (
                    <>
                      <span className="cred-label">Event Type</span>
                      <span className="cred-val">{detail.eventType}</span>
                    </>
                  )}
                  {detail.startTime && (
                    <>
                      <span className="cred-label">Start Time</span>
                      <span className="cred-val">{formatDate(detail.startTime)} UTC</span>
                    </>
                  )}
                  {detail.endTime && (
                    <>
                      <span className="cred-label">End Time</span>
                      <span className="cred-val">{formatDate(detail.endTime)} UTC</span>
                    </>
                  )}
                  {detail.dimensions.map((dim) => (
                    <React.Fragment key={`${dim.name}-${dim.value}`}>
                      <span className="cred-label">{dim.name}</span>
                      <span className="cred-val">{dim.value}</span>
                    </React.Fragment>
                  ))}
                </div>
              )}

              <div className="code-block-wrap">
                <div className="code-block-header">
                  <span>Notification Message</span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => handleCopyText(detail.arn, 'Notification ARN')}
                  >
                    {copiedArn ? <Check size={12} /> : <Copy size={12} />}
                    {copiedArn ? 'Copied ARN' : 'Copy ARN'}
                  </button>
                </div>
                <pre
                  className="code-block"
                  style={{
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    fontFamily: 'inherit',
                    fontSize: 13,
                    maxHeight: 340,
                  }}
                >
                  {detail.completeDescription || detail.paragraphSummary || 'No message body provided.'}
                </pre>
              </div>

              {detail.sourceEventDetailUrl && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <a
                    href={detail.sourceEventDetailUrl}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      color: 'var(--blue)',
                      fontSize: 12.5,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      wordBreak: 'break-all',
                    }}
                  >
                    <ExternalLink size={13} />
                    {detail.sourceEventDetailUrlDisplayText || 'Open in AWS Health / Console'}
                  </a>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => handleCopyText(detail.sourceEventDetailUrl, 'Console link')}
                  >
                    <Copy size={12} /> Copy Link
                  </button>
                </div>
              )}
            </>
          ) : null}
        </div>
        <div className="modal-footer">
          <button
            type="button"
            className="btn"
            autoFocus
            onClick={() => detailDialogRef.current?.close()}
          >
            Close
          </button>
        </div>
      </dialog>
    </div>
  );
};
