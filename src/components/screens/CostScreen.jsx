import React from 'react';
import { Box, Text, useInput } from 'ink';
import TextInput from 'ink-text-input';

const formatCurrency = (amount, currency = 'USD') => {
  if (amount === null || amount === undefined || amount === '') return '-';
  const num = typeof amount === 'string' ? Number.parseFloat(amount) : amount;
  if (Number.isNaN(num)) return String(amount);
  const code = String(currency || 'USD').toUpperCase();
  const prefix = code === 'USD' ? '$' : code === 'EUR' ? '€' : code === 'GBP' ? '£' : `${code} `;
  const sign = num < 0 ? '-' : '';
  return `${sign}${prefix}${Math.abs(num).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

const renderShareBar = (sharePercent, width = 14) => {
  const clamped = Math.max(0, Math.min(100, Number(sharePercent) || 0));
  const filled = Math.round((clamped / 100) * width);
  return `${'█'.repeat(filled)}${'░'.repeat(Math.max(0, width - filled))}`;
};

const ServiceDetailModal = ({ detail, onClose }) => {
  useInput((input, key) => {
    if (key.escape || key.return || input === 'q') {
      onClose?.();
    }
  });

  if (!detail) return null;

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="cyan" padding={1}>
      <Text bold color="cyan">
        Usage Details — {detail.serviceName} ({detail.startDate} → {detail.endDate})
      </Text>
      <Box marginTop={1}>
        <Text>
          Total: <Text bold color="yellow">{formatCurrency(detail.totalCost, detail.currency)}</Text>
        </Text>
      </Box>
      <Box flexDirection="column" marginTop={1}>
        {(detail.items || []).slice(0, 14).map((item) => (
          <Box key={item.usageType} justifyContent="space-between">
            <Text>{item.usageType.slice(0, 44).padEnd(46)}</Text>
            <Text dimColor>
              {`${item.usageQuantity} ${item.usageUnit || ''}`.trim().slice(0, 18).padEnd(20)}
            </Text>
            <Text bold color="yellow">
              {formatCurrency(item.amount, item.currency).padStart(10)}
            </Text>
            <Text dimColor>{`${item.sharePercent.toFixed(1)}%`.padStart(7)}</Text>
          </Box>
        ))}
      </Box>
      <Box marginTop={1}>
        <Text dimColor>Press Enter or Esc to close usage details</Text>
      </Box>
    </Box>
  );
};

const DownloadInvoiceForm = ({ invoice, pathInput, setPathInput, onSubmit, onCancel }) => {
  useInput((input, key) => {
    if (key.escape) {
      onCancel?.();
    }
  });

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="cyan" padding={1}>
      <Text bold color="cyan">
        Download Invoice PDF — #{invoice?.invoiceId} ({invoice?.billingPeriod})
      </Text>
      <Box marginTop={1}>
        <Text color="cyan">Destination Path: </Text>
        <TextInput
          value={pathInput || ''}
          placeholder="./aws-invoice.pdf"
          focus
          showCursor
          onChange={(val) => setPathInput?.(val)}
          onSubmit={onSubmit}
        />
      </Box>
      <Box marginTop={1}>
        <Text dimColor>Press Enter to download invoice PDF, or Esc to cancel</Text>
      </Box>
    </Box>
  );
};

const CostScreen = ({
  selectedAccount,
  costTab = 'details',
  costPeriod = 'mtd',
  costGroupBy = 'SERVICE',
  costOverview = null,
  invoicesOverview = null,
  costWarning = null,
  invoicesWarning = null,
  selectedCostIndex = 0,
  costServiceDetail = null,
  closeCostServiceDetail,
  showInvoiceDownloadForm = false,
  invoiceDownloadTarget = null,
  invoiceDownloadPath = '',
  setInvoiceDownloadPath,
  submitInvoiceDownload,
  cancelInvoiceDownload,
  loading = false,
  statusMessage = null,
}) => {
  if (costServiceDetail) {
    return <ServiceDetailModal detail={costServiceDetail} onClose={closeCostServiceDetail} />;
  }

  if (showInvoiceDownloadForm && invoiceDownloadTarget) {
    return (
      <DownloadInvoiceForm
        invoice={invoiceDownloadTarget}
        pathInput={invoiceDownloadPath}
        setPathInput={setInvoiceDownloadPath}
        onSubmit={submitInvoiceDownload}
        onCancel={cancelInvoiceDownload}
      />
    );
  }

  const groups = costOverview?.groups || [];
  const invoices = invoicesOverview?.invoices || [];
  const latestInvoice = invoices[0] || null;
  const latestAmt =
    latestInvoice?.paymentCurrencyAmount ||
    latestInvoice?.baseCurrencyAmount ||
    latestInvoice?.taxCurrencyAmount ||
    null;

  return (
    <Box flexDirection="column">
      {/* Header & KPI Banner */}
      <Box flexDirection="column" borderStyle="round" borderColor="blue" paddingX={1} marginBottom={1}>
        <Text>
          <Text bold color="cyan">Account: </Text>
          <Text>{selectedAccount?.profile}</Text>
          {costOverview?.accountId ? <Text dimColor> ({costOverview.accountId})</Text> : null}
          <Text dimColor> · </Text>
          <Text bold color={costTab === 'details' ? 'yellow' : 'gray'}>
            [1] Cost Details ({groups.length})
          </Text>
          <Text dimColor> | </Text>
          <Text bold color={costTab === 'invoices' ? 'yellow' : 'gray'}>
            [2] Invoices ({invoices.length})
          </Text>
        </Text>
        <Text>
          <Text color="cyan">Total ({costOverview?.periodLabel || costPeriod}): </Text>
          <Text bold color="yellow">
            {costOverview ? formatCurrency(costOverview.totalCost, costOverview.currency) : '-'}
          </Text>
          <Text dimColor>  |  </Text>
          <Text color="cyan">Forecast: </Text>
          <Text bold color="green">
            {costOverview?.forecastedMonthEnd !== null && costOverview?.forecastedMonthEnd !== undefined
              ? formatCurrency(costOverview.forecastedMonthEnd, costOverview.currency)
              : '-'}
          </Text>
          <Text dimColor>  |  </Text>
          <Text color="cyan">Prev Month: </Text>
          <Text>
            {costOverview?.previousMonthCost !== null && costOverview?.previousMonthCost !== undefined
              ? formatCurrency(costOverview.previousMonthCost, costOverview.currency)
              : '-'}
          </Text>
          {costOverview?.momChangePercent !== null && costOverview?.momChangePercent !== undefined && (
            <Text color={costOverview.momChangePercent > 0 ? 'red' : 'green'}>
              {' '}
              ({costOverview.momChangePercent > 0 ? '+' : ''}
              {costOverview.momChangePercent.toFixed(1)}% MoM)
            </Text>
          )}
        </Text>
        <Text>
          <Text color="cyan">Latest Invoice: </Text>
          {latestInvoice && latestAmt ? (
            <Text>
              <Text bold color="green">
                {formatCurrency(latestAmt.totalAmount, latestAmt.currencyCode)}
              </Text>
              <Text dimColor>
                {' '}
                ({latestInvoice.billingPeriod} · #{latestInvoice.invoiceId} · {latestInvoice.invoicingEntity})
              </Text>
            </Text>
          ) : (
            <Text dimColor>No invoices loaded</Text>
          )}
        </Text>
      </Box>

      {statusMessage && (
        <Box marginBottom={1}>
          <Text color="green">{statusMessage}</Text>
        </Box>
      )}

      {costTab === 'details' && costWarning && (
        <Box marginBottom={1} borderStyle="round" borderColor="yellow" paddingX={1}>
          <Text color="yellow">Cost Explorer: {costWarning}</Text>
        </Box>
      )}

      {costTab === 'invoices' && invoicesWarning && (
        <Box marginBottom={1} borderStyle="round" borderColor="yellow" paddingX={1}>
          <Text color="yellow">AWS Invoicing: {invoicesWarning}</Text>
        </Box>
      )}

      {costTab === 'details' ? (
        <Box flexDirection="column">
          <Box marginBottom={1}>
            <Text dimColor>
              Period: <Text color="white">{costPeriod}</Text> · Group By:{' '}
              <Text color="white">{costGroupBy}</Text> · Granularity:{' '}
              <Text color="white">{costOverview?.granularity || 'DAILY'}</Text>
            </Text>
          </Box>

          {loading && !costOverview ? (
            <Text dimColor>Loading AWS Cost Explorer details...</Text>
          ) : groups.length === 0 ? (
            <Text dimColor>No cost records returned for the selected period.</Text>
          ) : (
            <Box flexDirection="column">
              <Box>
                <Text bold color="gray">
                  {'  '}
                  {`${costGroupBy === 'SERVICE' ? 'AWS Service' : costGroupBy}`.padEnd(42)}
                  {'Cost'.padStart(12)}
                  {'  Share'.padEnd(24)}
                </Text>
              </Box>
              {groups.slice(0, 14).map((g, idx) => {
                const isSelected = idx === selectedCostIndex;
                return (
                  <Box key={g.name}>
                    <Text color={isSelected ? 'green' : undefined} bold={isSelected}>
                      {isSelected ? '▸ ' : '  '}
                      {g.name.slice(0, 40).padEnd(42)}
                      {formatCurrency(g.amount, g.currency).padStart(12)}
                      {'  '}
                      <Text color="yellow">{renderShareBar(g.sharePercent, 12)}</Text>
                      {` ${g.sharePercent.toFixed(1)}%`}
                    </Text>
                  </Box>
                );
              })}
            </Box>
          )}
        </Box>
      ) : (
        <Box flexDirection="column">
          {loading && !invoicesOverview ? (
            <Text dimColor>Loading AWS invoices...</Text>
          ) : invoices.length === 0 ? (
            <Text dimColor>No AWS invoices found for this account.</Text>
          ) : (
            <Box flexDirection="column">
              <Box>
                <Text bold color="gray">
                  {'  '}
                  {'Period'.padEnd(10)}
                  {'Invoice ID'.padEnd(18)}
                  {'Type'.padEnd(13)}
                  {'Total'.padStart(13)}
                  {'  Issuer'}
                </Text>
              </Box>
              {invoices.slice(0, 14).map((inv, idx) => {
                const isSelected = idx === selectedCostIndex;
                const amt =
                  inv.paymentCurrencyAmount || inv.baseCurrencyAmount || inv.taxCurrencyAmount;
                return (
                  <Box key={`${inv.invoiceId}-${inv.billingPeriod}`}>
                    <Text color={isSelected ? 'green' : undefined} bold={isSelected}>
                      {isSelected ? '▸ ' : '  '}
                      {inv.billingPeriod.padEnd(10)}
                      {inv.invoiceId.slice(0, 16).padEnd(18)}
                      {inv.invoiceType.slice(0, 11).padEnd(13)}
                      {(amt ? formatCurrency(amt.totalAmount, amt.currencyCode) : '-').padStart(13)}
                      {'  '}
                      {inv.invoicingEntity.slice(0, 32)}
                    </Text>
                  </Box>
                );
              })}
            </Box>
          )}
        </Box>
      )}

      <Box marginTop={1}>
        <Text dimColor>
          {costTab === 'details'
            ? '↑/↓ navigate · Tab switch Details/Invoices · p cycle period · g cycle group · Enter usage drilldown · r refresh · Esc back'
            : '↑/↓ navigate · Tab switch Details/Invoices · d download PDF · Enter view month costs · r refresh · Esc back'}
        </Text>
      </Box>
    </Box>
  );
};

export default CostScreen;
