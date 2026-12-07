import { Route53Client, ListHostedZonesCommand, ListResourceRecordSetsCommand, ChangeResourceRecordSetsCommand } from '@aws-sdk/client-route-53';
import { fromIni } from '@aws-sdk/credential-provider-ini';

/**
 * Create a Route53 client for the specified account
 * @param {Object} account - The AWS account object
 * @returns {Route53Client} Route53 client instance
 */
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

const createRoute53Client = (account) => {
  return new Route53Client({
    region: account.region,
    credentials: buildAccountCredentials(account),
  });
};

/**
 * Load all hosted zones for an account
 * @param {Object} account - The AWS account object
 * @returns {Promise<Array>} Array of hosted zones
 */
export const loadHostedZones = async (account) => {
  try {
    const client = createRoute53Client(account);
    const command = new ListHostedZonesCommand({});
    const response = await client.send(command);
    return response.HostedZones || [];
  } catch (err) {
    throw new Error(`Failed to load hosted zones: ${err.message}`);
  }
};

/**
 * Format DNS record name by removing zone suffix and trailing dots
 * @param {string} recordName - The full DNS record name
 * @param {string} zoneName - The hosted zone name
 * @returns {string} Formatted record name
 */
const formatRecordName = (recordName, zoneName) => {
  let name = recordName;
  
  // Remove trailing dot
  if (name.endsWith('.')) {
    name = name.slice(0, -1);
  }
  
  // Remove zone suffix if present
  const normalizedZoneName = zoneName.endsWith('.') ? zoneName.slice(0, -1) : zoneName;
  if (name.endsWith(normalizedZoneName)) {
    name = name.substring(0, name.length - normalizedZoneName.length);
    if (name.endsWith('.')) {
      name = name.slice(0, -1);
    }
  }
  
  // If name is empty, it's the zone apex
  if (!name) {
    name = '@';
  }
  
  return name;
};

/**
 * Load all DNS records for a hosted zone (A, AAAA, CNAME, MX, TXT, NS, CAA, HTTPS)
 * @param {Object} account - The AWS account object
 * @param {Object} zone - The hosted zone object
 * @returns {Promise<Array>} Array of formatted records
 */
export const loadRecords = async (account, zone) => {
  try {
    const client = createRoute53Client(account);
    const command = new ListResourceRecordSetsCommand({
      HostedZoneId: zone.Id,
      MaxItems: '300', // Get up to 300 records at once
    });

    const response = await client.send(command);
    
    // Filter for supported record types only
    const supportedTypes = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'CAA', 'HTTPS'];
    const records = (response.ResourceRecordSets || []).filter(
      record => supportedTypes.includes(record.Type)
    );
    
    // Transform to the format expected by RecordList
    const formattedRecords = records.map(record => ({
      name: formatRecordName(record.Name, zone.Name),
      type: record.Type,
      value: record.ResourceRecords?.map(r => r.Value).join(', ') || '',
      ttl: record.TTL || '-',
    }));
    
    return formattedRecords;
  } catch (err) {
    throw new Error(`Failed to load records: ${err.message}`);
  }
};

/**
 * Validate and normalize a single CAA record value (RFC 8659: <flags> <tag> "<value>").
 * @param {string} raw
 * @returns {string}
 */
