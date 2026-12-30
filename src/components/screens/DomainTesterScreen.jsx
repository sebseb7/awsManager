import React, { useState } from 'react';
import { Box, Text, useInput } from 'ink';
import TextInput from 'ink-text-input';

const formatPrice = (amount, currency = 'USD') => {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return '-';
  const code = String(currency || 'USD').toUpperCase();
  const prefix = code === 'USD' ? '$' : `${code} `;
  return `${prefix}${Number(amount).toFixed(2)}`;
};

const DomainSearchForm = ({ queryInput, setQueryInput, onSubmit, onCancel }) => {
  useInput((input, key) => {
    if (key.escape) {
      onCancel?.();
    }
  });

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="cyan" padding={1}>
      <Text bold color="cyan">
        Test Domain Availability &amp; Route 53 Pricing
      </Text>
      <Box marginTop={1}>
        <Text dimColor>
          Enter a full domain (e.g. mybrand.dev) or a bare keyword (e.g. mybrand) to test across
          popular TLDs.
        </Text>
      </Box>
      <Box marginTop={1}>
        <Text color="cyan">Domain / Keyword: </Text>
        <TextInput
          value={queryInput || ''}
          placeholder="mybrand.dev or mybrand"
          focus
          showCursor
          onChange={(val) => setQueryInput?.(val)}
          onSubmit={onSubmit}
        />
      </Box>
      <Box marginTop={1}>
        <Text dimColor>Press Enter to check availability &amp; prices, or Esc to cancel</Text>
      </Box>
    </Box>
  );
};

const BUY_FIELDS = [
  { key: 'durationInYears', label: 'Duration (1-10 yrs)', placeholder: '1' },
  { key: 'firstName', label: 'First Name *', placeholder: 'Ada' },
  { key: 'lastName', label: 'Last Name *', placeholder: 'Lovelace' },
  { key: 'email', label: 'Email *', placeholder: 'ada@example.com' },
  { key: 'phoneNumber', label: 'Phone (+cc.number) *', placeholder: '+49.30123456' },
  { key: 'addressLine1', label: 'Street Address *', placeholder: '123 Main St' },
  { key: 'city', label: 'City *', placeholder: 'Berlin' },
  { key: 'zipCode', label: 'Postal / ZIP *', placeholder: '10115' },
  { key: 'countryCode', label: 'Country ISO-2 *', placeholder: 'DE' },
];

