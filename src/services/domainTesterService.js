import {
  Route53DomainsClient,
  CheckDomainAvailabilityCommand,
  GetDomainSuggestionsCommand,
  ListPricesCommand,
  ListDomainsCommand,
  ListOperationsCommand,
  GetDomainDetailCommand,
  RegisterDomainCommand,
} from '@aws-sdk/client-route-53-domains';
import { fromIni } from '@aws-sdk/credential-provider-ini';

const POPULAR_TLDS = ['com', 'io', 'ai', 'dev', 'app', 'net', 'org', 'co', 'de'];

const COMPOUND_TLDS = [
  'co.uk',
  'org.uk',
  'me.uk',
  'com.au',
  'net.au',
  'org.au',
  'co.nz',
  'co.jp',
  'com.br',
  'com.mx',
  'com.sg',
  'co.za',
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

const createDomainsClient = (account) =>
  new Route53DomainsClient({
    region: 'us-east-1',
    credentials: buildAccountCredentials(account),
  });

export const extractTld = (domain) => {
  const clean = String(domain || '')
    .trim()
    .replace(/\.+$/, '')
    .toLowerCase();
  for (const compound of COMPOUND_TLDS) {
    const suffix = `.${compound}`;
    if (clean.endsWith(suffix) && clean.length > suffix.length) {
      return compound;
    }
  }
  const idx = clean.lastIndexOf('.');
  return idx >= 0 ? clean.slice(idx + 1) : '';
};

export const normalizeDomainQuery = (raw) => {
  let s = String(raw || '').trim().toLowerCase();
  s = s.replace(/^https?:\/\//, '');
  s = s.split(/[/?#]/)[0];
  s = s.replace(/^\.+|\.+$/g, '').trim();

  if (!s) {
    throw new Error('Please enter a domain name (e.g. mybrand.com or mybrand).');
  }

  const wasBare = !s.includes('.');
  const domainName = wasBare ? `${s}.com` : s;
  const labels = domainName.split('.');
  if (labels.length < 2) {
    throw new Error(`Invalid domain name "${raw}".`);
  }
  for (const label of labels) {
    if (!label || label.length > 63) {
      throw new Error(
        `Invalid domain label "${label}" in "${domainName}". Labels must be 1–63 characters.`
      );
    }
    if (label.startsWith('-') || label.endsWith('-')) {
      throw new Error(
        `Invalid domain label "${label}" in "${domainName}". Labels cannot start or end with a hyphen.`
      );
    }
    if (!/^[a-z0-9-]+$/.test(label)) {
      throw new Error(
        `Invalid character in "${domainName}". Use letters a-z, digits 0-9, hyphens, and dots.`
      );
    }
  }
  const tld = extractTld(domainName);
  if (!tld || /^\d+$/.test(tld)) {
    throw new Error(`Invalid TLD in domain "${domainName}".`);
  }
  return { domainName, tld, wasBare };
};

export const describeAvailability = (status) => {
  switch (status) {
    case 'AVAILABLE':
      return 'Available to register via Amazon Route 53.';
    case 'UNAVAILABLE':
      return 'Already registered and unavailable.';
    case 'AVAILABLE_RESERVED':
      return 'Reserved under specific registry conditions.';
    case 'AVAILABLE_PREORDER':
      return 'Available for preorder only.';
    case 'UNAVAILABLE_PREMIUM':
      return 'Unavailable (premium domain not offered via standard registration).';
    case 'UNAVAILABLE_RESTRICTED':
      return 'Restricted or forbidden by the TLD registry.';
    case 'RESERVED':
      return 'Reserved for another registrant or organization.';
    case 'INVALID_NAME_FOR_TLD':
      return 'Domain name violates rules for this TLD.';
    case 'PENDING':
      return 'Registry response delayed — retry in a few seconds.';
    case 'DONT_KNOW':
      return 'Registry could not confirm availability right now — try again shortly.';
    default:
      return `Registry status: ${status}`;
  }
};

export const normalizeR53Phone = (raw) => {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    throw new Error('Phone number is required (format: +<countryCode>.<number>, e.g. +1.4155551234).');
  }
  if (!trimmed.startsWith('+')) {
    throw new Error(
      `Invalid phone number "${trimmed}". Must start with '+' followed by country code and dot, e.g. +1.4155551234 or +49.30123456.`
    );
  }
  const afterPlus = trimmed.slice(1);
  let cc = '';
  let localRaw = '';
  if (afterPlus.includes('.')) {
    const idx = afterPlus.indexOf('.');
    cc = afterPlus.slice(0, idx).trim();
    localRaw = afterPlus.slice(idx + 1);
  } else {
    const sepMatch = /^(\d{1,3})[\s-]+(.+)$/.exec(afterPlus);
    if (!sepMatch) {
      throw new Error(
        `Invalid phone number "${trimmed}". Include a dot between country code and number, e.g. +1.4155551234 or +49.30123456.`
      );
    }
    cc = sepMatch[1];
    localRaw = sepMatch[2];
  }
  if (!/^\d{1,3}$/.test(cc)) {
    throw new Error(`Invalid country calling code "+${cc}" in phone number.`);
  }
  const digits = localRaw.replace(/\D/g, '');
  if (digits.length < 4 || digits.length > 20) {
    throw new Error(
      `Invalid local phone digits in "${trimmed}". Expected 4–20 digits after country code.`
    );
  }
  const formatted = `+${cc}.${digits}`;
  if (formatted.length > 30) {
    throw new Error("Phone number exceeds Route 53's 30-character maximum.");
  }
  return formatted;
};

export const validateContactInput = (contact) => {
  const firstName = String(contact?.firstName || '').trim();
  const lastName = String(contact?.lastName || '').trim();
  const contactType = String(contact?.contactType || 'PERSON').trim().toUpperCase();
  const organizationName = String(contact?.organizationName || '').trim();
  const addressLine1 = String(contact?.addressLine1 || '').trim();
  const addressLine2 = String(contact?.addressLine2 || '').trim();
  const city = String(contact?.city || '').trim();
  const state = String(contact?.state || '').trim();
  const countryCode = String(contact?.countryCode || '').trim().toUpperCase();
  const zipCode = String(contact?.zipCode || '').trim();
  const email = String(contact?.email || '').trim();

  if (!firstName) throw new Error('Registrant first name is required.');
  if (!lastName) throw new Error('Registrant last name is required.');
  if (!addressLine1) throw new Error('Street address (Address Line 1) is required.');
  if (!city) throw new Error('City is required.');
  if (!/^[A-Z]{2}$/.test(countryCode)) {
    throw new Error('Country code must be a 2-letter ISO code (e.g. US, DE, GB).');
  }
  if (!zipCode) throw new Error('Postal / ZIP code is required.');
  if (!email.includes('@') || !email.includes('.') || /\s/.test(email)) {
    throw new Error(`Invalid registrant email address "${email}".`);
  }
  if (!['PERSON', 'COMPANY', 'ASSOCIATION', 'PUBLIC_BODY', 'RESELLER'].includes(contactType)) {
    throw new Error(
      `Invalid contact type "${contactType}". Use PERSON, COMPANY, ASSOCIATION, or PUBLIC_BODY.`
    );
  }
  if (contactType === 'COMPANY' && !organizationName) {
    throw new Error('Organization name is required when contact type is COMPANY.');
  }
  const phoneNumber = normalizeR53Phone(contact?.phoneNumber);

  return {
    FirstName: firstName,
    LastName: lastName,
    ContactType: contactType,
    ...(organizationName ? { OrganizationName: organizationName } : {}),
    AddressLine1: addressLine1,
    ...(addressLine2 ? { AddressLine2: addressLine2 } : {}),
    City: city,
    ...(state ? { State: state } : {}),
    CountryCode: countryCode,
    ZipCode: zipCode,
    PhoneNumber: phoneNumber,
    Email: email,
  };
};

const fetchSingleTldPrice = async (client, tld) => {
  const cleanTld = String(tld || '').trim().replace(/^\.+/, '').toLowerCase();
  if (!cleanTld) return null;
  try {
    const resp = await client.send(new ListPricesCommand({ Tld: cleanTld }));
    const p = resp.Prices?.[0];
    if (!p) return null;
    const currency = p.RegistrationPrice?.Currency || p.RenewalPrice?.Currency || 'USD';
    return {
      tld: p.Name || cleanTld,
      registrationPrice: p.RegistrationPrice?.Price ?? null,
      renewalPrice: p.RenewalPrice?.Price ?? null,
      transferPrice: p.TransferPrice?.Price ?? null,
      restorationPrice: p.RestorationPrice?.Price ?? null,
      changeOwnershipPrice: p.ChangeOwnershipPrice?.Price ?? null,
      currency,
      priceType: p.RegistrationPrice?.PriceType || 'STANDARD',
    };
  } catch {
    return null;
  }
};

export const checkDomain = async (
  account,
  query,
  { includeSuggestions = true, onlyAvailable = false, suggestionCount = 12 } = {}
) => {
  const { domainName, tld, wasBare } = normalizeDomainQuery(query);
  const client = createDomainsClient(account);

  const [availResp, tldPrice] = await Promise.all([
    client.send(new CheckDomainAvailabilityCommand({ DomainName: domainName })),
    fetchSingleTldPrice(client, tld),
  ]);

  const availability = availResp.Availability || 'DONT_KNOW';
  const available = availability === 'AVAILABLE';
  const availabilityMessage = describeAvailability(availability);

  let price = tldPrice ? { ...tldPrice } : null;
  if (availResp.Price) {
    if (price) {
      price.registrationPrice = availResp.Price.Price ?? price.registrationPrice;
      price.currency = availResp.Price.Currency || price.currency;
      price.priceType = availResp.Price.PriceType || price.priceType;
    } else {
      price = {
        tld,
        registrationPrice: availResp.Price.Price ?? null,
        renewalPrice: null,
        transferPrice: null,
        restorationPrice: null,
        changeOwnershipPrice: null,
        currency: availResp.Price.Currency || 'USD',
        priceType: availResp.Price.PriceType || 'STANDARD',
      };
    }
  }

  const seen = new Set([domainName]);
  const suggestions = [];
  let suggestionsWarning = null;

  if (wasBare) {
    const baseLabel = domainName.replace(/\.com$/, '');
    const popularResults = await Promise.all(
      POPULAR_TLDS.filter((t) => t !== 'com').map(async (popTld) => {
        const cand = `${baseLabel}.${popTld}`;
        try {
          const r = await client.send(new CheckDomainAvailabilityCommand({ DomainName: cand }));
          return { cand, popTld, r };
        } catch {
          return null;
        }
      })
    );
    for (const entry of popularResults) {
      if (!entry) continue;
      const av = entry.r.Availability || 'DONT_KNOW';
      const isAvail = av === 'AVAILABLE';
      if (onlyAvailable && !isAvail) continue;
      if (seen.has(entry.cand)) continue;
      seen.add(entry.cand);
      suggestions.push({
        domainName: entry.cand,
        tld: entry.popTld,
        availability: av,
        available: isAvail,
        registrationPrice: entry.r.Price?.Price ?? null,
        renewalPrice: null,
        currency: entry.r.Price?.Currency || 'USD',
        priceType: entry.r.Price?.PriceType || 'STANDARD',
      });
    }
  }

  if (includeSuggestions) {
    const clamped = Math.max(1, Math.min(25, Number(suggestionCount) || 12));
    try {
      const sugResp = await client.send(
        new GetDomainSuggestionsCommand({
          DomainName: domainName,
          SuggestionCount: clamped,
          OnlyAvailable: Boolean(onlyAvailable),
        })
      );
      for (const item of sugResp.SuggestionsList || []) {
        const name = String(item.DomainName || '').trim().toLowerCase();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        const av = item.Availability || 'AVAILABLE';
        suggestions.push({
          domainName: name,
          tld: extractTld(name),
          availability: av,
          available: av === 'AVAILABLE',
          registrationPrice: item.Price?.Price ?? null,
          renewalPrice: null,
          currency: item.Price?.Currency || 'USD',
          priceType: item.Price?.PriceType || 'STANDARD',
        });
      }
    } catch (err) {
      suggestionsWarning = `Domain suggestions unavailable: ${err.message}`;
    }
  }

  const priceMap = new Map();
  if (price) priceMap.set(price.tld, price);
  const missingTlds = Array.from(
    new Set(suggestions.map((s) => s.tld).filter((t) => t && !priceMap.has(t)))
  );
  if (missingTlds.length > 0) {
    const fetched = await Promise.all(missingTlds.map((t) => fetchSingleTldPrice(client, t)));
    fetched.forEach((info, i) => {
      if (info) priceMap.set(missingTlds[i], info);
    });
  }

  for (const s of suggestions) {
    const tp = priceMap.get(s.tld);
    if (tp) {
      if (s.registrationPrice === null) {
        s.registrationPrice = tp.registrationPrice;
        s.currency = tp.currency;
      }
      s.renewalPrice = tp.renewalPrice;
    }
  }

  suggestions.sort((a, b) => Number(b.available) - Number(a.available) || a.domainName.localeCompare(b.domainName));

  return {
    query: String(query || '').trim(),
    domainName,
    tld,
    availability,
    available,
    availabilityMessage,
    price,
    suggestions,
    suggestionsWarning,
  };
};

export const listTldPrices = async (account, tldFilter = null) => {
  const client = createDomainsClient(account);
  const cleanFilter = tldFilter
    ? String(tldFilter).trim().replace(/^\.+/, '').toLowerCase()
    : '';
  const prices = [];
  let marker;

  for (let page = 0; page < 20; page += 1) {
    const resp = await client.send(
      new ListPricesCommand({
        MaxItems: 100,
        ...(cleanFilter ? { Tld: cleanFilter } : {}),
        ...(marker ? { Marker: marker } : {}),
      })
    );
    for (const p of resp.Prices || []) {
      if (!p.Name) continue;
      prices.push({
        tld: p.Name,
        registrationPrice: p.RegistrationPrice?.Price ?? null,
        renewalPrice: p.RenewalPrice?.Price ?? null,
        transferPrice: p.TransferPrice?.Price ?? null,
        restorationPrice: p.RestorationPrice?.Price ?? null,
        changeOwnershipPrice: p.ChangeOwnershipPrice?.Price ?? null,
        currency: p.RegistrationPrice?.Currency || p.RenewalPrice?.Currency || 'USD',
        priceType: p.RegistrationPrice?.PriceType || 'STANDARD',
      });
    }
    marker = resp.NextPageMarker;
    if (!marker) break;
  }

  prices.sort((a, b) => a.tld.localeCompare(b.tld));
  return prices;
};

export const listRegisteredDomains = async (account) => {
  const client = createDomainsClient(account);
  const domains = [];
  let marker;

  for (let page = 0; page < 10; page += 1) {
    const resp = await client.send(
      new ListDomainsCommand({ MaxItems: 100, ...(marker ? { Marker: marker } : {}) })
    );
    for (const d of resp.Domains || []) {
      domains.push({
        domainName: d.DomainName || '-',
        autoRenew: Boolean(d.AutoRenew),
        transferLock: Boolean(d.TransferLock),
        expiry: d.Expiry ? new Date(d.Expiry).toISOString() : '-',
      });
    }
    marker = resp.NextPageMarker;
    if (!marker) break;
  }
  domains.sort((a, b) => a.domainName.localeCompare(b.domainName));

  let operations = [];
  try {
    const opResp = await client.send(
      new ListOperationsCommand({
        SortBy: 'SubmittedDate',
        SortOrder: 'DESC',
        MaxItems: 25,
      })
    );
    operations = (opResp.Operations || []).map((op) => ({
      operationId: op.OperationId || '-',
      domainName: op.DomainName || '-',
      operationType: op.Type || '-',
      status: op.Status || '-',
      statusFlag: op.StatusFlag || '',
      message: op.Message || '',
      submittedDate: op.SubmittedDate ? new Date(op.SubmittedDate).toISOString() : '-',
      lastUpdatedDate: op.LastUpdatedDate ? new Date(op.LastUpdatedDate).toISOString() : '-',
    }));
  } catch {
    // non-fatal if ListOperations is denied
  }

  return { domains, operations };
};

export const getDomainContactTemplate = async (account, domainName) => {
  const clean = String(domainName || '').trim().toLowerCase();
  if (!clean) throw new Error('Domain name is required.');
  const client = createDomainsClient(account);
  const resp = await client.send(new GetDomainDetailCommand({ DomainName: clean }));
  const c = resp.RegistrantContact || resp.AdminContact;
  if (!c) {
    throw new Error(`No contact details found on domain "${clean}".`);
  }
  return {
    firstName: c.FirstName || '',
    lastName: c.LastName || '',
    contactType: c.ContactType || 'PERSON',
    organizationName: c.OrganizationName || '',
    addressLine1: c.AddressLine1 || '',
    addressLine2: c.AddressLine2 || '',
    city: c.City || '',
    state: c.State || '',
    countryCode: c.CountryCode || 'US',
    zipCode: c.ZipCode || '',
    phoneNumber: c.PhoneNumber || '',
    email: c.Email || '',
  };
};

export const registerDomain = async (account, input) => {
  const { domainName } = normalizeDomainQuery(input?.domainName);
  const durationInYears = Number.parseInt(String(input?.durationInYears ?? 1), 10);
  if (!Number.isInteger(durationInYears) || durationInYears < 1 || durationInYears > 10) {
    throw new Error('Registration duration must be between 1 and 10 years.');
  }

  const contact = validateContactInput(input?.contact);
  const autoRenew = input?.autoRenew !== false;
  const privacyProtect = input?.privacyProtect !== false;
  const client = createDomainsClient(account);

  const cmdInput = {
    DomainName: domainName,
    DurationInYears: durationInYears,
    AutoRenew: autoRenew,
    AdminContact: contact,
    RegistrantContact: contact,
    TechContact: contact,
    PrivacyProtectAdminContact: privacyProtect,
    PrivacyProtectRegistrantContact: privacyProtect,
    PrivacyProtectTechContact: privacyProtect,
  };

  if (typeof input?.maxPrice === 'number' && input.maxPrice > 0) {
    cmdInput.Consent = {
      MaxPrice: input.maxPrice,
      Currency: String(input.currency || 'USD').trim() || 'USD',
    };
  }

  const resp = await client.send(new RegisterDomainCommand(cmdInput));
  const operationId = resp.OperationId || '';

  return {
    domainName,
    operationId,
    durationInYears,
    autoRenew,
    message: `Submitted registration for "${domainName}" (${durationInYears} yr${durationInYears === 1 ? '' : 's'}, auto-renew ${autoRenew ? 'ON' : 'OFF'}). Operation ID: ${operationId}. Route 53 will also create a hosted zone once registration completes.`,
  };
};
