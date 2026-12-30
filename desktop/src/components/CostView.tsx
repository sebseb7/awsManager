import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Download,
  FileText,
  Info,
  Receipt,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import { api, formatBytes, formatDate } from '../api';
import type {
  AwsProfile,
  CostOverview,
  InvoiceAmountDetail,
  InvoiceSummaryItem,
  InvoicesOverview,
  ServiceCostDetail,
} from '../types';

interface Props {
  account: AwsProfile;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

type CostTab = 'details' | 'invoices';
type CostPeriod = 'mtd' | 'last-month' | '3m' | '6m' | '12m' | 'custom';
type CostGroupBy = 'SERVICE' | 'REGION' | 'USAGE_TYPE';

const PERIOD_OPTIONS: { id: Exclude<CostPeriod, 'custom'>; label: string }[] = [
  { id: 'mtd', label: 'This Month (MTD)' },
  { id: 'last-month', label: 'Last Month' },
  { id: '3m', label: 'Last 3 Months' },
  { id: '6m', label: 'Last 6 Months' },
  { id: '12m', label: 'Last 12 Months' },
];

const GROUP_BY_OPTIONS: { id: CostGroupBy; label: string }[] = [
  { id: 'SERVICE', label: 'AWS Service' },
  { id: 'REGION', label: 'Region' },
  { id: 'USAGE_TYPE', label: 'Usage Type' },
];

const formatCurrency = (amount: number | string | null | undefined, currency = 'USD'): string => {
  if (amount === null || amount === undefined || amount === '') return '-';
  const num = typeof amount === 'string' ? Number.parseFloat(amount) : amount;
  if (Number.isNaN(num)) return String(amount);
  const code = (currency || 'USD').toUpperCase();
  const prefix = code === 'USD' ? '$' : code === 'EUR' ? '€' : code === 'GBP' ? '£' : `${code} `;
  const sign = num < 0 ? '-' : '';
  return `${sign}${prefix}${Math.abs(num).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

const getPrimaryInvoiceAmount = (inv: InvoiceSummaryItem): InvoiceAmountDetail | null =>
  inv.paymentCurrencyAmount || inv.baseCurrencyAmount || inv.taxCurrencyAmount;

const computeBillingMonthRange = (year: number, month: number): { start: string; end: string } => {
  const start = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`;
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const end = `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}-01`;
  return { start, end };
};

export const CostView: React.FC<Props> = ({ account, onError, onSuccess }) => {
  const [activeTab, setActiveTab] = useState<CostTab>('details');
  const [period, setPeriod] = useState<CostPeriod>('mtd');
  const [customRange, setCustomRange] = useState<{ start: string; end: string } | null>(null);
  const [groupBy, setGroupBy] = useState<CostGroupBy>('SERVICE');
  const [search, setSearch] = useState('');

  const [costOverview, setCostOverview] = useState<CostOverview | null>(null);
  const [invoicesOverview, setInvoicesOverview] = useState<InvoicesOverview | null>(null);
  const [costWarning, setCostWarning] = useState<string | null>(null);
  const [invoicesWarning, setInvoicesWarning] = useState<string | null>(null);
  const [loadingCost, setLoadingCost] = useState(false);
  const [loadingInvoices, setLoadingInvoices] = useState(false);

  const [serviceDetail, setServiceDetail] = useState<ServiceCostDetail | null>(null);
  const [loadingServiceDetail, setLoadingServiceDetail] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<InvoiceSummaryItem | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const serviceDialogRef = useRef<HTMLDialogElement | null>(null);
  const invoiceDialogRef = useRef<HTMLDialogElement | null>(null);
  const idPrefix = useId();

  const loadCost = async (
    nextPeriod: CostPeriod = period,
    nextGroupBy: CostGroupBy = groupBy,
    nextCustom: { start: string; end: string } | null = customRange
  ) => {
    setLoadingCost(true);
    setCostWarning(null);
    try {
      const data = await api.getCostOverview(
        account.profile,
        nextPeriod,
        nextGroupBy,
        nextPeriod === 'custom' ? nextCustom?.start : null,
        nextPeriod === 'custom' ? nextCustom?.end : null
      );
      setCostOverview(data);
    } catch (e) {
      setCostWarning(String(e));
    } finally {
      setLoadingCost(false);
    }
  };

  const loadInvoices = async () => {
    setLoadingInvoices(true);
    setInvoicesWarning(null);
    try {
      const data = await api.listInvoices(account.profile);
      setInvoicesOverview(data);
    } catch (e) {
      setInvoicesWarning(String(e));
    } finally {
      setLoadingInvoices(false);
    }
  };

  const loadAll = async () => {
    await Promise.all([loadCost(period, groupBy, customRange), loadInvoices()]);
  };

  useEffect(() => {
    setSearch('');
    setServiceDetail(null);
    setSelectedInvoice(null);
    loadCost('mtd', 'SERVICE', null);
    loadInvoices();
    setPeriod('mtd');
    setGroupBy('SERVICE');
    setCustomRange(null);
  }, [account.profile]);

  useEffect(() => {
    const dlg = serviceDialogRef.current;
    if (!dlg) return;
    if (serviceDetail || loadingServiceDetail) {
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [serviceDetail, loadingServiceDetail]);

  useEffect(() => {
    const dlg = invoiceDialogRef.current;
    if (!dlg) return;
    if (selectedInvoice) {
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [selectedInvoice]);

  const handlePeriodChange = (next: Exclude<CostPeriod, 'custom'>) => {
    setPeriod(next);
    setCustomRange(null);
    loadCost(next, groupBy, null);
  };

  const handleGroupByChange = (next: CostGroupBy) => {
    setGroupBy(next);
    loadCost(period, next, customRange);
  };

  const handleOpenServiceDetail = async (serviceName: string) => {
    if (!costOverview) return;
    setLoadingServiceDetail(true);
    setServiceDetail(null);
    try {
      const detail = await api.getServiceCostDetails(
        account.profile,
        serviceName,
        costOverview.startDate,
        costOverview.endDate
      );
      setServiceDetail(detail);
    } catch (e) {
      setLoadingServiceDetail(false);
      onError(String(e));
      return;
    }
    setLoadingServiceDetail(false);
  };

  const handleInspectInvoiceMonth = (inv: InvoiceSummaryItem) => {
    if (!inv.billingYear || !inv.billingMonth) return;
    const range = computeBillingMonthRange(inv.billingYear, inv.billingMonth);
    setSelectedInvoice(null);
    setActiveTab('details');
    setPeriod('custom');
    setCustomRange(range);
    loadCost('custom', 'SERVICE', range);
  };

  const handleDownloadPdf = async (inv: InvoiceSummaryItem) => {
    const defaultName = `aws-invoice-${inv.billingPeriod}-${inv.invoiceId}.pdf`;
    try {
      const destPath = await api.pickDownloadPath(defaultName);
      if (!destPath) return;
      setDownloadingId(inv.invoiceId);
      const res = await api.downloadInvoicePdf(account.profile, inv.invoiceId, destPath);
      onSuccess(
        `Saved invoice ${res.invoiceId} PDF (${formatBytes(res.bytesWritten)}) to ${res.savedPath}`
      );
    } catch (e) {
      onError(String(e));
    } finally {
      setDownloadingId(null);
    }
  };

  const q = search.trim().toLowerCase();
  const filteredGroups = useMemo(() => {
    const list = costOverview?.groups || [];
    if (!q) return list;
    return list.filter((g) => g.name.toLowerCase().includes(q));
  }, [costOverview, q]);

  const filteredInvoices = useMemo(() => {
    const list = invoicesOverview?.invoices || [];
    if (!q) return list;
    return list.filter(
      (inv) =>
        inv.invoiceId.toLowerCase().includes(q) ||
        inv.billingPeriod.toLowerCase().includes(q) ||
        inv.invoicingEntity.toLowerCase().includes(q) ||
        inv.invoiceType.toLowerCase().includes(q) ||
        (inv.purchaseOrderNumber || '').toLowerCase().includes(q)
    );
  }, [invoicesOverview, q]);

  const maxBarAmount = useMemo(() => {
    const pts = costOverview?.timeSeries || [];
    return pts.reduce((mx, p) => Math.max(mx, Math.abs(p.amount)), 0) || 1;
  }, [costOverview]);

  const latestInvoice = invoicesOverview?.invoices?.[0] || null;
  const latestInvoiceAmt = latestInvoice ? getPrimaryInvoiceAmount(latestInvoice) : null;

  return (
    <div>
      {/* KPI Summary Cards */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">
            <span>{period === 'mtd' ? 'Month-to-Date Spend' : 'Period Total'}</span>
            <BarChart3 size={14} color="var(--accent)" />
          </div>
          <div className="kpi-value mono">
            {costOverview ? formatCurrency(costOverview.totalCost, costOverview.currency) : '—'}
          </div>
          <div className="kpi-sub">
            {costOverview ? costOverview.periodLabel : loadingCost ? 'Loading Cost Explorer...' : 'Unavailable'}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Month-End Forecast</span>
            {costOverview?.momChangePercent !== null && costOverview?.momChangePercent !== undefined ? (
              costOverview.momChangePercent > 0 ? (
                <TrendingUp size={14} color="var(--red)" />
              ) : (
                <TrendingDown size={14} color="var(--green)" />
              )
            ) : (
              <TrendingUp size={14} color="var(--blue)" />
            )}
          </div>
          <div className="kpi-value mono">
            {costOverview?.forecastedMonthEnd !== null &&
            costOverview?.forecastedMonthEnd !== undefined
              ? formatCurrency(costOverview.forecastedMonthEnd, costOverview.currency)
              : '—'}
          </div>
          <div className="kpi-sub">
            {costOverview?.forecastLowerBound !== null &&
            costOverview?.forecastLowerBound !== undefined &&
            costOverview?.forecastUpperBound !== null &&
            costOverview?.forecastUpperBound !== undefined
              ? `80% range: ${formatCurrency(costOverview.forecastLowerBound, costOverview.currency)} – ${formatCurrency(costOverview.forecastUpperBound, costOverview.currency)}`
              : costOverview?.forecastNote || 'Projected end of current billing month'}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Previous Month</span>
            {costOverview?.momChangePercent !== null &&
              costOverview?.momChangePercent !== undefined && (
                <span
                  className={`badge ${
                    costOverview.momChangePercent > 0 ? 'badge-red' : 'badge-green'
                  }`}
                >
                  {costOverview.momChangePercent > 0 ? '+' : ''}
                  {costOverview.momChangePercent.toFixed(1)}% MoM
                </span>
              )}
          </div>
          <div className="kpi-value mono">
            {costOverview?.previousMonthCost !== null &&
            costOverview?.previousMonthCost !== undefined
              ? formatCurrency(costOverview.previousMonthCost, costOverview.currency)
              : '—'}
          </div>
          <div className="kpi-sub">
            {costOverview?.accountId ? `Account ${costOverview.accountId}` : 'Prior billing cycle'}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Latest Invoice</span>
            <Receipt size={14} color="var(--green)" />
          </div>
          <div className="kpi-value mono">
            {latestInvoiceAmt
              ? formatCurrency(latestInvoiceAmt.totalAmount, latestInvoiceAmt.currencyCode)
              : '—'}
          </div>
          <div className="kpi-sub">
            {latestInvoice
              ? `${latestInvoice.billingPeriod} · #${latestInvoice.invoiceId}`
              : loadingInvoices
              ? 'Loading AWS Invoicing...'
              : `${invoicesOverview?.invoices?.length || 0} invoices`}
          </div>
        </div>
      </div>

      {/* Top Toolbar & Tabs */}
      <div className="toolbar">
        <div className="toolbar-group">
          <div className="tab-bar" role="tablist" aria-label="Cost and invoices views">
            <button
              type="button"
              id={`${idPrefix}-tab-details`}
              role="tab"
              aria-selected={activeTab === 'details'}
              className={`tab-btn ${activeTab === 'details' ? 'active' : ''}`}
              onClick={() => {
                setActiveTab('details');
                setSearch('');
              }}
            >
              Cost Details ({costOverview?.groups.length ?? 0})
            </button>
            <button
              type="button"
              id={`${idPrefix}-tab-invoices`}
              role="tab"
              aria-selected={activeTab === 'invoices'}
              className={`tab-btn ${activeTab === 'invoices' ? 'active' : ''}`}
              onClick={() => {
                setActiveTab('invoices');
                setSearch('');
              }}
            >
              Invoices ({invoicesOverview?.invoices.length ?? 0})
            </button>
          </div>

          <input
            className="search-input"
            type="search"
            aria-label={activeTab === 'details' ? 'Filter cost breakdown' : 'Filter invoices'}
            placeholder={
              activeTab === 'details'
                ? 'Filter services / regions...'
                : 'Filter invoices by ID, period...'
            }
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="toolbar-group">
          {activeTab === 'details' && (
            <>
              <select
                className="account-select"
                aria-label="Cost Period"
                style={{ minWidth: 160 }}
                value={period === 'custom' ? 'mtd' : period}
                onChange={(e) =>
                  handlePeriodChange(e.target.value as Exclude<CostPeriod, 'custom'>)
                }
              >
                {PERIOD_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <select
                className="account-select"
                aria-label="Group Cost By"
                style={{ minWidth: 135 }}
                value={groupBy}
                onChange={(e) => handleGroupByChange(e.target.value as CostGroupBy)}
              >
                {GROUP_BY_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    By {opt.label}
                  </option>
                ))}
              </select>
            </>
          )}
          <button
            type="button"
            className="btn"
            onClick={loadAll}
            disabled={loadingCost || loadingInvoices}
          >
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {/* Cost Details Tab Panel */}
      <div
        role="tabpanel"
        aria-labelledby={`${idPrefix}-tab-details`}
        hidden={activeTab !== 'details'}
      >
        {costWarning && (
          <div className="banner banner-warning">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <AlertTriangle size={15} color="var(--accent)" />
              <span>
                <strong>Cost Explorer:</strong> {costWarning}
              </span>
            </span>
          </div>
        )}

        {period === 'custom' && customRange && (
          <div className="banner banner-warning" style={{ padding: '8px 14px' }}>
            <span>
              Inspecting invoice billing window{' '}
              <code className="mono">
                {customRange.start} → {customRange.end}
              </code>
              .
            </span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => handlePeriodChange('mtd')}
            >
              Back to MTD
            </button>
          </div>
        )}

        {/* Trend Bar Chart */}
        {costOverview && costOverview.timeSeries.length > 0 && (
          <div className="card trend-card">
            <div className="trend-header">
              <div>
                <strong>
                  {costOverview.granularity === 'MONTHLY'
                    ? 'Monthly Spend Trend'
                    : 'Daily Spend Trend'}
                </strong>
                <span style={{ color: 'var(--text-muted)', fontSize: 12, marginLeft: 8 }}>
                  Unblended Cost ({costOverview.currency}) · {costOverview.startDate} to{' '}
                  {costOverview.endDate}
                </span>
              </div>
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                Cost Explorer API ($0.01/request, global us-east-1)
              </span>
            </div>
            <div className="trend-bars" aria-label="AWS spend trend chart">
              {costOverview.timeSeries.map((pt) => {
                const pct = Math.max(
                  Math.round((Math.abs(pt.amount) / maxBarAmount) * 100),
                  pt.amount > 0 ? 4 : 2
                );
                return (
                  <div
                    key={pt.start}
                    className="trend-col"
                    title={`${pt.label}: ${formatCurrency(pt.amount, pt.currency)}${
                      pt.estimated ? ' (Estimated)' : ''
                    }`}
                  >
                    <span className="trend-amt mono">
                      {costOverview.timeSeries.length <= 14
                        ? formatCurrency(pt.amount, pt.currency)
                        : pt.amount >= 1
                        ? `$${Math.round(pt.amount)}`
                        : ''}
                    </span>
                    <div className="trend-bar-wrap">
                      <div
                        className={`trend-bar ${pt.estimated ? 'estimated' : ''}`}
                        style={{ height: `${pct}%` }}
                      />
                    </div>
                    <span className="trend-lbl">{pt.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Breakdown Table */}
        <div className="card">
          {loadingCost && !costOverview ? (
            <div className="empty-state">Loading AWS Cost Explorer breakdown...</div>
          ) : filteredGroups.length === 0 ? (
            <div className="empty-state">
              <h3>No cost records for this period</h3>
              <p>
                No non-zero charges were returned for{' '}
                {costOverview?.periodLabel || 'the selected period'}.
              </p>
            </div>
          ) : (
            <div
              className="table-wrap"
              tabIndex={0}
              role="region"
              aria-label="AWS Cost Breakdown Table"
            >
              <table>
                <thead>
                  <tr>
                    <th>
                      {groupBy === 'SERVICE'
                        ? 'AWS Service'
                        : groupBy === 'REGION'
                        ? 'AWS Region'
                        : 'Usage Type'}
                    </th>
                    <th style={{ width: 145 }}>Unblended Cost</th>
                    <th style={{ width: 220 }}>Share of Total</th>
                    {groupBy === 'SERVICE' && <th style={{ width: 120 }}>Details</th>}
                  </tr>
                </thead>
                <tbody>
                  {filteredGroups.map((row) => (
                    <tr key={row.name}>
                      <td style={{ fontWeight: 600 }}>{row.name}</td>
                      <td className="mono" style={{ fontWeight: 600 }}>
                        {formatCurrency(row.amount, row.currency)}
                      </td>
                      <td>
                        <div className="share-bar-cell">
                          <div className="share-bar-track" aria-hidden="true">
                            <div
                              className="share-bar-fill"
                              style={{
                                width: `${Math.min(100, Math.max(0, row.sharePercent))}%`,
                              }}
                            />
                          </div>
                          <span className="mono" style={{ minWidth: 46, textAlign: 'right' }}>
                            {row.sharePercent.toFixed(1)}%
                          </span>
                        </div>
                      </td>
                      {groupBy === 'SERVICE' && (
                        <td>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => handleOpenServiceDetail(row.name)}
                          >
                            <Info size={13} /> Usage
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Invoices Tab Panel */}
      <div
        role="tabpanel"
        aria-labelledby={`${idPrefix}-tab-invoices`}
        hidden={activeTab !== 'invoices'}
      >
        {invoicesWarning && (
          <div className="banner banner-warning">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <AlertTriangle size={15} color="var(--accent)" />
              <span>
                <strong>AWS Invoicing:</strong> {invoicesWarning}
              </span>
            </span>
          </div>
        )}

        <div className="card">
          {loadingInvoices && !invoicesOverview ? (
            <div className="empty-state">Loading AWS invoices...</div>
          ) : filteredInvoices.length === 0 ? (
            <div className="empty-state">
              <h3>No AWS invoices found</h3>
              <p>
                Ensure your IAM user has <code className="mono">invoicing:ListInvoiceSummaries</code>{' '}
                and <code className="mono">invoicing:GetInvoicePDF</code> permissions.
              </p>
            </div>
          ) : (
            <div
              className="table-wrap"
              tabIndex={0}
              role="region"
              aria-label="AWS Invoices Table"
            >
              <table>
                <thead>
                  <tr>
                    <th>Billing Period</th>
                    <th>Invoice ID</th>
                    <th>Type</th>
                    <th>Issuer</th>
                    <th>Issued / Due</th>
                    <th>Total (Incl. Tax)</th>
                    <th style={{ width: 200 }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredInvoices.map((inv) => {
                    const primary = getPrimaryInvoiceAmount(inv);
                    const base = inv.baseCurrencyAmount;
                    const showBaseAlso =
                      primary &&
                      base &&
                      primary.currencyCode !== base.currencyCode;
                    return (
                      <tr key={`${inv.invoiceId}-${inv.billingPeriod}`}>
                        <td className="mono" style={{ fontWeight: 600 }}>
                          {inv.billingPeriod}
                        </td>
                        <td className="mono">{inv.invoiceId}</td>
                        <td>
                          <span
                            className={`badge ${
                              inv.invoiceType === 'CREDIT_MEMO' ? 'badge-green' : 'badge-blue'
                            }`}
                          >
                            {inv.invoiceType}
                          </span>
                        </td>
                        <td>
                          <div>{inv.invoicingEntity}</div>
                          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                            {inv.billingEntity} · {inv.billType}
                          </div>
                        </td>
                        <td className="mono" style={{ fontSize: 12 }}>
                          <div>Issued: {formatDate(inv.issuedDate).slice(0, 10)}</div>
                          <div style={{ color: 'var(--text-muted)' }}>
                            Due: {formatDate(inv.dueDate).slice(0, 10)}
                          </div>
                        </td>
                        <td className="mono">
                          <div style={{ fontWeight: 700 }}>
                            {primary
                              ? formatCurrency(primary.totalAmount, primary.currencyCode)
                              : '-'}
                          </div>
                          {showBaseAlso && base && (
                            <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                              Base: {formatCurrency(base.totalAmount, base.currencyCode)}
                            </div>
                          )}
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => setSelectedInvoice(inv)}
                            >
                              <FileText size={13} /> Details
                            </button>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={downloadingId === inv.invoiceId}
                              onClick={() => handleDownloadPdf(inv)}
                            >
                              <Download size={13} />
                              {downloadingId === inv.invoiceId ? 'Saving...' : 'PDF'}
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
      </div>

      {/* Service Usage Drilldown Native Modal Dialog */}
      <dialog
        ref={serviceDialogRef}
        className="native-modal native-modal-wide"
        aria-labelledby={`${idPrefix}-service-dlg-title`}
        onClose={() => {
          setServiceDetail(null);
          setLoadingServiceDetail(false);
        }}
      >
        <div className="modal-header">
          <h3 id={`${idPrefix}-service-dlg-title`}>
            {serviceDetail ? `Usage Details — ${serviceDetail.serviceName}` : 'Loading Usage Details...'}
          </h3>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="Close usage details"
            onClick={() => serviceDialogRef.current?.close()}
          >
            <X size={14} />
          </button>
        </div>
        <div className="modal-body">
          {loadingServiceDetail && !serviceDetail ? (
            <div className="empty-state" style={{ padding: 24 }}>
              Querying Cost Explorer by Usage Type...
            </div>
          ) : serviceDetail ? (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                <span style={{ color: 'var(--text-muted)' }}>
                  Window: <code className="mono">{serviceDetail.startDate}</code> to{' '}
                  <code className="mono">{serviceDetail.endDate}</code>
                </span>
                <strong className="mono">
                  Total: {formatCurrency(serviceDetail.totalCost, serviceDetail.currency)}
                </strong>
              </div>
              <div className="table-wrap" tabIndex={0} role="region" aria-label="Service usage breakdown">
                <table>
                  <thead>
                    <tr>
                      <th>Usage Type</th>
                      <th>Quantity</th>
                      <th>Cost</th>
                      <th>Share</th>
                    </tr>
                  </thead>
                  <tbody>
                    {serviceDetail.items.map((item) => (
                      <tr key={item.usageType}>
                        <td className="mono">{item.usageType}</td>
                        <td className="mono">
                          {item.usageQuantity.toLocaleString('en-US')}{' '}
                          <span style={{ color: 'var(--text-muted)' }}>{item.usageUnit}</span>
                        </td>
                        <td className="mono" style={{ fontWeight: 600 }}>
                          {formatCurrency(item.amount, item.currency)}
                        </td>
                        <td className="mono">{item.sharePercent.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </div>
        <div className="modal-footer">
          <button
            type="button"
            className="btn"
            onClick={() => serviceDialogRef.current?.close()}
          >
            Close
          </button>
        </div>
      </dialog>

      {/* Invoice Details Native Modal Dialog */}
      <dialog
        ref={invoiceDialogRef}
        className="native-modal"
        aria-labelledby={`${idPrefix}-invoice-dlg-title`}
        onClose={() => setSelectedInvoice(null)}
      >
        {selectedInvoice && (() => {
          const primary = getPrimaryInvoiceAmount(selectedInvoice);
          const base = selectedInvoice.baseCurrencyAmount;
          return (
            <>
              <div className="modal-header">
                <h3 id={`${idPrefix}-invoice-dlg-title`}>
                  Invoice #{selectedInvoice.invoiceId} ({selectedInvoice.billingPeriod})
                </h3>
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label="Close invoice details"
                  onClick={() => invoiceDialogRef.current?.close()}
                >
                  <X size={14} />
                </button>
              </div>
              <div className="modal-body">
                <div className="cred-grid" style={{ gridTemplateColumns: '150px 1fr' }}>
                  <span className="cred-label">Invoice ID</span>
                  <span className="cred-val">{selectedInvoice.invoiceId}</span>

                  <span className="cred-label">Billing Period</span>
                  <span className="cred-val">{selectedInvoice.billingPeriod}</span>

                  <span className="cred-label">Issuer</span>
                  <span>{selectedInvoice.invoicingEntity}</span>

                  <span className="cred-label">Issued / Due</span>
                  <span className="cred-val">
                    {formatDate(selectedInvoice.issuedDate).slice(0, 10)} · Due{' '}
                    {formatDate(selectedInvoice.dueDate).slice(0, 10)}
                  </span>

                  {primary && (
                    <>
                      <span className="cred-label">Subtotal</span>
                      <span className="cred-val">
                        {formatCurrency(primary.subTotalAmount, primary.currencyCode)}
                      </span>

                      <span className="cred-label">Discounts</span>
                      <span className="cred-val">
                        {formatCurrency(primary.discountAmount, primary.currencyCode)}
                      </span>

                      <span className="cred-label">Taxes</span>
                      <span className="cred-val">
                        {formatCurrency(primary.taxAmount, primary.currencyCode)}
                      </span>

                      <span className="cred-label">Total Due</span>
                      <span className="cred-val" style={{ fontWeight: 700, color: 'var(--accent)' }}>
                        {formatCurrency(primary.totalAmount, primary.currencyCode)}
                      </span>
                    </>
                  )}

                  {primary?.exchangeRate && (
                    <>
                      <span className="cred-label">Exchange Rate</span>
                      <span className="cred-val">
                        1 {primary.exchangeSourceCurrency} = {primary.exchangeRate}{' '}
                        {primary.exchangeTargetCurrency}
                        {base
                          ? ` (Base: ${formatCurrency(base.totalAmount, base.currencyCode)})`
                          : ''}
                      </span>
                    </>
                  )}

                  {selectedInvoice.purchaseOrderNumber && (
                    <>
                      <span className="cred-label">Purchase Order</span>
                      <span className="cred-val">{selectedInvoice.purchaseOrderNumber}</span>
                    </>
                  )}
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn"
                  onClick={() => handleInspectInvoiceMonth(selectedInvoice)}
                >
                  <BarChart3 size={14} /> View Month Cost Breakdown
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={downloadingId === selectedInvoice.invoiceId}
                  onClick={() => handleDownloadPdf(selectedInvoice)}
                >
                  <Download size={14} /> Download PDF
                </button>
              </div>
            </>
          );
        })()}
      </dialog>
    </div>
  );
};