export const normalizeCaaValue = (raw) => {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    throw new Error('CAA record value cannot be empty.');
  }

  const firstWs = trimmed.search(/\s/);
  if (firstWs < 0) {
    throw new Error(
      `Invalid CAA record value "${trimmed}". Expected format: <flags> <tag> "<value>" (e.g. 0 issue "letsencrypt.org").`
    );
  }
  const flagsTok = trimmed.slice(0, firstWs);
  const afterFlags = trimmed.slice(firstWs).trimStart();
  const secondWs = afterFlags.search(/\s/);
  if (secondWs < 0) {
    throw new Error(
      `Invalid CAA record value "${trimmed}". Expected format: <flags> <tag> "<value>" (e.g. 0 issue "letsencrypt.org").`
    );
  }
  const tagTok = afterFlags.slice(0, secondWs);
  const valTok = afterFlags.slice(secondWs).trim();

  if (!valTok) {
    throw new Error(
      `Invalid CAA record value "${trimmed}". Expected format: <flags> <tag> "<value>" (e.g. 0 issue "letsencrypt.org").`
    );
  }

  if (!/^\d+$/.test(flagsTok)) {
    throw new Error(
      `Invalid CAA flags "${flagsTok}". Flags must be an integer between 0 and 255.`
    );
  }
  const flagsNum = Number(flagsTok);
  if (!Number.isInteger(flagsNum) || flagsNum < 0 || flagsNum > 255) {
    throw new Error(
      `Invalid CAA flags "${flagsTok}". Flags must be an integer between 0 and 255.`
    );
  }

  if (!/^[A-Za-z0-9]+$/.test(tagTok)) {
    throw new Error(
      `Invalid CAA tag "${tagTok}". Tag must be ASCII alphanumeric (e.g. issue, issuewild, iodef).`
    );
  }
  const tagLower = tagTok.toLowerCase();

  let normalizedValue;
  if (valTok.length >= 2 && valTok.startsWith('"') && valTok.endsWith('"')) {
    normalizedValue = valTok;
  } else if (valTok.includes('"')) {
    throw new Error(
      `Invalid CAA value "${valTok}". Double quotes must wrap the entire value or be omitted.`
    );
  } else {
    normalizedValue = `"${valTok}"`;
  }

  return `${flagsNum} ${tagLower} ${normalizedValue}`;
};

/**
 * Validate and normalize a single HTTPS (RFC 9460) record value: <priority> <target> [params].
 * @param {string} raw
 * @returns {string}
 */
export const normalizeHttpsValue = (raw) => {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    throw new Error('HTTPS record value cannot be empty.');
  }

  const firstWs = trimmed.search(/\s/);
  if (firstWs < 0) {
    throw new Error(
      `Invalid HTTPS record value "${trimmed}". Expected format: <priority> <target> [params] (e.g. 1 . alpn="h3,h2").`
    );
  }
  const priorityTok = trimmed.slice(0, firstWs);
  const afterPriority = trimmed.slice(firstWs).trimStart();
  if (!afterPriority) {
    throw new Error(
      `Invalid HTTPS record value "${trimmed}". Expected format: <priority> <target> [params] (e.g. 1 . alpn="h3,h2").`
    );
  }
  const secondWs = afterPriority.search(/\s/);
  const targetTok = secondWs < 0 ? afterPriority : afterPriority.slice(0, secondWs);
  const paramsTok = secondWs < 0 ? '' : afterPriority.slice(secondWs).trim();

  if (!/^\d+$/.test(priorityTok)) {
    throw new Error(
      `Invalid HTTPS priority "${priorityTok}". Priority must be an integer between 0 and 65535 (0 for AliasMode, 1-65535 for ServiceMode).`
    );
  }
  const priorityNum = Number(priorityTok);
  if (!Number.isInteger(priorityNum) || priorityNum < 0 || priorityNum > 65535) {
    throw new Error(
      `Invalid HTTPS priority "${priorityTok}". Priority must be an integer between 0 and 65535 (0 for AliasMode, 1-65535 for ServiceMode).`
    );
  }
  if (!targetTok) {
    throw new Error(
      `Invalid HTTPS record value "${trimmed}". Expected format: <priority> <target> [params] (e.g. 1 . alpn="h3,h2").`
    );
  }
  if (priorityNum === 0 && paramsTok) {
    throw new Error(
      'HTTPS AliasMode (priority 0) must not include SvcParams. Use priority 1-65535 for ServiceMode (e.g. 1 . alpn="h3,h2").'
    );
  }

  return paramsTok ? `${priorityNum} ${targetTok} ${paramsTok}` : `${priorityNum} ${targetTok}`;
};

/**
 * Parse and validate DNS record values (supporting multi-line values and CAA/HTTPS normalization).
 * @param {string} recordType
 * @param {string} rawValue
 * @returns {Array<string>}
 */
export const parseRecordValues = (recordType, rawValue) => {
  const lines = String(rawValue ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    throw new Error('Record value is required.');
  }

  const upper = String(recordType || '').toUpperCase();
  if (upper === 'CAA') {
    return lines.map(normalizeCaaValue);
  }
  if (upper === 'HTTPS') {
    return lines.map(normalizeHttpsValue);
  }
  return lines;
};