const BuyDomainForm = ({
  buyTarget,
  formData,
  setFormData,
  ownedDomains = [],
  onPrefillFromOwned,
  onSubmit,
  onCancel,
}) => {
  const [step, setStep] = useState(0);
  const [confirming, setConfirming] = useState(false);

  const years = Math.max(1, Math.min(10, Number.parseInt(String(formData?.durationInYears || '1'), 10) || 1));
  const estTotal =
    buyTarget?.registrationPrice !== null && buyTarget?.registrationPrice !== undefined
      ? buyTarget.registrationPrice * years
      : null;

  useInput((input, key) => {
    if (key.escape) {
      if (confirming) {
        setConfirming(false);
      } else {
        onCancel?.();
      }
      return;
    }
    if (confirming) {
      if (input === 'y' || input === 'Y') {
        onSubmit?.();
      } else if (input === 'n' || input === 'N') {
        setConfirming(false);
      }
      return;
    }
    if (key.tab) {
      setStep((prev) => (prev + 1) % BUY_FIELDS.length);
      return;
    }
    if (key.ctrl && input === 'p' && ownedDomains.length > 0) {
      onPrefillFromOwned?.(ownedDomains[0].domainName);
    }
  });

  if (confirming) {
    return (
      <Box flexDirection="column" borderStyle="round" borderColor="yellow" padding={1}>
        <Text bold color="yellow">
          Confirm Real AWS Domain Purchase — {buyTarget.domainName}
        </Text>
        <Box marginTop={1} flexDirection="column">
          <Text>
            Domain: <Text bold color="green">{buyTarget.domainName}</Text> ({years} yr
            {years === 1 ? '' : 's'})
          </Text>
          <Text>
            Estimated Charge:{' '}
            <Text bold color="yellow">
              {estTotal !== null
                ? `${formatPrice(estTotal, buyTarget.currency)} ${buyTarget.currency}`
                : 'Standard Route 53 TLD rate'}
            </Text>
            <Text dimColor> (+ $0.50/mo Route 53 hosted zone)</Text>
          </Text>
          <Text>
            Registrant: {formData.firstName} {formData.lastName} ({formData.email},{' '}
            {formData.phoneNumber})
          </Text>
          <Text dimColor>
            Auto-Renew: ON · WHOIS Privacy Protection: ON · Non-refundable AWS billing
          </Text>
        </Box>
        <Box marginTop={1}>
          <Text color="yellow" bold>
            Press &apos;y&apos; to register and bill AWS account, or &apos;n&apos;/Esc to go back
          </Text>
        </Box>
      </Box>
    );
  }

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="green" padding={1}>
      <Text bold color="green">
        Register Domain — {buyTarget?.domainName}{' '}
        {estTotal !== null ? `(${formatPrice(estTotal, buyTarget.currency)} for ${years} yr)` : ''}
      </Text>
      {ownedDomains.length > 0 && (
        <Box marginTop={1}>
          <Text dimColor>
            Tip: Press Ctrl+P to prefill contact details from &quot;{ownedDomains[0].domainName}&quot;
          </Text>
        </Box>
      )}
      <Box flexDirection="column" marginTop={1}>
        {BUY_FIELDS.map((field, idx) => {
          const active = idx === step;
          const val = String(formData?.[field.key] ?? '');
          return (
            <Box key={field.key}>
              <Text color={active ? 'cyan' : 'gray'} bold={active}>
                {active ? '▸ ' : '  '}
                {field.label.padEnd(22)}
              </Text>
              {active ? (
                <TextInput
                  value={val}
                  placeholder={field.placeholder}
                  focus
                  showCursor
                  onChange={(nextVal) =>
                    setFormData?.((prev) => ({
                      ...prev,
                      [field.key]: field.key === 'countryCode' ? nextVal.toUpperCase().slice(0, 2) : nextVal,
                    }))
                  }
                  onSubmit={() => {
                    if (step < BUY_FIELDS.length - 1) {
                      setStep(step + 1);
                    } else {
                      setConfirming(true);
                    }
                  }}
                />
              ) : (
                <Text>{val || <Text dimColor>{field.placeholder}</Text>}</Text>
              )}
            </Box>
          );
        })}
      </Box>
      <Box marginTop={1}>
        <Text dimColor>
          Enter next field (or review &amp; confirm on last field) · Tab cycle fields · Esc cancel
        </Text>
      </Box>
    </Box>
  );
};

