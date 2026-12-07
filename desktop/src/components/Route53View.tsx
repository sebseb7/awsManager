import React, { useEffect, useState } from 'react';
import { ArrowLeft, Globe, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { AwsProfile, DnsRecord, HostedZone } from '../types';

interface Props {
  account: AwsProfile;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

const RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'CAA', 'HTTPS'];

function validateAndFormatCaaLines(raw: string): string {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    throw new Error('Record value is required.');
  }
  const normalized = lines.map((line) => {
    const firstWs = line.search(/\s/);
    if (firstWs < 0) {
      throw new Error(
        `Invalid CAA record value "${line}". Expected format: <flags> <tag> "<value>" (e.g. 0 issue "letsencrypt.org").`
      );
    }
    const flagsTok = line.slice(0, firstWs);
    const afterFlags = line.slice(firstWs).trimStart();
    const secondWs = afterFlags.search(/\s/);
    if (secondWs < 0) {
      throw new Error(
        `Invalid CAA record value "${line}". Expected format: <flags> <tag> "<value>" (e.g. 0 issue "letsencrypt.org").`
      );
    }
    const tagTok = afterFlags.slice(0, secondWs);
    const valTok = afterFlags.slice(secondWs).trim();
    if (!valTok) {
      throw new Error(
        `Invalid CAA record value "${line}". Expected format: <flags> <tag> "<value>" (e.g. 0 issue "letsencrypt.org").`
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
    let normalizedVal: string;
    if (valTok.length >= 2 && valTok.startsWith('"') && valTok.endsWith('"')) {
      normalizedVal = valTok;
    } else if (valTok.includes('"')) {
      throw new Error(
        `Invalid CAA value "${valTok}". Double quotes must wrap the entire value or be omitted.`
      );
    } else {
      normalizedVal = `"${valTok}"`;
    }
    return `${flagsNum} ${tagLower} ${normalizedVal}`;
  });
  return normalized.join('\n');
}

function validateAndFormatHttpsLines(raw: string): string {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    throw new Error('Record value is required.');
  }
  const normalized = lines.map((line) => {
    const firstWs = line.search(/\s/);
    if (firstWs < 0) {
      throw new Error(
        `Invalid HTTPS record value "${line}". Expected format: <priority> <target> [params] (e.g. 1 . alpn="h3,h2").`
      );
    }
    const priorityTok = line.slice(0, firstWs);
    const afterPriority = line.slice(firstWs).trimStart();
    if (!afterPriority) {
      throw new Error(
        `Invalid HTTPS record value "${line}". Expected format: <priority> <target> [params] (e.g. 1 . alpn="h3,h2").`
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
        `Invalid HTTPS record value "${line}". Expected format: <priority> <target> [params] (e.g. 1 . alpn="h3,h2").`
      );
    }
    if (priorityNum === 0 && paramsTok) {
      throw new Error(
        'HTTPS AliasMode (priority 0) must not include SvcParams. Use priority 1-65535 for ServiceMode (e.g. 1 . alpn="h3,h2").'
      );
    }
    return paramsTok ? `${priorityNum} ${targetTok} ${paramsTok}` : `${priorityNum} ${targetTok}`;
  });
  return normalized.join('\n');
}

export const Route53View: React.FC<Props> = ({ account, onError, onSuccess }) => {
  const [zones, setZones] = useState<HostedZone[]>([]);
  const [selectedZone, setSelectedZone] = useState<HostedZone | null>(null);
  const [records, setRecords] = useState<DnsRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');

  const [showAdd, setShowAdd] = useState(false);
  const [newRec, setNewRec] = useState<DnsRecord>({
    name: '',
    type: 'A',
    value: '',
    ttl: 300,
  });
  const [deleteTarget, setDeleteTarget] = useState<DnsRecord | null>(null);

  const loadZones = async () => {
    setLoading(true);
    try {
      const data = await api.listHostedZones(account.profile);
      setZones(data);
    } catch (e) {
      onError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const loadRecords = async (zone: HostedZone) => {
    setLoading(true);
    try {
      const data = await api.listDnsRecords(account.profile, zone.id, zone.name);
      setRecords(data);
    } catch (e) {
      onError(String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setSelectedZone(null);
    setRecords([]);
    setSearch('');
    loadZones();
  }, [account.profile, account.region]);

  const handleOpenZone = (zone: HostedZone) => {
    setSelectedZone(zone);
    setSearch('');
    loadRecords(zone);
  };

  const handleCreateRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedZone) return;
    if (!newRec.value.trim()) {
      onError('Record value is required.');
      return;
    }
    let recordToCreate = newRec;
    if (newRec.type === 'CAA') {
      try {
        recordToCreate = {
          ...newRec,
          value: validateAndFormatCaaLines(newRec.value),
        };
      } catch (err) {
        onError(err instanceof Error ? err.message : String(err));
        return;
      }
    } else if (newRec.type === 'HTTPS') {
      try {
        recordToCreate = {
          ...newRec,
          value: validateAndFormatHttpsLines(newRec.value),
        };
      } catch (err) {
        onError(err instanceof Error ? err.message : String(err));
        return;
      }
    }
    setLoading(true);
    try {
      await api.createDnsRecord(account.profile, selectedZone.id, selectedZone.name, recordToCreate);
      setShowAdd(false);
      setNewRec({ name: '', type: 'A', value: '', ttl: 300 });
      onSuccess(`Created ${recordToCreate.type} record successfully.`);
      await loadRecords(selectedZone);
    } catch (err) {
      onError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteRecord = async () => {
    if (!selectedZone || !deleteTarget) return;
    setLoading(true);
    try {
      await api.deleteDnsRecord(account.profile, selectedZone.id, selectedZone.name, deleteTarget);
      onSuccess(`Deleted ${deleteTarget.type} record "${deleteTarget.name}".`);
      setDeleteTarget(null);
      await loadRecords(selectedZone);
    } catch (err) {
      onError(String(err));
    } finally {
      setLoading(false);
    }
  };

  if (!selectedZone) {
    const filteredZones = zones.filter((z) =>
      z.name.toLowerCase().includes(search.toLowerCase())
    );
    return (
      <div>
        <div className="toolbar">
          <div className="toolbar-group">
            <input
              className="search-input"
              placeholder="Filter hosted zones..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <button className="btn" onClick={loadZones} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>

        <div className="card">
          {loading && zones.length === 0 ? (
            <div className="empty-state">Loading hosted zones...</div>
          ) : filteredZones.length === 0 ? (
            <div className="empty-state">
              <h3>No hosted zones found</h3>
              <p>No Route53 hosted zones were returned for profile "{account.profile}".</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Domain Name</th>
                    <th>Zone ID</th>
                    <th>Records</th>
                    <th>Visibility</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredZones.map((zone) => (
                    <tr
                      key={zone.id}
                      className="clickable-row"
                      onClick={() => handleOpenZone(zone)}
                    >
                      <td style={{ fontWeight: 600 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          <Globe size={14} color="var(--accent)" />
                          {zone.name}
                        </span>
                      </td>
                      <td className="mono">{zone.id}</td>
                      <td>{zone.recordCount}</td>
                      <td>
                        <span className={`badge ${zone.isPrivate ? 'badge-blue' : 'badge-green'}`}>
                          {zone.isPrivate ? 'Private' : 'Public'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    );
  }

  const filteredRecords = records.filter(
    (r) =>
      r.name.toLowerCase().includes(search.toLowerCase()) ||
      r.type.toLowerCase().includes(search.toLowerCase()) ||
      r.value.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div>
      <div className="toolbar">
        <div className="toolbar-group">
          <button className="btn" onClick={() => setSelectedZone(null)}>
            <ArrowLeft size={14} /> Zones
          </button>
          <span style={{ fontWeight: 600 }}>{selectedZone.name}</span>
          <input
            className="search-input"
            placeholder="Filter records..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="toolbar-group">
          <button className="btn" onClick={() => loadRecords(selectedZone)} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
          <button className="btn btn-primary" onClick={() => setShowAdd(true)}>
            <Plus size={14} /> Add Record
          </button>
        </div>
      </div>

      <div className="card">
        {loading && records.length === 0 ? (
          <div className="empty-state">Loading DNS records...</div>
        ) : filteredRecords.length === 0 ? (
          <div className="empty-state">
            <h3>No DNS records found</h3>
            <p>Add an A, AAAA, CNAME, MX, TXT, NS, CAA, or HTTPS record to get started.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Type</th>
                  <th>Value</th>
                  <th>TTL</th>
                  <th style={{ width: 90 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredRecords.map((rec, idx) => (
                  <tr key={`${rec.name}-${rec.type}-${idx}`}>
                    <td className="mono" style={{ fontWeight: 600 }}>
                      {rec.name}
                    </td>
                    <td>
                      <span className="badge badge-type">{rec.type}</span>
                    </td>
                    <td className="mono" style={{ maxWidth: 420, wordBreak: 'break-all' }}>
                      {rec.value}
                    </td>
                    <td className="mono">{rec.ttl}</td>
                    <td>
                      <button
                        className="btn btn-danger btn-sm"
                        onClick={() => setDeleteTarget(rec)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showAdd && (
        <div className="modal-backdrop">
          <form className="modal" onSubmit={handleCreateRecord}>
            <div className="modal-header">
              <h3>Add DNS Record — {selectedZone.name}</h3>
            </div>
            <div className="modal-body">
              <div className="field-row">
                <div className="field">
                  <label>Record Type</label>
                  <select
                    aria-label="Record Type"
                    value={newRec.type}
                    onChange={(e) => setNewRec((p) => ({ ...p, type: e.target.value }))}
                  >
                    {RECORD_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>TTL (seconds)</label>
                  <input
                    type="number"
                    min={1}
                    value={newRec.ttl}
                    onChange={(e) =>
                      setNewRec((p) => ({ ...p, ttl: parseInt(e.target.value || '300', 10) }))
                    }
                  />
                </div>
              </div>
              <div className="field">
                <label>Name (leave blank or @ for zone apex)</label>
                <input
                  placeholder="www"
                  value={newRec.name}
                  onChange={(e) => setNewRec((p) => ({ ...p, name: e.target.value }))}
                />
              </div>
              <div className="field">
                <label>Value</label>
                {newRec.type === 'CAA' ? (
                  <>
                    <textarea
                      aria-label="Record Value"
                      className="mono"
                      rows={3}
                      placeholder={'0 issue "letsencrypt.org"\n0 issuewild ";"'}
                      value={newRec.value}
                      onChange={(e) => setNewRec((p) => ({ ...p, value: e.target.value }))}
                      required
                    />
                    <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      Format: &lt;flags&gt; &lt;tag&gt; "&lt;value&gt;" — one per line for multiple CAA entries (tags: issue, issuewild, iodef).
                    </span>
                  </>
                ) : newRec.type === 'HTTPS' ? (
                  <>
                    <textarea
                      aria-label="Record Value"
                      className="mono"
                      rows={3}
                      placeholder={'1 . alpn="h3,h2"\n1 . alpn="h3,h2" ipv4hint="203.0.113.10"'}
                      value={newRec.value}
                      onChange={(e) => setNewRec((p) => ({ ...p, value: e.target.value }))}
                      required
                    />
                    <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      Format: &lt;priority&gt; &lt;target&gt; [params] — e.g. 1 . alpn="h3,h2" for HTTP/3 (priority 0 for AliasMode, 1–65535 for ServiceMode; one per line).
                    </span>
                  </>
                ) : (
                  <input
                    aria-label="Record Value"
                    placeholder={
                      newRec.type === 'A'
                        ? '203.0.113.10'
                        : newRec.type === 'AAAA'
                        ? '2001:db8::1'
                        : newRec.type === 'MX'
                        ? '10 mail.example.com.'
                        : newRec.type === 'TXT'
                        ? '"v=spf1 include:_spf.example.com ~all"'
                        : 'target.example.com'
                    }
                    value={newRec.value}
                    onChange={(e) => setNewRec((p) => ({ ...p, value: e.target.value }))}
                    required
                  />
                )}
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn" onClick={() => setShowAdd(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={loading}>
                Create Record
              </button>
            </div>
          </form>
        </div>
      )}

      {deleteTarget && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <h3>Delete DNS Record</h3>
            </div>
            <div className="modal-body">
              <p>
                Are you sure you want to delete the <strong>{deleteTarget.type}</strong> record{' '}
                <code className="mono">{deleteTarget.name}</code> ({deleteTarget.value})?
              </p>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setDeleteTarget(null)}>
                Cancel
              </button>
              <button className="btn btn-danger" onClick={handleDeleteRecord} disabled={loading}>
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