/**
 * Create a new DNS record
 * @param {Object} account - The AWS account object
 * @param {Object} zone - The hosted zone object
 * @param {Object} recordData - The record data (name, value, ttl, type)
 * @returns {Promise<void>}
 */
export const createRecord = async (account, zone, recordData) => {
  try {
    const client = createRoute53Client(account);
    
    // Handle zone apex (@ or empty name)
    const recordName = (!recordData.name || recordData.name === '@')
      ? zone.Name
      : `${recordData.name}.${zone.Name}`;

    const recordType = recordData.type || 'A';
    const values = parseRecordValues(recordType, recordData.value);

    const changeBatch = {
      Changes: [
        {
          Action: 'CREATE',
          ResourceRecordSet: {
            Name: recordName,
            Type: recordType,
            TTL: parseInt(recordData.ttl),
            ResourceRecords: values.map((Value) => ({ Value })),
          },
        },
      ],
    };

    const command = new ChangeResourceRecordSetsCommand({
      HostedZoneId: zone.Id,
      ChangeBatch: changeBatch,
    });

    await client.send(command);
  } catch (err) {
    throw new Error(`Failed to add record: ${err.message}`);
  }
};

/**
 * Delete a DNS record
 * @param {Object} account - The AWS account object
 * @param {Object} zone - The hosted zone object
 * @param {Object} record - The record to delete
 * @returns {Promise<void>}
 */
export const deleteRecord = async (account, zone, record) => {
  try {
    const client = createRoute53Client(account);
    
    // Construct the full DNS name for the record
    const recordName = (!record.name || record.name === '@')
      ? zone.Name
      : `${record.name}.${zone.Name}`;

    const resourceRecords = String(record.value || '')
      .split(', ')
      .filter(Boolean)
      .map((Value) => ({ Value }));
    if (resourceRecords.length === 0) {
      throw new Error('Record value cannot be empty.');
    }

    const changeBatch = {
      Changes: [
        {
          Action: 'DELETE',
          ResourceRecordSet: {
            Name: recordName,
            Type: record.type || 'A',
            TTL: parseInt(record.ttl),
            ResourceRecords: resourceRecords,
          },
        },
      ],
    };

    const command = new ChangeResourceRecordSetsCommand({
      HostedZoneId: zone.Id,
      ChangeBatch: changeBatch,
    });

    await client.send(command);
  } catch (err) {
    throw new Error(`Failed to delete record: ${err.message}`);
  }
};

/**
 * Check if a domain name falls under a Route53 hosted zone name
 * @param {string} domain
 * @param {string} zoneName
 * @returns {boolean}
 */
export const domainMatchesZone = (domain, zoneName) => {
  const normDomain = (domain || '').trim().replace(/\.$/, '').toLowerCase();
  const normZone = (zoneName || '').trim().replace(/\.$/, '').toLowerCase();
  if (!normDomain || !normZone) return false;
  return normDomain === normZone || normDomain.endsWith(`.${normZone}`);
};

/**
 * Load all Route53 hosted zones across the active account and any other configured AWS profiles
 * @param {Object} primaryAccount
 * @param {Array<Object>} [allAccounts=[]]
 * @returns {Promise<Array<{ account: Object, zone: Object }>>}
 */
export const loadAllZonesAcrossAccounts = async (primaryAccount, allAccounts = []) => {
  const accountsToCheck = [
    primaryAccount,
    ...allAccounts.filter((a) => a.profile !== primaryAccount?.profile),
  ].filter(Boolean);

  const results = [];
  for (const acc of accountsToCheck) {
    try {
      const zones = await loadHostedZones(acc);
      for (const z of zones) {
        results.push({ account: acc, zone: z });
      }
    } catch {
      // Ignore accounts without Route53 permissions
    }
  }
  return results;
};

/**
 * Find the best matching Route53 hosted zone for a domain
 * @param {string} domain
 * @param {Array<{ account: Object, zone: Object }>} allZones
 * @returns {{ account: Object, zone: Object } | null}
 */