const DomainTesterScreen = ({
  selectedAccount,
  domainTab = 'check',
  domainQuery = '',
  setDomainQuery,
  onlyAvailable = false,
  domainCheckResult = null,
  tldPrices = [],
  ownedDomainsOverview = null,
  selectedDomainIndex = 0,
  showDomainSearchForm = false,
  submitDomainSearch,
  cancelDomainSearch,
  buyDomainTarget = null,
  buyDomainFormData = {},
  setBuyDomainFormData,
  prefillBuyContact,
  submitBuyDomain,
  cancelBuyDomain,
  loading = false,
  statusMessage = null,
}) => {
  if (showDomainSearchForm) {
    return (
      <DomainSearchForm
        queryInput={domainQuery}
        setQueryInput={setDomainQuery}
        onSubmit={submitDomainSearch}
        onCancel={cancelDomainSearch}
      />
    );
  }

  if (buyDomainTarget) {
    return (
      <BuyDomainForm
        buyTarget={buyDomainTarget}
        formData={buyDomainFormData}
        setFormData={setBuyDomainFormData}
        ownedDomains={ownedDomainsOverview?.domains || []}
        onPrefillFromOwned={prefillBuyContact}
        onSubmit={submitBuyDomain}
        onCancel={cancelBuyDomain}
      />
    );
  }

  const checkRows = domainCheckResult
    ? [
        {
          domainName: domainCheckResult.domainName,
          tld: domainCheckResult.tld,
          availability: domainCheckResult.availability,
          available: domainCheckResult.available,
          registrationPrice: domainCheckResult.price?.registrationPrice ?? null,
          renewalPrice: domainCheckResult.price?.renewalPrice ?? null,
          currency: domainCheckResult.price?.currency || 'USD',
          priceType: domainCheckResult.price?.priceType || 'STANDARD',
          isPrimary: true,
        },
        ...(domainCheckResult.suggestions || []),
      ]
    : [];

  const ownedDomains = ownedDomainsOverview?.domains || [];
  const operations = ownedDomainsOverview?.operations || [];

  return (
    <Box flexDirection="column">
      {/* Header Banner */}
      <Box flexDirection="column" borderStyle="round" borderColor="blue" paddingX={1} marginBottom={1}>
        <Text>
          <Text bold color="cyan">Account: </Text>
          <Text>{selectedAccount?.profile} (us-east-1)</Text>
          <Text dimColor> · </Text>
          <Text bold color={domainTab === 'check' ? 'yellow' : 'gray'}>
            [1] Check &amp; Buy
          </Text>
          <Text dimColor> | </Text>
          <Text bold color={domainTab === 'pricing' ? 'yellow' : 'gray'}>
            [2] TLD Pricing ({tldPrices.length})
          </Text>
          <Text dimColor> | </Text>
          <Text bold color={domainTab === 'owned' ? 'yellow' : 'gray'}>
            [3] My Domains ({ownedDomains.length})
          </Text>
        </Text>
        {domainCheckResult && (
          <Text>
            <Text color="cyan">Last Check: </Text>
            <Text bold>{domainCheckResult.domainName}</Text>
            {' '}
            <Text color={domainCheckResult.available ? 'green' : 'red'} bold>
              [{domainCheckResult.availability}]
            </Text>
            {domainCheckResult.price && (
              <Text>
                {' '}· Reg:{' '}
                <Text color="green" bold>
                  {formatPrice(domainCheckResult.price.registrationPrice, domainCheckResult.price.currency)}/yr
                </Text>
                {' '}· Renew:{' '}
                <Text>
                  {formatPrice(domainCheckResult.price.renewalPrice, domainCheckResult.price.currency)}/yr
                </Text>
                {' '}· Transfer:{' '}
                <Text>
                  {formatPrice(domainCheckResult.price.transferPrice, domainCheckResult.price.currency)}
                </Text>
              </Text>
            )}
          </Text>
        )}
      </Box>

      {statusMessage && (
        <Box marginBottom={1}>
          <Text color="green">{statusMessage}</Text>
        </Box>
      )}

      {domainTab === 'check' && (
        <Box flexDirection="column">
          {loading && !domainCheckResult ? (
            <Text dimColor>Checking Route 53 Domains availability &amp; pricing...</Text>
          ) : checkRows.length === 0 ? (
            <Box marginY={1} flexDirection="column">
              <Text>Press &apos;s&apos; (or &apos;/&apos;) to test a domain name or keyword.</Text>
              <Text dimColor>
                Only Available Filter: {onlyAvailable ? 'ON' : 'OFF'} (toggle with &apos;o&apos;)
              </Text>
            </Box>
          ) : (
            <Box flexDirection="column">
              <Box>
                <Text bold color="gray">
                  {'  '}
                  {'Domain Name'.padEnd(32)}
                  {'Status'.padEnd(18)}
                  {'Register/yr'.padStart(13)}
                  {'Renew/yr'.padStart(12)}
                </Text>
              </Box>
              {checkRows.slice(0, 14).map((row, idx) => {
                const isSelected = idx === selectedDomainIndex;
                return (
                  <Box key={row.domainName}>
                    <Text color={isSelected ? 'green' : undefined} bold={isSelected}>
                      {isSelected ? '▸ ' : '  '}
                      {`${row.domainName}${row.isPrimary ? ' *' : ''}`.slice(0, 30).padEnd(32)}
                    </Text>
                    <Text color={row.available ? 'green' : 'red'} bold={row.available}>
                      {row.availability.slice(0, 16).padEnd(18)}
                    </Text>
                    <Text color={row.available ? 'yellow' : undefined}>
                      {formatPrice(row.registrationPrice, row.currency).padStart(13)}
                    </Text>
                    <Text dimColor>{formatPrice(row.renewalPrice, row.currency).padStart(12)}</Text>
                  </Box>
                );
              })}
            </Box>
          )}
        </Box>
      )}

      {domainTab === 'pricing' && (
        <Box flexDirection="column">
          {loading && tldPrices.length === 0 ? (
            <Text dimColor>Loading Route 53 TLD price catalog...</Text>
          ) : (
            <Box flexDirection="column">
              <Box>
                <Text bold color="gray">
                  {'  '}
                  {'TLD'.padEnd(14)}
                  {'Register'.padStart(12)}
                  {'Renew'.padStart(12)}
                  {'Transfer'.padStart(12)}
                  {'Restore'.padStart(12)}
                </Text>
              </Box>
              {tldPrices
                .slice(Math.max(0, selectedDomainIndex - 6), Math.max(0, selectedDomainIndex - 6) + 14)
                .map((p, relIdx) => {
                  const actualIdx = Math.max(0, selectedDomainIndex - 6) + relIdx;
                  const isSelected = actualIdx === selectedDomainIndex;
                  return (
                    <Box key={p.tld}>
                      <Text color={isSelected ? 'green' : undefined} bold={isSelected}>
                        {isSelected ? '▸ ' : '  '}
                        {`.${p.tld}`.padEnd(14)}
                        {formatPrice(p.registrationPrice, p.currency).padStart(12)}
                        {formatPrice(p.renewalPrice, p.currency).padStart(12)}
                        {formatPrice(p.transferPrice, p.currency).padStart(12)}
                        {formatPrice(p.restorationPrice, p.currency).padStart(12)}
                      </Text>
                    </Box>
                  );
                })}
            </Box>
          )}
        </Box>
      )}

      {domainTab === 'owned' && (
        <Box flexDirection="column">
          {loading && !ownedDomainsOverview ? (
            <Text dimColor>Loading registered Route 53 domains...</Text>
          ) : ownedDomains.length === 0 ? (
            <Text dimColor>No registered domains found in this AWS account.</Text>
          ) : (
            <Box flexDirection="column">
              <Box>
                <Text bold color="gray">
                  {'  '}
                  {'Domain Name'.padEnd(32)}
                  {'Auto-Renew'.padEnd(13)}
                  {'Lock'.padEnd(11)}
                  {'Expiry'}
                </Text>
              </Box>
              {ownedDomains.slice(0, 10).map((d, idx) => {
                const isSelected = idx === selectedDomainIndex;
                return (
                  <Box key={d.domainName}>
                    <Text color={isSelected ? 'green' : undefined} bold={isSelected}>
                      {isSelected ? '▸ ' : '  '}
                      {d.domainName.padEnd(32)}
                      {(d.autoRenew ? 'ON' : 'OFF').padEnd(13)}
                      {(d.transferLock ? 'LOCKED' : 'OPEN').padEnd(11)}
                      {String(d.expiry || '-').slice(0, 10)}
                    </Text>
                  </Box>
                );
              })}
              {operations.length > 0 && (
                <Box flexDirection="column" marginTop={1}>
                  <Text bold color="cyan">
                    Recent Registrar Operations:
                  </Text>
                  {operations.slice(0, 4).map((op) => (
                    <Text key={op.operationId} dimColor>
                      {'  '}
                      {op.domainName} · {op.operationType} · [{op.status}] ({op.operationId})
                    </Text>
                  ))}
                </Box>
              )}
            </Box>
          )}
        </Box>
      )}

      <Box marginTop={1}>
        <Text dimColor>
          {domainTab === 'check'
            ? 's search domain · b buy selected available · o toggle only-available · ↑/↓ navigate · Tab switch tab · Esc back'
            : domainTab === 'pricing'
              ? '↑/↓ scroll TLDs · s search domain · Tab switch tab · Esc back'
              : '↑/↓ navigate · r refresh · Tab switch tab · Esc back'}
        </Text>
      </Box>
    </Box>
  );
};

export default DomainTesterScreen;
