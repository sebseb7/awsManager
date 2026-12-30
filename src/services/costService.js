import { mkdir, writeFile } from 'fs/promises';
import { dirname } from 'path';
import {
  CostExplorerClient,
  GetCostAndUsageCommand,
  GetCostForecastCommand,
} from '@aws-sdk/client-cost-explorer';
import {
  InvoicingClient,
  ListInvoiceSummariesCommand,
  GetInvoicePDFCommand,
} from '@aws-sdk/client-invoicing';
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { fromIni } from '@aws-sdk/credential-provider-ini';

const MONTH_ABBR = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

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

const createCostExplorerClient = (account) =>
  new CostExplorerClient({
    region: 'us-east-1',
    credentials: buildAccountCredentials(account),
  });

const createInvoicingClient = (account) =>
  new InvoicingClient({
    region: 'us-east-1',
    credentials: buildAccountCredentials(account),
  });

const createStsClient = (account) =>
  new STSClient({
    region: 'us-east-1',
    credentials: buildAccountCredentials(account),
  });

const pad2 = (n) => String(n).padStart(2, '0');

export const formatYmd = (year, month, day) => `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;

export const parseYmd = (raw) => {
  const trimmed = String(raw || '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid date "${trimmed}". Expected YYYY-MM-DD.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw new Error(`Out-of-range date "${trimmed}".`);
  }
  return { year, month, day };
};

const addMonthsFirstDay = (year, month, deltaMonths) => {
  const d = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: 1 };
};

const addDaysYmd = (year, month, day, deltaDays) => {
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
};

export const resolvePeriodRange = (period = 'mtd', customStart = null, customEnd = null, now = new Date()) => {
  const ty = now.getUTCFullYear();
  const tm = now.getUTCMonth() + 1;
  const td = now.getUTCDate();
  const tomorrow = addDaysYmd(ty, tm, td, 1);
  const tomorrowStr = formatYmd(tomorrow.year, tomorrow.month, tomorrow.day);
  const curMonthStart = formatYmd(ty, tm, 1);

  const norm = String(period || 'mtd').trim().toLowerCase();
  if (!norm || norm === 'mtd') {
    const mon = MONTH_ABBR[tm - 1] || 'Jan';
    return {
      period: 'mtd',
      startDate: curMonthStart,
      endDate: tomorrowStr,
      granularity: 'DAILY',
      label: `${mon} 1 – ${mon} ${td}, ${ty} (MTD)`,
    };
  }
  if (norm === 'last-month') {
    const prev = addMonthsFirstDay(ty, tm, -1);
    const mon = MONTH_ABBR[prev.month - 1] || 'Jan';
    return {
      period: 'last-month',
      startDate: formatYmd(prev.year, prev.month, 1),
      endDate: curMonthStart,
      granularity: 'DAILY',
      label: `${mon} ${prev.year} (Full Month)`,
    };
  }
  if (norm === '3m') {
    const start = addMonthsFirstDay(ty, tm, -2);
    return {
      period: '3m',
      startDate: formatYmd(start.year, start.month, 1),
      endDate: tomorrowStr,
      granularity: 'MONTHLY',
      label: 'Last 3 Months',
    };
  }
  if (norm === '6m') {
    const start = addMonthsFirstDay(ty, tm, -5);
    return {
      period: '6m',
      startDate: formatYmd(start.year, start.month, 1),
      endDate: tomorrowStr,
      granularity: 'MONTHLY',
      label: 'Last 6 Months',
    };
  }
  if (norm === '12m') {
    const start = addMonthsFirstDay(ty, tm, -11);
    return {
      period: '12m',
      startDate: formatYmd(start.year, start.month, 1),
      endDate: tomorrowStr,
      granularity: 'MONTHLY',
      label: 'Last 12 Months',
    };
  }
  if (norm === 'custom') {
    if (!customStart || !customEnd) {
      throw new Error('Custom period requires startDate and endDate (YYYY-MM-DD).');
    }
    const s = parseYmd(customStart);
    const e = parseYmd(customEnd);
    const sMs = Date.UTC(s.year, s.month - 1, s.day);
    const eMs = Date.UTC(e.year, e.month - 1, e.day);
    if (sMs >= eMs) {
      throw new Error('Start date must be earlier than end date.');
    }
    const spanDays = Math.round((eMs - sMs) / 86400000);
    const sFmt = formatYmd(s.year, s.month, s.day);
    const eFmt = formatYmd(e.year, e.month, e.day);
    return {
      period: 'custom',
      startDate: sFmt,
      endDate: eFmt,
      granularity: spanDays <= 45 ? 'DAILY' : 'MONTHLY',
      label: `${sFmt} to ${eFmt}`,
    };
  }
  throw new Error(`Unsupported cost period "${period}". Use mtd, last-month, 3m, 6m, 12m, or custom.`);
};

export const normalizeGroupBy = (raw = 'SERVICE') => {
  const norm = String(raw || 'SERVICE').trim().toUpperCase();
  if (norm === 'SERVICE' || norm === 'REGION' || norm === 'USAGE_TYPE') {
    return norm;
  }
  throw new Error(`Unsupported groupBy dimension "${raw}". Use SERVICE, REGION, or USAGE_TYPE.`);
};

const round2 = (val) => Math.round(Number(val || 0) * 100) / 100;

const formatTimePointLabel = (start, granularity) => {
  try {
    const { year, month, day } = parseYmd(start);
    const mon = MONTH_ABBR[month - 1] || 'Jan';
    return granularity === 'MONTHLY' ? `${mon} ${year}` : `${mon} ${pad2(day)}`;
  } catch {
    return start;
  }
};

const resolveAccountId = async (account) => {
  const sts = createStsClient(account);
  const resp = await sts.send(new GetCallerIdentityCommand({}));
  if (!resp?.Account) {
    throw new Error('STS GetCallerIdentity returned no Account ID.');
  }
  return resp.Account;
};

export const loadCostOverview = async (
  account,
  { period = 'mtd', groupBy = 'SERVICE', customStart = null, customEnd = null } = {}
) => {
  const now = new Date();
  const resolved = resolvePeriodRange(period, customStart, customEnd, now);
  const groupKey = normalizeGroupBy(groupBy);
  const ce = createCostExplorerClient(account);

  let accountId = '';
  try {
    accountId = await resolveAccountId(account);
  } catch {
    // non-fatal for Cost Explorer
  }

  const groupTotals = new Map();
  const timeSeriesMap = new Map();
  let currency = 'USD';
  let nextToken;

  do {
    const resp = await ce.send(
      new GetCostAndUsageCommand({
        TimePeriod: { Start: resolved.startDate, End: resolved.endDate },
        Granularity: resolved.granularity,
        Metrics: ['UnblendedCost'],
        GroupBy: [{ Type: 'DIMENSION', Key: groupKey }],
        ...(nextToken ? { NextPageToken: nextToken } : {}),
      })
    );

    for (const rbt of resp.ResultsByTime || []) {
      const start = rbt.TimePeriod?.Start || '';
      const end = rbt.TimePeriod?.End || '';
      const estimated = Boolean(rbt.Estimated);
      let bucketTotal = 0;

      if ((rbt.Groups || []).length > 0) {
        for (const g of rbt.Groups) {
          const name = g.Keys?.[0] || 'Other';
          const mv = g.Metrics?.UnblendedCost;
          const amt = Number.parseFloat(mv?.Amount || '0') || 0;
          if (mv?.Unit) currency = mv.Unit;
          bucketTotal += amt;
          groupTotals.set(name, (groupTotals.get(name) || 0) + amt);
        }
      } else if (rbt.Total?.UnblendedCost) {
        const mv = rbt.Total.UnblendedCost;
        bucketTotal = Number.parseFloat(mv.Amount || '0') || 0;
        if (mv.Unit) currency = mv.Unit;
      }

      const prevPt = timeSeriesMap.get(start);
      if (prevPt) {
        prevPt.amount = round2(prevPt.amount + bucketTotal);
        prevPt.estimated = prevPt.estimated || estimated;
      } else {
        timeSeriesMap.set(start, {
          start,
          end,
          label: formatTimePointLabel(start, resolved.granularity),
          amount: round2(bucketTotal),
          currency,
          estimated,
        });
      }
    }

    nextToken = resp.NextPageToken;
  } while (nextToken);

  const timeSeries = Array.from(timeSeriesMap.values()).sort((a, b) =>
    a.start.localeCompare(b.start)
  );
  const totalCost = round2(Array.from(groupTotals.values()).reduce((sum, v) => sum + v, 0));
  const denom = Math.max(Math.abs(totalCost), 0.000001);

  const groups = Array.from(groupTotals.entries())
    .filter(([, amt]) => Math.abs(amt) >= 0.0005)
    .map(([name, amt]) => ({
      name,
      amount: round2(amt),
      currency,
      sharePercent: totalCost > 0 ? Math.round((amt / denom) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));

  const ty = now.getUTCFullYear();
  const tm = now.getUTCMonth() + 1;
  const td = now.getUTCDate();
  const curPrefix = `${ty}-${pad2(tm)}`;
  const prevMonth = addMonthsFirstDay(ty, tm, -1);
  const prevPrefix = `${prevMonth.year}-${pad2(prevMonth.month)}`;

  let mtdCost = null;
  let previousMonthCost = null;

  if (resolved.period === 'mtd') {
    mtdCost = totalCost;
    try {
      const prevResp = await ce.send(
        new GetCostAndUsageCommand({
          TimePeriod: {
            Start: formatYmd(prevMonth.year, prevMonth.month, 1),
            End: formatYmd(ty, tm, 1),
          },
          Granularity: 'MONTHLY',
          Metrics: ['UnblendedCost'],
        })
      );
      const prevSum = (prevResp.ResultsByTime || []).reduce(
        (acc, r) => acc + (Number.parseFloat(r.Total?.UnblendedCost?.Amount || '0') || 0),
        0
      );
      previousMonthCost = round2(prevSum);
    } catch {
      // ignore comparison error
    }
  } else if (resolved.granularity === 'MONTHLY') {
    const curPt = timeSeries.find((pt) => pt.start.startsWith(curPrefix));
    const prevPt = timeSeries.find((pt) => pt.start.startsWith(prevPrefix));
    if (curPt) mtdCost = curPt.amount;
    if (prevPt) previousMonthCost = prevPt.amount;
  } else if (resolved.period === 'last-month') {
    previousMonthCost = totalCost;
  }

  let forecastedMonthEnd = null;
  let forecastLowerBound = null;
  let forecastUpperBound = null;
  let forecastNote = null;

  if (mtdCost !== null) {
    const tomorrow = addDaysYmd(ty, tm, td, 1);
    const nextMonth = addMonthsFirstDay(ty, tm, 1);
    const tomMs = Date.UTC(tomorrow.year, tomorrow.month - 1, tomorrow.day);
    const nmMs = Date.UTC(nextMonth.year, nextMonth.month - 1, nextMonth.day);

    if (tomMs >= nmMs) {
      forecastedMonthEnd = mtdCost;
      forecastNote = 'Final day of billing month — forecast matches current MTD spend.';
    } else {
      try {
        const fcResp = await ce.send(
          new GetCostForecastCommand({
            TimePeriod: {
              Start: formatYmd(tomorrow.year, tomorrow.month, tomorrow.day),
              End: formatYmd(nextMonth.year, nextMonth.month, nextMonth.day),
            },
            Metric: 'UNBLENDED_COST',
            Granularity: 'MONTHLY',
            PredictionIntervalLevel: 80,
          })
        );
        const remMean = Number.parseFloat(fcResp.Total?.Amount || '0') || 0;
        forecastedMonthEnd = round2(mtdCost + remMean);
        const firstFc = fcResp.ForecastResultsByTime?.[0];
        if (firstFc?.PredictionIntervalLowerBound) {
          const lb = Number.parseFloat(firstFc.PredictionIntervalLowerBound);
          if (!Number.isNaN(lb)) forecastLowerBound = round2(mtdCost + Math.max(lb, 0));
        }
        if (firstFc?.PredictionIntervalUpperBound) {
          const ub = Number.parseFloat(firstFc.PredictionIntervalUpperBound);
          if (!Number.isNaN(ub)) forecastUpperBound = round2(mtdCost + Math.max(ub, 0));
        }
      } catch (err) {
        forecastNote = `Forecast unavailable: ${err.message}`;
      }
    }
  }

  const compareBase = forecastedMonthEnd ?? mtdCost;
  const momChangePercent =
    compareBase !== null && previousMonthCost !== null && previousMonthCost > 0.005
      ? Math.round(((compareBase - previousMonthCost) / previousMonthCost) * 1000) / 10
      : null;

  return {
    accountId,
    period: resolved.period,
    periodLabel: resolved.label,
    startDate: resolved.startDate,
    endDate: resolved.endDate,
    granularity: resolved.granularity,
    groupBy: groupKey,
    currency,
    totalCost,
    mtdCost,
    previousMonthCost,
    momChangePercent,
    forecastedMonthEnd,
    forecastLowerBound,
    forecastUpperBound,
    forecastNote,
    groups,
    timeSeries,
  };
};

export const loadServiceCostDetails = async (account, serviceName, startDate, endDate) => {
  const cleanService = String(serviceName || '').trim();
  if (!cleanService) throw new Error('Service name is required.');
  parseYmd(startDate);
  parseYmd(endDate);

  const ce = createCostExplorerClient(account);
  const usageMap = new Map();
  let currency = 'USD';
  let nextToken;

  do {
    const resp = await ce.send(
      new GetCostAndUsageCommand({
        TimePeriod: { Start: startDate.trim(), End: endDate.trim() },
        Granularity: 'MONTHLY',
        Filter: {
          Dimensions: {
            Key: 'SERVICE',
            Values: [cleanService],
          },
        },
        Metrics: ['UnblendedCost', 'UsageQuantity'],
        GroupBy: [{ Type: 'DIMENSION', Key: 'USAGE_TYPE' }],
        ...(nextToken ? { NextPageToken: nextToken } : {}),
      })
    );

    for (const rbt of resp.ResultsByTime || []) {
      for (const g of rbt.Groups || []) {
        const ut = g.Keys?.[0] || 'Other';
        const costMv = g.Metrics?.UnblendedCost;
        const qtyMv = g.Metrics?.UsageQuantity;
        const amt = Number.parseFloat(costMv?.Amount || '0') || 0;
        const qty = Number.parseFloat(qtyMv?.Amount || '0') || 0;
        const unit = qtyMv?.Unit || '';
        if (costMv?.Unit) currency = costMv.Unit;
        const prev = usageMap.get(ut) || { amount: 0, qty: 0, unit };
        prev.amount += amt;
        prev.qty += qty;
        if (!prev.unit && unit) prev.unit = unit;
        usageMap.set(ut, prev);
      }
    }
    nextToken = resp.NextPageToken;
  } while (nextToken);

  const totalCost = round2(Array.from(usageMap.values()).reduce((s, v) => s + v.amount, 0));
  const denom = Math.max(Math.abs(totalCost), 0.000001);

  const items = Array.from(usageMap.entries())
    .filter(([, v]) => Math.abs(v.amount) >= 0.0005 || Math.abs(v.qty) > 0)
    .map(([usageType, v]) => ({
      usageType,
      amount: round2(v.amount),
      currency,
      usageQuantity: Math.round(v.qty * 1000) / 1000,
      usageUnit: v.unit,
      sharePercent: totalCost > 0 ? Math.round((v.amount / denom) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.amount - a.amount || a.usageType.localeCompare(b.usageType));

  return {
    serviceName: cleanService,
    startDate: startDate.trim(),
    endDate: endDate.trim(),
    totalCost,
    currency,
    items,
  };
};

const mapInvoiceCurrencyAmount = (src) => {
  if (!src) return null;
  const breakdown = src.AmountBreakdown;
  const fx = src.CurrencyExchangeDetails;
  return {
    currencyCode: src.CurrencyCode || 'USD',
    totalAmount: src.TotalAmount || '0.00',
    totalAmountBeforeTax: src.TotalAmountBeforeTax || '0.00',
    subTotalAmount: breakdown?.SubTotalAmount || src.TotalAmountBeforeTax || '0.00',
    taxAmount: breakdown?.Taxes?.TotalAmount || '0.00',
    discountAmount: breakdown?.Discounts?.TotalAmount || '0.00',
    feeAmount: breakdown?.Fees?.TotalAmount || '0.00',
    exchangeRate: fx?.Rate || null,
    exchangeSourceCurrency: fx?.SourceCurrencyCode || null,
    exchangeTargetCurrency: fx?.TargetCurrencyCode || null,
  };
};

export const recentBillingPeriods = (now = new Date(), months = 12) => {
  const ty = now.getUTCFullYear();
  const tm = now.getUTCMonth() + 1;
  const periods = [];
  for (let i = 0; i < months; i += 1) {
    const p = addMonthsFirstDay(ty, tm, -i);
    periods.push({ year: p.year, month: p.month });
  }
  return periods;
};

const fetchInvoicesForBillingPeriod = async (client, accountId, year, month) => {
  const out = [];
  let nextToken;

  for (let page = 0; page < 5; page += 1) {
    let resp;
    try {
      resp = await client.send(
        new ListInvoiceSummariesCommand({
          Selector: { ResourceType: 'ACCOUNT_ID', Value: accountId },
          Filter: { BillingPeriod: { Year: year, Month: month } },
          MaxResults: 100,
          ...(nextToken ? { NextToken: nextToken } : {}),
        })
      );
    } catch (err) {
      const code = String(err?.name || '').toLowerCase();
      const msg = String(err?.message || '').toLowerCase();
      if (code.includes('resourcenotfound') || msg.includes('not found')) {
        return out;
      }
      throw err;
    }

    for (const inv of resp.InvoiceSummaries || []) {
      const by = inv.BillingPeriod?.Year || year;
      const bm = inv.BillingPeriod?.Month || month;
      out.push({
        invoiceId: inv.InvoiceId || '-',
        accountId: inv.AccountId || accountId,
        billingPeriod: by && bm ? `${by}-${pad2(bm)}` : '-',
        billingYear: by,
        billingMonth: bm,
        issuedDate: inv.IssuedDate ? new Date(inv.IssuedDate).toISOString() : '-',
        dueDate: inv.DueDate ? new Date(inv.DueDate).toISOString() : '-',
        invoiceType: inv.InvoiceType || 'INVOICE',
        billType: inv.BillType || 'ANNIVERSARY',
        invoicingEntity: inv.Entity?.InvoicingEntity || 'Amazon Web Services',
        billingEntity: inv.Entity?.BillingEntity || 'AWS',
        purchaseOrderNumber: inv.PurchaseOrderNumber || '',
        baseCurrencyAmount: mapInvoiceCurrencyAmount(inv.BaseCurrencyAmount),
        paymentCurrencyAmount: mapInvoiceCurrencyAmount(inv.PaymentCurrencyAmount),
        taxCurrencyAmount: mapInvoiceCurrencyAmount(inv.TaxCurrencyAmount),
      });
    }

    nextToken = resp.NextToken;
    if (!nextToken) break;
  }

  return out;
};

export const loadInvoices = async (account) => {
  const accountId = await resolveAccountId(account);
  const client = createInvoicingClient(account);
  const periods = recentBillingPeriods(new Date(), 12);
  const invoices = [];
  const seen = new Set();
  let succeeded = 0;
  let firstError = null;

  for (let i = 0; i < periods.length; i += 4) {
    const chunk = periods.slice(i, i + 4);
    const settled = await Promise.allSettled(
      chunk.map((p) => fetchInvoicesForBillingPeriod(client, accountId, p.year, p.month))
    );
    for (const res of settled) {
      if (res.status === 'fulfilled') {
        succeeded += 1;
        for (const inv of res.value) {
          const key = `${inv.invoiceId}|${inv.billingPeriod}`;
          if (!seen.has(key)) {
            seen.add(key);
            invoices.push(inv);
          }
        }
      } else if (!firstError) {
        firstError = res.reason;
      }
    }
  }

  if (succeeded === 0 && firstError) {
    throw firstError;
  }

  invoices.sort(
    (a, b) =>
      b.billingYear - a.billingYear ||
      b.billingMonth - a.billingMonth ||
      b.issuedDate.localeCompare(a.issuedDate) ||
      a.invoiceId.localeCompare(b.invoiceId)
  );

  return { accountId, invoices };
};

export const downloadInvoicePdf = async (account, invoiceId, destinationPath) => {
  const cleanId = String(invoiceId || '').trim();
  if (!cleanId) throw new Error('Invoice ID is required.');
  const cleanDest = String(destinationPath || '').trim();
  if (!cleanDest) throw new Error('Destination path is required.');

  const client = createInvoicingClient(account);
  const resp = await client.send(new GetInvoicePDFCommand({ InvoiceId: cleanId }));
  const url = resp.InvoicePDF?.DocumentUrl;
  if (!url) {
    throw new Error(`AWS returned no downloadable PDF URL for invoice "${cleanId}".`);
  }

  const httpResp = await fetch(url);
  if (!httpResp.ok) {
    throw new Error(`Failed downloading invoice PDF: HTTP ${httpResp.status}`);
  }
  const buf = Buffer.from(await httpResp.arrayBuffer());
  await mkdir(dirname(cleanDest), { recursive: true });
  await writeFile(cleanDest, buf);

  return {
    invoiceId: cleanId,
    savedPath: cleanDest,
    bytesWritten: buf.length,
    supplementalCount: resp.InvoicePDF?.SupplementalDocuments?.length || 0,
  };
};