export const matchDomainInZones = (domain, allZones) => {
  let best = null;
  for (const entry of allZones) {
    const z = entry.zone;
    const zName = z.Name || z.name || '';
    if (!domainMatchesZone(domain, zName)) continue;
    const isPrivate = Boolean(z.Config?.PrivateZone ?? z.isPrivate);
    if (!best) {
      best = entry;
    } else {
      const bestPrivate = Boolean(best.zone.Config?.PrivateZone ?? best.zone.isPrivate);
      const bestName = best.zone.Name || best.zone.name || '';
      if ((!isPrivate && bestPrivate) || (isPrivate === bestPrivate && zName.length > bestName.length)) {
        best = entry;
      }
    }
  }
  return best;
};

/**
 * Extract the domain portion of an SES identity (either a domain or email@domain)
 * @param {string} identity
 * @returns {string}
 */
export const extractDomainFromIdentity = (identity) => {
  const trimmed = (identity || '').trim().replace(/\.$/, '');
  const atIdx = trimmed.lastIndexOf('@');
  return atIdx >= 0 ? trimmed.slice(atIdx + 1) : trimmed;
};

/**
 * Get the Amazon SES inbound SMTP MX hostname for an AWS region
 * @param {string} [region='us-east-1']
 * @returns {string}
 */
export const getSesInboundMxHost = (region) => {
  const r = (region || '').trim() || 'us-east-1';
  return `inbound-smtp.${r}.amazonaws.com`;
};

/**
 * Get the Amazon SES inbound MX record value for an AWS region
 * @param {string} [region='us-east-1']
 * @returns {string}
 */
export const getSesInboundMxValue = (region) => `10 ${getSesInboundMxHost(region)}`;

/**
 * Find any existing MX record for a domain in a Route53 zone's records
 * @param {string} domain
 * @param {string} zoneName
 * @param {Array<{ name: string, type: string, value: string }>} records
 * @returns {string | null}
 */
export const findMxRecordInList = (domain, zoneName, records) => {
  const cleanDomain = extractDomainFromIdentity(domain).toLowerCase();
  const cleanZone = (zoneName || '').trim().replace(/\.$/, '').toLowerCase();
  if (!cleanDomain || !cleanZone) return null;
  const match = (records || []).find((r) => {
    if (r.type !== 'MX') return false;
    const recFqdn =
      !r.name || r.name === '@'
        ? cleanZone
        : `${r.name.toLowerCase()}.${cleanZone}`;
    return recFqdn === cleanDomain;
  });
  return match ? match.value || '' : null;
};

/**
 * Check whether an Amazon SES inbound MX record already exists for a domain
 * @param {string} domain
 * @param {string} zoneName
 * @param {string} region
 * @param {Array<{ name: string, type: string, value: string }>} records
 * @returns {boolean}
 */
export const checkSesMxRecordInList = (domain, zoneName, region, records) => {
  const existing = findMxRecordInList(domain, zoneName, records);
  if (!existing) return false;
  return existing.toLowerCase().includes(getSesInboundMxHost(region).toLowerCase());
};

/**
 * Check whether a DMARC TXT record (_dmarc.<domain>) already exists in a Route53 zone's records
 * @param {string} domain
 * @param {string} zoneName
 * @param {Array<{ name: string, type: string, value: string }>} records
 * @returns {boolean}
 */
export const checkDmarcRecordInList = (domain, zoneName, records) => {
  const cleanDomain = extractDomainFromIdentity(domain).toLowerCase();
  const cleanZone = (zoneName || '').trim().replace(/\.$/, '').toLowerCase();
  if (!cleanDomain || !cleanZone) return false;
  const expectedFqdn = `_dmarc.${cleanDomain}`;
  return (records || []).some((r) => {
    if (r.type !== 'TXT') return false;
    const recFqdn =
      !r.name || r.name === '@'
        ? cleanZone
        : `${r.name.toLowerCase()}.${cleanZone}`;
    return recFqdn === expectedFqdn && (r.value || '').toLowerCase().includes('v=dmarc1');
  });
};

