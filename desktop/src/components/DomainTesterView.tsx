import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Globe,
  RefreshCw,
  Search,
  ShoppingCart,
  Tag,
  X,
  XCircle,
} from 'lucide-react';
import { api, formatDate } from '../api';
import type {
  AwsProfile,
  DomainCheckResult,
  DomainContact,
  DomainPriceInfo,
  RegisteredDomainsOverview,
} from '../types';

interface Props {
  account: AwsProfile;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

type DomainTab = 'check' | 'pricing' | 'owned';

const QUICK_TLDS = ['.com', '.io', '.ai', '.dev', '.app', '.net', '.org', '.co', '.de', '.eu'];

const COMMON_COUNTRY_CODES = [
  'US',
  'DE',
  'GB',
  'CH',
  'AT',
  'FR',
  'NL',
  'CA',
  'AU',
  'ES',
  'IT',
  'SE',
  'NO',
  'DK',
  'IE',
  'BE',
  'PL',
  'JP',
  'SG',
  'IN',
  'BR',
];

const EMPTY_CONTACT: DomainContact = {
  firstName: '',
  lastName: '',
  contactType: 'PERSON',
  organizationName: '',
  addressLine1: '',
  addressLine2: '',
  city: '',
  state: '',
  countryCode: 'US',
  zipCode: '',
  phoneNumber: '',
  email: '',
};

const formatPrice = (amount: number | null | undefined, currency = 'USD'): string => {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return '—';
  const code = (currency || 'USD').toUpperCase();
  const prefix = code === 'USD' ? '$' : `${code} `;
  return `${prefix}${amount.toFixed(2)}`;
};

interface BuyTarget {
  domainName: string;
  tld: string;
  registrationPrice: number | null;
  renewalPrice: number | null;
  currency: string;
  priceType: string;
}

export const DomainTesterView: React.FC<Props> = ({ account, onError, onSuccess }) => {
  const [activeTab, setActiveTab] = useState<DomainTab>('check');
  const [query, setQuery] = useState('');
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<DomainCheckResult | null>(null);

  const [tldPrices, setTldPrices] = useState<DomainPriceInfo[]>([]);
  const [loadingPrices, setLoadingPrices] = useState(false);
  const [priceSearch, setPriceSearch] = useState('');
  const [priceSort, setPriceSort] = useState<'tld' | 'price-asc' | 'price-desc'>('tld');

  const [ownedOverview, setOwnedOverview] = useState<RegisteredDomainsOverview | null>(null);
  const [loadingOwned, setLoadingOwned] = useState(false);

  // Buy / Register modal state
  const [buyTarget, setBuyTarget] = useState<BuyTarget | null>(null);
  const [durationYears, setDurationYears] = useState(1);
  const [autoRenew, setAutoRenew] = useState(true);
  const [privacyProtect, setPrivacyProtect] = useState(true);
  const [contact, setContact] = useState<DomainContact>(EMPTY_CONTACT);
  const [confirmCharge, setConfirmCharge] = useState(false);
  const [prefillingFrom, setPrefillingFrom] = useState(false);
  const [registering, setRegistering] = useState(false);

  const buyDialogRef = useRef<HTMLDialogElement | null>(null);
  const idPrefix = useId();

  const loadOwned = async (silent = false) => {
    setLoadingOwned(true);
    try {
      const data = await api.listRegisteredDomains(account.profile);
      setOwnedOverview(data);
    } catch (e) {
      if (!silent) onError(String(e));
    } finally {
      setLoadingOwned(false);
    }
  };

  const loadPrices = async () => {
    setLoadingPrices(true);
    try {
      const data = await api.listTldPrices(account.profile);
      setTldPrices(data);
    } catch (e) {
      onError(String(e));
    } finally {
      setLoadingPrices(false);
    }
  };

  useEffect(() => {
    setCheckResult(null);
    setTldPrices([]);
    setOwnedOverview(null);
    setBuyTarget(null);
    // Load owned domains quietly so contact prefill & My Domains tab are ready
    loadOwned(true);
  }, [account.profile]);

  useEffect(() => {
    if (activeTab === 'pricing' && tldPrices.length === 0 && !loadingPrices) {
      loadPrices();
    }
    if (activeTab === 'owned' && !ownedOverview && !loadingOwned) {
      loadOwned(false);
    }
  }, [activeTab]);

  useEffect(() => {
    const dlg = buyDialogRef.current;
    if (!dlg) return;
    if (buyTarget) {
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [buyTarget]);

  const runCheck = async (targetQuery: string, onlyAvailFlag = onlyAvailable) => {
    const cleaned = targetQuery.trim();
    if (!cleaned) {
      onError('Enter a domain name or keyword to check availability and pricing.');
      return;
    }
    setChecking(true);
    try {
      const res = await api.checkDomain(account.profile, cleaned, true, onlyAvailFlag, 12);
      setCheckResult(res);
    } catch (e) {
      onError(String(e));
    } finally {
      setChecking(false);
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runCheck(query);
  };

  const handleQuickTldClick = (tldSuffix: string) => {
    const base = query.trim().replace(/^https?:\/\//i, '').split(/[/?#]/)[0];
    const stem = base ? base.split('.')[0] : 'mybrand';
    const nextDomain = `${stem}${tldSuffix}`;
    setQuery(nextDomain);
    runCheck(nextDomain);
  };

  const openBuyModal = (target: BuyTarget) => {
    setBuyTarget(target);
    setDurationYears(1);
    setAutoRenew(true);
    setPrivacyProtect(true);
    setConfirmCharge(false);
  };

  const handlePrefillContact = async (existingDomain: string) => {
    if (!existingDomain) return;
    setPrefillingFrom(true);
    try {
      const tpl = await api.getDomainContactTemplate(account.profile, existingDomain);
      setContact(tpl);
      onSuccess(`Prefilled registrant contact from "${existingDomain}".`);
    } catch (e) {
      onError(String(e));
    } finally {
      setPrefillingFrom(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!buyTarget) return;
    if (!confirmCharge) {
      onError('Please confirm the AWS registration charge checkbox before purchasing.');
      return;
    }
    setRegistering(true);
    try {
      const unitPrice = buyTarget.registrationPrice;
      const estimatedTotal =
        unitPrice !== null ? Math.round(unitPrice * durationYears * 100) / 100 : null;
      const res = await api.registerDomain(account.profile, {
        domainName: buyTarget.domainName,
        durationInYears: durationYears,
        autoRenew,
        privacyProtect,
        contact,
        maxPrice: estimatedTotal,
        currency: buyTarget.currency || 'USD',
      });
      setBuyTarget(null);
      setConfirmCharge(false);
      onSuccess(res.message);
      await loadOwned(true);
    } catch (err) {
      onError(String(err));
    } finally {
      setRegistering(false);
    }
  };

  const filteredPrices = useMemo(() => {
    const q = priceSearch.trim().toLowerCase().replace(/^\./, '');
    const list = tldPrices.filter((p) => !q || p.tld.toLowerCase().includes(q));
    if (priceSort === 'price-asc') {
      return [...list].sort(
        (a, b) => (a.registrationPrice ?? 99999) - (b.registrationPrice ?? 99999)
      );
    }
    if (priceSort === 'price-desc') {
      return [...list].sort((a, b) => (b.registrationPrice ?? -1) - (a.registrationPrice ?? -1));
    }
    return list;
  }, [tldPrices, priceSearch, priceSort]);

  const estimatedTotalCost =
    buyTarget && buyTarget.registrationPrice !== null
      ? buyTarget.registrationPrice * durationYears
      : null;

  return (
    <div>
      {/* Tabs & Header Toolbar */}
      <div className="toolbar">
        <div className="toolbar-group">
          <div className="tab-bar" role="tablist" aria-label="Domain tester views">
            <button
              type="button"
              id={`${idPrefix}-tab-check`}
              role="tab"
              aria-selected={activeTab === 'check'}
              className={`tab-btn ${activeTab === 'check' ? 'active' : ''}`}
              onClick={() => setActiveTab('check')}
            >
              Check &amp; Buy
            </button>
            <button
              type="button"
              id={`${idPrefix}-tab-pricing`}
              role="tab"
              aria-selected={activeTab === 'pricing'}
              className={`tab-btn ${activeTab === 'pricing' ? 'active' : ''}`}
              onClick={() => setActiveTab('pricing')}
            >
              TLD Pricing ({tldPrices.length || 'All'})
            </button>
            <button
              type="button"
              id={`${idPrefix}-tab-owned`}
              role="tab"
              aria-selected={activeTab === 'owned'}
              className={`tab-btn ${activeTab === 'owned' ? 'active' : ''}`}
              onClick={() => setActiveTab('owned')}
            >
              My Domains &amp; Ops ({ownedOverview?.domains.length ?? 0})
            </button>
          </div>
        </div>
        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          Amazon Route 53 Domains · Registrar endpoint <code className="mono">us-east-1</code>
        </span>
      </div>

      {/* Tab 1: Check & Buy */}
      <div
        role="tabpanel"
        aria-labelledby={`${idPrefix}-tab-check`}
        hidden={activeTab !== 'check'}
      >
        <div className="card" style={{ padding: 16, marginBottom: 16 }}>
          <search>
            <form className="domain-search-form" onSubmit={handleSearchSubmit}>
              <label htmlFor={`${idPrefix}-domain-input`} className="sr-only" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}>
                Domain name or keyword
              </label>
              <input
                id={`${idPrefix}-domain-input`}
                name="domainQuery"
                type="search"
                className="domain-search-input"
                placeholder="Check domain availability & cost (e.g. mycoolapp.dev or mycoolapp)"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <label className="perm-check" style={{ marginInline: 4 }}>
                <input
                  type="checkbox"
                  checked={onlyAvailable}
                  onChange={(e) => setOnlyAvailable(e.target.checked)}
                />
                <span>Only available</span>
              </label>
              <button type="submit" className="btn btn-primary" disabled={checking}>
                <Search size={14} /> {checking ? 'Checking...' : 'Check Domain'}
              </button>
            </form>
          </search>

          <div className="tld-chips">
            <span style={{ fontSize: 12, color: 'var(--text-muted)', marginRight: 4 }}>
              Quick TLDs:
            </span>
            {QUICK_TLDS.map((t) => (
              <button
                key={t}
                type="button"
                className="tld-chip"
                onClick={() => handleQuickTldClick(t)}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        {!checkResult && !checking && (
          <div className="card">
            <div className="empty-state">
              <Globe size={28} color="var(--accent)" style={{ marginBottom: 8 }} />
              <h3>Test Domain Availability, Route 53 Pricing &amp; Registration</h3>
              <p>
                Enter a full domain like <code className="mono">mybrand.dev</code> or a bare
                keyword like <code className="mono">mybrand</code> to check availability across
                popular TLDs, see exact AWS registration/renewal costs, and register directly.
              </p>
            </div>
          </div>
        )}

        {checkResult && (
          <>
            {/* Primary Result Hero Card */}
            <div className="card domain-hero-card">
              <div className="domain-hero-top">
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    {checkResult.available ? (
                      <CheckCircle2 size={22} color="var(--green)" />
                    ) : (
                      <XCircle size={22} color="var(--red)" />
                    )}
                    <span className="domain-hero-name">{checkResult.domainName}</span>
                    <span
                      className={`badge ${
                        checkResult.available
                          ? 'badge-green'
                          : checkResult.availability.startsWith('UNAVAILABLE')
                          ? 'badge-red'
                          : 'badge-type'
                      }`}
                    >
                      {checkResult.availability}
                    </span>
                    {checkResult.price?.priceType === 'REGISTRY_PREMIUM' && (
                      <span className="badge badge-type">REGISTRY PREMIUM</span>
                    )}
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4 }}>
                    {checkResult.availabilityMessage}
                  </div>
                </div>

                {checkResult.available && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() =>
                      openBuyModal({
                        domainName: checkResult.domainName,
                        tld: checkResult.tld,
                        registrationPrice: checkResult.price?.registrationPrice ?? null,
                        renewalPrice: checkResult.price?.renewalPrice ?? null,
                        currency: checkResult.price?.currency || 'USD',
                        priceType: checkResult.price?.priceType || 'STANDARD',
                      })
                    }
                  >
                    <ShoppingCart size={15} />
                    Buy Domain
                    {checkResult.price?.registrationPrice !== null &&
                    checkResult.price?.registrationPrice !== undefined
                      ? ` (${formatPrice(checkResult.price.registrationPrice, checkResult.price.currency)}/yr)`
                      : ''}
                  </button>
                )}
              </div>

              {checkResult.price && (
                <div className="price-strip">
                  <div className="price-pill">
                    <div className="price-pill-label">Registration (1 yr)</div>
                    <div className="price-pill-val mono" style={{ color: 'var(--green)' }}>
                      {formatPrice(checkResult.price.registrationPrice, checkResult.price.currency)}
                    </div>
                  </div>
                  <div className="price-pill">
                    <div className="price-pill-label">Renewal / yr</div>
                    <div className="price-pill-val mono">
                      {formatPrice(checkResult.price.renewalPrice, checkResult.price.currency)}
                    </div>
                  </div>
                  <div className="price-pill">
                    <div className="price-pill-label">Transfer</div>
                    <div className="price-pill-val mono">
                      {formatPrice(checkResult.price.transferPrice, checkResult.price.currency)}
                    </div>
                  </div>
                  <div className="price-pill">
                    <div className="price-pill-label">Restoration</div>
                    <div className="price-pill-val mono">
                      {formatPrice(checkResult.price.restorationPrice, checkResult.price.currency)}
                    </div>
                  </div>
                  <div className="price-pill">
                    <div className="price-pill-label">Hosted Zone</div>
                    <div className="price-pill-val mono" style={{ color: 'var(--text-muted)' }}>
                      $0.50/mo
                    </div>
                  </div>
                </div>
              )}
            </div>

            {checkResult.suggestionsWarning && (
              <div className="banner banner-warning">
                <span>{checkResult.suggestionsWarning}</span>
              </div>
            )}

            {/* Suggestions & Multi-TLD Results Table */}
            {checkResult.suggestions.length > 0 && (
              <div className="card">
                <div className="keys-section-header">
                  <strong>
                    Alternative Domains &amp; Suggestions ({checkResult.suggestions.length})
                  </strong>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {checkResult.suggestions.filter((s) => s.available).length} available
                  </span>
                </div>
                <div
                  className="table-wrap"
                  tabIndex={0}
                  role="region"
                  aria-label="Domain Suggestions Table"
                >
                  <table>
                    <thead>
                      <tr>
                        <th>Domain Name</th>
                        <th>Status</th>
                        <th>Registration / yr</th>
                        <th>Renewal / yr</th>
                        <th style={{ width: 170 }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {checkResult.suggestions.map((sug) => (
                        <tr key={sug.domainName}>
                          <td className="mono" style={{ fontWeight: 600 }}>
                            {sug.domainName}
                            {sug.priceType === 'REGISTRY_PREMIUM' && (
                              <span
                                className="badge badge-type"
                                style={{ marginLeft: 8, fontSize: 10.5 }}
                              >
                                PREMIUM
                              </span>
                            )}
                          </td>
                          <td>
                            <span
                              className={`badge ${
                                sug.available ? 'badge-green' : 'badge-red'
                              }`}
                            >
                              {sug.availability}
                            </span>
                          </td>
                          <td className="mono" style={{ fontWeight: 600 }}>
                            {formatPrice(sug.registrationPrice, sug.currency)}
                          </td>
                          <td className="mono" style={{ color: 'var(--text-muted)' }}>
                            {formatPrice(sug.renewalPrice, sug.currency)}
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => {
                                  setQuery(sug.domainName);
                                  runCheck(sug.domainName);
                                }}
                              >
                                Inspect
                              </button>
                              {sug.available && (
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  onClick={() =>
                                    openBuyModal({
                                      domainName: sug.domainName,
                                      tld: sug.tld,
                                      registrationPrice: sug.registrationPrice,
                                      renewalPrice: sug.renewalPrice,
                                      currency: sug.currency,
                                      priceType: sug.priceType,
                                    })
                                  }
                                >
                                  <ShoppingCart size={12} /> Buy
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Tab 2: TLD Pricing Explorer */}
      <div
        role="tabpanel"
        aria-labelledby={`${idPrefix}-tab-pricing`}
        hidden={activeTab !== 'pricing'}
      >
        <div className="toolbar">
          <div className="toolbar-group">
            <input
              type="search"
              className="search-input"
              aria-label="Filter TLDs"
              placeholder="Filter TLD (e.g. com, ai, de, dev)..."
              value={priceSearch}
              onChange={(e) => setPriceSearch(e.target.value)}
            />
            <select
              className="account-select"
              aria-label="Sort TLD prices"
              style={{ minWidth: 170 }}
              value={priceSort}
              onChange={(e) =>
                setPriceSort(e.target.value as 'tld' | 'price-asc' | 'price-desc')
              }
            >
              <option value="tld">Sort: TLD (A → Z)</option>
              <option value="price-asc">Sort: Cheapest First</option>
              <option value="price-desc">Sort: Most Expensive First</option>
            </select>
          </div>
          <button type="button" className="btn" onClick={loadPrices} disabled={loadingPrices}>
            <RefreshCw size={14} /> Refresh Prices
          </button>
        </div>

        <div className="card">
          {loadingPrices && tldPrices.length === 0 ? (
            <div className="empty-state">Loading AWS Route 53 TLD catalog...</div>
          ) : filteredPrices.length === 0 ? (
            <div className="empty-state">
              <h3>No matching TLDs found</h3>
              <p>Try a different TLD filter or click Refresh Prices.</p>
            </div>
          ) : (
            <div className="table-wrap" tabIndex={0} role="region" aria-label="TLD Pricing Table">
              <table>
                <thead>
                  <tr>
                    <th>TLD</th>
                    <th>Registration</th>
                    <th>Renewal</th>
                    <th>Transfer</th>
                    <th>Restoration</th>
                    <th style={{ width: 110 }}>Test</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPrices.map((p) => (
                    <tr key={p.tld}>
                      <td className="mono" style={{ fontWeight: 700 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <Tag size={13} color="var(--accent)" />.{p.tld}
                        </span>
                      </td>
                      <td className="mono" style={{ fontWeight: 600, color: 'var(--green)' }}>
                        {formatPrice(p.registrationPrice, p.currency)}
                      </td>
                      <td className="mono">{formatPrice(p.renewalPrice, p.currency)}</td>
                      <td className="mono">{formatPrice(p.transferPrice, p.currency)}</td>
                      <td className="mono" style={{ color: 'var(--text-muted)' }}>
                        {formatPrice(p.restorationPrice, p.currency)}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            const stem = query.trim().split('.')[0] || 'mybrand';
                            const next = `${stem}.${p.tld}`;
                            setQuery(next);
                            setActiveTab('check');
                            runCheck(next);
                          }}
                        >
                          Test .{p.tld}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Tab 3: My Registered Domains & Recent Operations */}
      <div
        role="tabpanel"
        aria-labelledby={`${idPrefix}-tab-owned`}
        hidden={activeTab !== 'owned'}
      >
        <div className="toolbar">
          <strong>Registered Domains in Route 53 ({ownedOverview?.domains.length ?? 0})</strong>
          <button
            type="button"
            className="btn"
            onClick={() => loadOwned(false)}
            disabled={loadingOwned}
          >
            <RefreshCw size={14} /> Refresh
          </button>
        </div>

        <div className="card" style={{ marginBottom: 16 }}>
          {loadingOwned && !ownedOverview ? (
            <div className="empty-state">Loading registered domains...</div>
          ) : (ownedOverview?.domains.length ?? 0) === 0 ? (
            <div className="empty-state">
              <h3>No registered domains in this account</h3>
              <p>Domains registered through Route 53 Domains appear here.</p>
            </div>
          ) : (
            <div
              className="table-wrap"
              tabIndex={0}
              role="region"
              aria-label="Registered Domains Table"
            >
              <table>
                <thead>
                  <tr>
                    <th>Domain Name</th>
                    <th>Auto-Renew</th>
                    <th>Transfer Lock</th>
                    <th>Expiry Date</th>
                  </tr>
                </thead>
                <tbody>
                  {ownedOverview?.domains.map((d) => (
                    <tr key={d.domainName}>
                      <td className="mono" style={{ fontWeight: 600 }}>
                        {d.domainName}
                      </td>
                      <td>
                        <span className={`badge ${d.autoRenew ? 'badge-green' : 'badge-type'}`}>
                          {d.autoRenew ? 'ON' : 'OFF'}
                        </span>
                      </td>
                      <td>
                        <span className={`badge ${d.transferLock ? 'badge-blue' : 'badge-red'}`}>
                          {d.transferLock ? 'LOCKED' : 'UNLOCKED'}
                        </span>
                      </td>
                      <td className="mono">{formatDate(d.expiry).slice(0, 10)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {ownedOverview && ownedOverview.operations.length > 0 && (
          <div className="card">
            <div className="keys-section-header">
              <strong>Recent Registrar Operations ({ownedOverview.operations.length})</strong>
            </div>
            <div
              className="table-wrap"
              tabIndex={0}
              role="region"
              aria-label="Domain Operations Table"
            >
              <table>
                <thead>
                  <tr>
                    <th>Domain</th>
                    <th>Operation</th>
                    <th>Status</th>
                    <th>Submitted</th>
                    <th>Operation ID / Message</th>
                  </tr>
                </thead>
                <tbody>
                  {ownedOverview.operations.map((op) => (
                    <tr key={op.operationId}>
                      <td className="mono" style={{ fontWeight: 600 }}>
                        {op.domainName}
                      </td>
                      <td className="mono">{op.operationType}</td>
                      <td>
                        <span
                          className={`badge ${
                            op.status === 'SUCCESSFUL'
                              ? 'badge-green'
                              : op.status === 'FAILED' || op.status === 'ERROR'
                              ? 'badge-red'
                              : 'badge-type'
                          }`}
                        >
                          {op.status}
                        </span>
                      </td>
                      <td className="mono">{formatDate(op.submittedDate)}</td>
                      <td style={{ fontSize: 12 }}>
                        <div className="mono">{op.operationId}</div>
                        {op.message && (
                          <div style={{ color: 'var(--text-muted)' }}>{op.message}</div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Buy / Register Domain Native Modal Dialog */}
      <dialog
        ref={buyDialogRef}
        className="native-modal native-modal-wide"
        aria-labelledby={`${idPrefix}-buy-dlg-title`}
        onClose={() => {
          setBuyTarget(null);
          setConfirmCharge(false);
        }}
      >
        {buyTarget && (
          <form onSubmit={handleRegisterSubmit}>
            <div className="modal-header">
              <h3 id={`${idPrefix}-buy-dlg-title`} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <ShoppingCart size={16} color="var(--accent)" />
                Register Domain — <span className="mono">{buyTarget.domainName}</span>
              </h3>
              <button
                type="button"
                className="btn btn-sm"
                aria-label="Close registration modal"
                onClick={() => buyDialogRef.current?.close()}
              >
                <X size={14} />
              </button>
            </div>

            <div className="modal-body">
              <div className="banner banner-warning" style={{ marginBottom: 0 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <AlertTriangle size={16} color="var(--accent)" />
                  <span>
                    Real AWS purchase: Route 53 bills your AWS account immediately (non-refundable)
                    and automatically creates a Route 53 hosted zone ($0.50/month).
                  </span>
                </span>
              </div>

              <div className="field-row">
                <div className="field">
                  <label htmlFor={`${idPrefix}-duration`}>Registration Duration</label>
                  <select
                    id={`${idPrefix}-duration`}
                    name="durationInYears"
                    value={durationYears}
                    onChange={(e) => setDurationYears(Number(e.target.value))}
                  >
                    {[1, 2, 3, 5, 10].map((yr) => (
                      <option key={yr} value={yr}>
                        {yr} year{yr === 1 ? '' : 's'}
                        {buyTarget.registrationPrice !== null
                          ? ` (${formatPrice(buyTarget.registrationPrice * yr, buyTarget.currency)})`
                          : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor={`${idPrefix}-prefill`}>Prefill Contact from Existing Domain</label>
                  <select
                    id={`${idPrefix}-prefill`}
                    disabled={prefillingFrom || (ownedOverview?.domains.length ?? 0) === 0}
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) handlePrefillContact(e.target.value);
                    }}
                  >
                    <option value="">
                      {(ownedOverview?.domains.length ?? 0) > 0
                        ? 'Select an existing domain...'
                        : 'No registered domains available'}
                    </option>
                    {ownedOverview?.domains.map((d) => (
                      <option key={d.domainName} value={d.domainName}>
                        {d.domainName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
                <label className="perm-check">
                  <input
                    type="checkbox"
                    checked={autoRenew}
                    onChange={(e) => setAutoRenew(e.target.checked)}
                  />
                  <span>Enable Auto-Renew</span>
                </label>
                <label className="perm-check">
                  <input
                    type="checkbox"
                    checked={privacyProtect}
                    onChange={(e) => setPrivacyProtect(e.target.checked)}
                  />
                  <span>WHOIS Privacy Protection (Admin, Registrant &amp; Tech)</span>
                </label>
              </div>

              <fieldset className="fieldset-clean">
                <legend>Registrant Contact (also applied to Admin &amp; Tech)</legend>

                <div className="field-row">
                  <div className="field">
                    <label htmlFor={`${idPrefix}-ctype`}>Contact Type *</label>
                    <select
                      id={`${idPrefix}-ctype`}
                      name="contactType"
                      value={contact.contactType}
                      onChange={(e) =>
                        setContact((c) => ({ ...c, contactType: e.target.value }))
                      }
                    >
                      <option value="PERSON">PERSON</option>
                      <option value="COMPANY">COMPANY</option>
                      <option value="ASSOCIATION">ASSOCIATION</option>
                      <option value="PUBLIC_BODY">PUBLIC_BODY</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor={`${idPrefix}-org`}>
                      Organization {contact.contactType === 'COMPANY' ? '*' : '(optional)'}
                    </label>
                    <input
                      id={`${idPrefix}-org`}
                      name="organizationName"
                      autoComplete="organization"
                      value={contact.organizationName}
                      onChange={(e) =>
                        setContact((c) => ({ ...c, organizationName: e.target.value }))
                      }
                      required={contact.contactType === 'COMPANY'}
                    />
                  </div>
                </div>

                <div className="field-row">
                  <div className="field">
                    <label htmlFor={`${idPrefix}-fname`}>First Name *</label>
                    <input
                      id={`${idPrefix}-fname`}
                      name="firstName"
                      autoComplete="given-name"
                      value={contact.firstName}
                      onChange={(e) => setContact((c) => ({ ...c, firstName: e.target.value }))}
                      required
                    />
                  </div>
                  <div className="field">
                    <label htmlFor={`${idPrefix}-lname`}>Last Name *</label>
                    <input
                      id={`${idPrefix}-lname`}
                      name="lastName"
                      autoComplete="family-name"
                      value={contact.lastName}
                      onChange={(e) => setContact((c) => ({ ...c, lastName: e.target.value }))}
                      required
                    />
                  </div>
                </div>

                <div className="field-row">
                  <div className="field">
                    <label htmlFor={`${idPrefix}-email`}>Email Address *</label>
                    <input
                      id={`${idPrefix}-email`}
                      name="email"
                      type="email"
                      autoComplete="email"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      value={contact.email}
                      onChange={(e) => setContact((c) => ({ ...c, email: e.target.value }))}
                      required
                    />
                  </div>
                  <div className="field">
                    <label htmlFor={`${idPrefix}-phone`}>Phone (+cc.number) *</label>
                    <input
                      id={`${idPrefix}-phone`}
                      name="phoneNumber"
                      type="tel"
                      autoComplete="tel"
                      placeholder="+1.4155551234 or +49.30123456"
                      value={contact.phoneNumber}
                      onChange={(e) =>
                        setContact((c) => ({ ...c, phoneNumber: e.target.value }))
                      }
                      aria-describedby={`${idPrefix}-phone-help`}
                      required
                    />
                    <span
                      id={`${idPrefix}-phone-help`}
                      style={{ fontSize: 11, color: 'var(--text-muted)' }}
                    >
                      AWS format: +countryCode.digits (spaces auto-normalized)
                    </span>
                  </div>
                </div>

                <div className="field-row">
                  <div className="field">
                    <label htmlFor={`${idPrefix}-addr1`}>Street Address *</label>
                    <input
                      id={`${idPrefix}-addr1`}
                      name="addressLine1"
                      autoComplete="address-line1"
                      value={contact.addressLine1}
                      onChange={(e) =>
                        setContact((c) => ({ ...c, addressLine1: e.target.value }))
                      }
                      required
                    />
                  </div>
                  <div className="field">
                    <label htmlFor={`${idPrefix}-addr2`}>Address Line 2 (optional)</label>
                    <input
                      id={`${idPrefix}-addr2`}
                      name="addressLine2"
                      autoComplete="address-line2"
                      value={contact.addressLine2}
                      onChange={(e) =>
                        setContact((c) => ({ ...c, addressLine2: e.target.value }))
                      }
                    />
                  </div>
                </div>

                <div className="field-row">
                  <div className="field">
                    <label htmlFor={`${idPrefix}-city`}>City *</label>
                    <input
                      id={`${idPrefix}-city`}
                      name="city"
                      autoComplete="address-level2"
                      value={contact.city}
                      onChange={(e) => setContact((c) => ({ ...c, city: e.target.value }))}
                      required
                    />
                  </div>
                  <div className="field">
                    <label htmlFor={`${idPrefix}-state`}>State / Province</label>
                    <input
                      id={`${idPrefix}-state`}
                      name="state"
                      autoComplete="address-level1"
                      value={contact.state}
                      onChange={(e) => setContact((c) => ({ ...c, state: e.target.value }))}
                    />
                  </div>
                </div>

                <div className="field-row">
                  <div className="field">
                    <label htmlFor={`${idPrefix}-zip`}>Postal / ZIP Code *</label>
                    <input
                      id={`${idPrefix}-zip`}
                      name="zipCode"
                      autoComplete="postal-code"
                      value={contact.zipCode}
                      onChange={(e) => setContact((c) => ({ ...c, zipCode: e.target.value }))}
                      required
                    />
                  </div>
                  <div className="field">
                    <label htmlFor={`${idPrefix}-cc`}>Country (ISO 2-letter) *</label>
                    <input
                      id={`${idPrefix}-cc`}
                      name="countryCode"
                      list={`${idPrefix}-cc-list`}
                      autoComplete="country"
                      maxLength={2}
                      placeholder="US"
                      value={contact.countryCode}
                      onChange={(e) =>
                        setContact((c) => ({
                          ...c,
                          countryCode: e.target.value.toUpperCase().slice(0, 2),
                        }))
                      }
                      required
                    />
                    <datalist id={`${idPrefix}-cc-list`}>
                      {COMMON_COUNTRY_CODES.map((code) => (
                        <option key={code} value={code} />
                      ))}
                    </datalist>
                  </div>
                </div>
              </fieldset>

              <label className="perm-check" style={{ alignItems: 'flex-start' }}>
                <input
                  type="checkbox"
                  checked={confirmCharge}
                  onChange={(e) => setConfirmCharge(e.target.checked)}
                  style={{ marginTop: 3 }}
                />
                <span>
                  I confirm I want to register <strong className="mono">{buyTarget.domainName}</strong>{' '}
                  for <strong>{durationYears} year{durationYears === 1 ? '' : 's'}</strong>
                  {estimatedTotalCost !== null
                    ? ` (estimated ${formatPrice(estimatedTotalCost, buyTarget.currency)} ${buyTarget.currency})`
                    : ''}{' '}
                  and authorize AWS to charge this account.
                </span>
              </label>
            </div>

            <div className="modal-footer">
              <button
                type="button"
                className="btn"
                autoFocus
                onClick={() => buyDialogRef.current?.close()}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={registering || !confirmCharge}
              >
                <ShoppingCart size={14} />
                {registering
                  ? 'Registering...'
                  : estimatedTotalCost !== null
                  ? `Register Domain (${formatPrice(estimatedTotalCost, buyTarget.currency)} ${buyTarget.currency})`
                  : 'Register Domain'}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </div>
  );
};