/**
 * Check whether all Easy DKIM CNAME records for a domain already exist in a Route53 zone's records
 * @param {string} domain
 * @param {string} zoneName
 * @param {Array<string>} dkimTokens
 * @param {Array<{ name: string, type: string, value: string }>} records
 * @returns {boolean}
 */
export const checkDkimRecordsInList = (domain, zoneName, dkimTokens, records) => {
  if (!dkimTokens || dkimTokens.length === 0) return false;
  const cleanDomain = extractDomainFromIdentity(domain).toLowerCase();
  const cleanZone = (zoneName || '').trim().replace(/\.$/, '').toLowerCase();
  return dkimTokens.every((token) => {
    const t = (token || '').trim().toLowerCase();
    if (!t) return false;
    const expectedFqdn = `${t}._domainkey.${cleanDomain}`;
    return (records || []).some((r) => {
      if (r.type !== 'CNAME') return false;
      const recFqdn =
        !r.name || r.name === '@'
          ? cleanZone
          : `${r.name.toLowerCase()}.${cleanZone}`;
      return recFqdn === expectedFqdn;
    });
  });
};

/**
 * Upsert Easy DKIM CNAME records and/or DMARC TXT record for a domain into a Route53 hosted zone
 * @param {Object} zoneAccount
 * @param {string} zoneId
 * @param {string} domain
 * @param {Array<string>} dkimTokens
 * @param {boolean} [includeDmarc=true]
 * @returns {Promise<number>} Number of DNS records upserted
 */
export const upsertSesDnsRecords = async (
  zoneAccount,
  zoneId,
  domain,
  dkimTokens = [],
  includeDmarc = true
) => {
  const cleanDomain = extractDomainFromIdentity(domain);
  if (!cleanDomain) {
    throw new Error('Domain name is required.');
  }

  const validTokens = (dkimTokens || []).map((t) => t.trim()).filter(Boolean);
  const changes = validTokens.map((token) => ({
    Action: 'UPSERT',
    ResourceRecordSet: {
      Name: `${token}._domainkey.${cleanDomain}.`,
      Type: 'CNAME',
      TTL: 300,
      ResourceRecords: [{ Value: `${token}.dkim.amazonses.com` }],
    },
  }));

  if (includeDmarc) {
    changes.push({
      Action: 'UPSERT',
      ResourceRecordSet: {
        Name: `_dmarc.${cleanDomain}.`,
        Type: 'TXT',
        TTL: 300,
        ResourceRecords: [{ Value: '"v=DMARC1; p=none;"' }],
      },
    });
  }

  if (changes.length === 0) {
    throw new Error(`No DNS records to publish for "${cleanDomain}".`);
  }

  try {
    const client = createRoute53Client(zoneAccount);
    await client.send(
      new ChangeResourceRecordSetsCommand({
        HostedZoneId: zoneId,
        ChangeBatch: { Changes: changes },
      })
    );
    return changes.length;
  } catch (err) {
    throw new Error(`Failed publishing SES DNS records to Route53: ${err.message}`);
  }
};

/**
 * Upsert an Amazon SES inbound MX record (10 inbound-smtp.<region>.amazonaws.com) for a domain into Route53
 * @param {Object} zoneAccount
 * @param {string} zoneId
 * @param {string} domain
 * @param {string} region
 * @returns {Promise<string>} Published MX record value
 */
export const upsertSesMxRecord = async (zoneAccount, zoneId, domain, region) => {
  const cleanDomain = extractDomainFromIdentity(domain);
  if (!cleanDomain) {
    throw new Error('Domain name is required.');
  }
  const mxValue = getSesInboundMxValue(region);
  try {
    const client = createRoute53Client(zoneAccount);
    await client.send(
      new ChangeResourceRecordSetsCommand({
        HostedZoneId: zoneId,
        ChangeBatch: {
          Changes: [
            {
              Action: 'UPSERT',
              ResourceRecordSet: {
                Name: `${cleanDomain}.`,
                Type: 'MX',
                TTL: 300,
                ResourceRecords: [{ Value: mxValue }],
              },
            },
          ],
        },
      })
    );
    return mxValue;
  } catch (err) {
    throw new Error(`Failed publishing SES inbound MX record to Route53: ${err.message}`);
  }
};
