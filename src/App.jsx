import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Download,
  Loader2,
  PlugZap,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Target,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

const api = {
  async get(path) {
    const response = await fetch(path);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || 'Request failed');
    return payload;
  },
  async post(path, body) {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || 'Request failed');
    return payload;
  },
};

function formatDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function lastCompletedWeeks() {
  const today = new Date();
  const mondayIndex = (today.getDay() + 6) % 7;
  const currentEnd = new Date(today);
  currentEnd.setDate(today.getDate() - mondayIndex - 1);
  const currentStart = new Date(currentEnd);
  currentStart.setDate(currentEnd.getDate() - 6);
  const compareEnd = new Date(currentStart);
  compareEnd.setDate(currentStart.getDate() - 1);
  const compareStart = new Date(compareEnd);
  compareStart.setDate(compareEnd.getDate() - 6);

  return {
    start: formatDate(currentStart),
    end: formatDate(currentEnd),
    compareStart: formatDate(compareStart),
    compareEnd: formatDate(compareEnd),
  };
}

const defaultDates = lastCompletedWeeks();

const emptyProfile = {
  name: '',
  adAccountId: '',
  currency: 'NZD',
  hubspotSourceProperty: 'hs_analytics_source',
  hubspotSourceValue: 'PAID_SOCIAL',
  hubspotCampaignProperty: 'hs_analytics_source_data_2',
  hubspotContactDateProperty: 'createdate',
  hubspotDealDateProperty: 'createdate',
};

function money(value, currency = 'NZD') {
  return new Intl.NumberFormat('en-NZ', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  }).format(Number(value || 0));
}

function number(value) {
  return new Intl.NumberFormat('en-NZ').format(Number(value || 0));
}

function signed(value, formatter = number) {
  const normalized = Number(value || 0);
  const prefix = normalized > 0 ? '+' : normalized < 0 ? '-' : '';
  return `${prefix}${formatter(Math.abs(normalized))}`;
}

function percent(value) {
  return `${Number(value || 0).toFixed(2)}%`;
}

function statusTone(status) {
  if (status === 'live' || status === true) return 'success';
  if (status === 'demo') return 'warn';
  if (status === 'error' || status === false) return 'danger';
  return 'neutral';
}

export default function App() {
  const [status, setStatus] = useState(null);
  const [profiles, setProfiles] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [profileId, setProfileId] = useState('');
  const [profileDraft, setProfileDraft] = useState(emptyProfile);
  const [filters, setFilters] = useState({
    ...defaultDates,
    monthlyBudget: 25000,
  });
  const [report, setReport] = useState(null);
  const [query, setQuery] = useState('');
  const [actionFilter, setActionFilter] = useState('all');
  const [loading, setLoading] = useState(false);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const needsMetaReconnect = error.toLowerCase().includes('access token') || error.toLowerCase().includes('logged out');

  useEffect(() => {
    refreshBaseData();
  }, []);

  useEffect(() => {
    const selected = profiles.find((profile) => profile.id === profileId);
    if (selected) setProfileDraft(selected);
  }, [profileId, profiles]);

  async function refreshBaseData() {
    try {
      const [statusPayload, profilePayload] = await Promise.all([
        api.get('/api/status'),
        api.get('/api/profiles'),
      ]);
      setStatus(statusPayload);
      setProfiles(profilePayload.profiles || []);
      const defaultProfile = profilePayload.profiles?.[0];
      if (defaultProfile) {
        setProfileId(defaultProfile.id);
        setProfileDraft(defaultProfile);
      }
    } catch (requestError) {
      setError(friendlyErrorMessage(requestError.message));
    }
  }

  async function refreshAccounts() {
    setAccountsLoading(true);
    setError('');
    try {
      const payload = await api.get('/api/meta/accounts');
      setAccounts(payload.data || []);
      setMessage('Meta account list refreshed.');
    } catch (requestError) {
      setError(friendlyErrorMessage(requestError.message));
    } finally {
      setAccountsLoading(false);
    }
  }

  async function startMetaOAuth() {
    setError('');
    try {
      const payload = await api.get('/api/meta/oauth/start');
      window.location.assign(payload.authorizeUrl);
    } catch (requestError) {
      setError(friendlyErrorMessage(requestError.message));
    }
  }

  async function saveProfile() {
    setError('');
    try {
      const payload = await api.post('/api/profiles', profileDraft);
      setProfiles(payload.profiles || []);
      setProfileId(payload.profile.id);
      setMessage('Account profile saved.');
    } catch (requestError) {
      setError(friendlyErrorMessage(requestError.message));
    }
  }

  async function runReview() {
    setLoading(true);
    setError('');
    setMessage('');
    try {
      const selectedProfile = profiles.find((profile) => profile.id === profileId) || profileDraft;
      const payload = await api.post('/api/review', {
        profileId: selectedProfile.id,
        adAccountId: selectedProfile.adAccountId,
        ...filters,
        monthlyBudget: Number(filters.monthlyBudget || 0),
      });
      setReport(payload);
      setMessage(payload.mode === 'demo' ? 'Demo report generated because Meta is not configured yet.' : 'Weekly review refreshed.');
    } catch (requestError) {
      setError(friendlyErrorMessage(requestError.message));
    } finally {
      setLoading(false);
    }
  }

  const currency = report?.profile?.currency || profileDraft.currency || status?.currency || 'NZD';
  const campaigns = useMemo(() => {
    const source = report?.campaigns || [];
    return source
      .filter((campaign) => {
        if (actionFilter === 'all') return true;
        if (actionFilter === 'attention') return campaign.action.tone === 'danger' || campaign.action.tone === 'warn';
        if (actionFilter === 'scale') return campaign.action.tone === 'success';
        return true;
      })
      .filter((campaign) => {
        const needle = query.trim().toLowerCase();
        if (!needle) return true;
        return `${campaign.campaignName} ${campaign.objective} ${campaign.action.label}`
          .toLowerCase()
          .includes(needle);
      });
  }, [report, actionFilter, query]);

  const chartRows = campaigns.slice(0, 8).map((campaign) => ({
    name: compactCampaignName(campaign.campaignName),
    spend: Math.round(campaign.meta.currentSpend),
    contacts: campaign.hubspot.contacts,
    deals: campaign.hubspot.deals,
  }));

  function exportCsv() {
    if (!report?.campaigns?.length) return;
    const headers = [
      'Campaign',
      'Status',
      'Spend',
      'Clicks',
      'CTR',
      'Meta leads',
      'HubSpot contacts',
      'HubSpot deals',
      'Deal amount',
      'Cost per contact',
      'Cost per deal',
      'ROAS',
      'Action',
      'Insight',
    ];
    const rows = report.campaigns.map((campaign) => [
      campaign.campaignName,
      campaign.status,
      campaign.meta.currentSpend,
      campaign.meta.clicks,
      campaign.meta.ctr,
      campaign.meta.metaLeads,
      campaign.hubspot.contacts,
      campaign.hubspot.deals,
      campaign.hubspot.dealAmount,
      campaign.blended.costPerHubSpotContact,
      campaign.blended.costPerDeal,
      campaign.blended.returnOnAdSpend,
      campaign.action.label,
      campaign.action.summary,
    ]);
    const csv = [headers, ...rows]
      .map((row) => row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'weekly-meta-review.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">W</div>
          <div>
            <strong>Weekly Meta Review</strong>
            <span>Meta to HubSpot</span>
          </div>
        </div>
        <nav className="side-nav" aria-label="Workspace">
          <a className="active" href="#review"><BarChart3 size={17} /> Review</a>
          <a href="#accounts"><PlugZap size={17} /> Accounts</a>
          <a href="#mapping"><ShieldCheck size={17} /> Mapping</a>
        </nav>
        <ConnectionPanel status={status} report={report} />
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <h1>Weekly performance review</h1>
            <p>Compare Meta spend and campaign health against HubSpot contacts, deals, and revenue.</p>
          </div>
          <div className="top-actions">
            <button className="icon-button" type="button" onClick={refreshBaseData} aria-label="Refresh status">
              <RefreshCw size={18} />
            </button>
            <button className="secondary" type="button" onClick={exportCsv} disabled={!report?.campaigns?.length}>
              <Download size={17} /> CSV
            </button>
          </div>
        </header>

        {(message || error) && (
          <div
            className={`notice ${error ? 'danger' : 'success'} ${needsMetaReconnect ? 'clickable' : ''}`}
            onClick={needsMetaReconnect ? startMetaOAuth : undefined}
            role={needsMetaReconnect ? 'button' : undefined}
            tabIndex={needsMetaReconnect ? 0 : undefined}
            onKeyDown={(event) => {
              if (needsMetaReconnect && (event.key === 'Enter' || event.key === ' ')) {
                event.preventDefault();
                startMetaOAuth();
              }
            }}
          >
            <span>{error || message}</span>
            {needsMetaReconnect && (
              <button
                className="notice-action"
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  startMetaOAuth();
                }}
              >
                <PlugZap size={16} /> Reconnect Meta
              </button>
            )}
          </div>
        )}

        <section className="panel control-panel" id="accounts">
          <div className="panel-heading">
            <div>
              <h2>Account and week</h2>
              <p>Profiles let one Meta token support multiple ad accounts and HubSpot campaign mappings.</p>
            </div>
            <div className="inline-actions">
              <button className="secondary" type="button" onClick={refreshAccounts} disabled={accountsLoading}>
                {accountsLoading ? <Loader2 className="spin" size={17} /> : <RefreshCw size={17} />}
                Accounts
              </button>
              <button className="secondary" type="button" onClick={startMetaOAuth}>
                <PlugZap size={17} /> Meta OAuth
              </button>
            </div>
          </div>

          <div className="control-grid">
            <Field label="Profile">
              <select value={profileId} onChange={(event) => setProfileId(event.target.value)}>
                {profiles.map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    {profile.name} ({profile.adAccountId})
                  </option>
                ))}
                {!profiles.length && <option value="">Manual profile</option>}
              </select>
            </Field>
            <Field label="Profile name">
              <input
                value={profileDraft.name}
                onChange={(event) => setProfileDraft({ ...profileDraft, name: event.target.value })}
                placeholder="Example Meta account"
              />
            </Field>
            <Field label="Meta ad account">
              <input
                list="meta-accounts"
                value={profileDraft.adAccountId}
                onChange={(event) => setProfileDraft({ ...profileDraft, adAccountId: event.target.value })}
                placeholder="act_123456789"
              />
              <datalist id="meta-accounts">
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name}
                  </option>
                ))}
              </datalist>
            </Field>
            <Field label="Monthly budget">
              <input
                type="number"
                min="0"
                step="1"
                value={filters.monthlyBudget}
                onChange={(event) => setFilters({ ...filters, monthlyBudget: event.target.value })}
              />
            </Field>
            <Field label="Current start">
              <input type="date" value={filters.start} onChange={(event) => setFilters({ ...filters, start: event.target.value })} />
            </Field>
            <Field label="Current end">
              <input type="date" value={filters.end} onChange={(event) => setFilters({ ...filters, end: event.target.value })} />
            </Field>
            <Field label="Previous start">
              <input
                type="date"
                value={filters.compareStart}
                onChange={(event) => setFilters({ ...filters, compareStart: event.target.value })}
              />
            </Field>
            <Field label="Previous end">
              <input
                type="date"
                value={filters.compareEnd}
                onChange={(event) => setFilters({ ...filters, compareEnd: event.target.value })}
              />
            </Field>
          </div>

          <div className="panel-footer">
            <button className="secondary" type="button" onClick={saveProfile}>
              <Save size={17} /> Save profile
            </button>
            <button className="primary" type="button" onClick={runReview} disabled={loading}>
              {loading ? <Loader2 className="spin" size={18} /> : <TrendingUp size={18} />}
              Run review
            </button>
          </div>
        </section>

        <section className="mapping-strip" id="mapping">
          <Field label="HubSpot source property">
            <input
              value={profileDraft.hubspotSourceProperty}
              onChange={(event) => setProfileDraft({ ...profileDraft, hubspotSourceProperty: event.target.value })}
            />
          </Field>
          <Field label="Source value">
            <input
              value={profileDraft.hubspotSourceValue}
              onChange={(event) => setProfileDraft({ ...profileDraft, hubspotSourceValue: event.target.value })}
            />
          </Field>
          <Field label="Campaign property">
            <input
              value={profileDraft.hubspotCampaignProperty}
              onChange={(event) => setProfileDraft({ ...profileDraft, hubspotCampaignProperty: event.target.value })}
            />
          </Field>
          <Field label="Contact date field">
            <input
              value={profileDraft.hubspotContactDateProperty}
              onChange={(event) => setProfileDraft({ ...profileDraft, hubspotContactDateProperty: event.target.value })}
            />
          </Field>
          <Field label="Deal date field">
            <input
              value={profileDraft.hubspotDealDateProperty}
              onChange={(event) => setProfileDraft({ ...profileDraft, hubspotDealDateProperty: event.target.value })}
            />
          </Field>
        </section>

        <section className="kpi-grid" id="review">
          <KpiCard icon={Wallet} label="Meta spend" value={money(report?.totals?.currentSpend, currency)} delta={signed(report?.totals?.spendDelta, (value) => money(value, currency))} />
          <KpiCard icon={Users} label="HubSpot contacts" value={number(report?.totals?.contacts)} delta={signed(report?.totals?.contactDelta)} />
          <KpiCard icon={Target} label="HubSpot deals" value={number(report?.totals?.deals)} delta={signed(report?.totals?.dealDelta)} />
          <KpiCard icon={TrendingUp} label="Cost per deal" value={money(report?.totals?.costPerDeal, currency)} delta={`${number(report?.totals?.returnOnAdSpend)}x ROAS`} />
        </section>

        <section className="insight-grid">
          <div className="panel">
            <div className="panel-heading compact">
              <div>
                <h2>Executive summary</h2>
                <p>{report ? `Generated ${new Date(report.generatedAt).toLocaleString()}` : 'Ready when the first review runs.'}</p>
              </div>
              {report?.mode === 'demo' && <TonePill tone="warn">Demo mode</TonePill>}
            </div>
            <ol className="summary-list">
              {(report?.summary || ['Run a weekly review to populate spend, conversion, and action summaries.']).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ol>
          </div>

          <div className="panel">
            <div className="panel-heading compact">
              <div>
                <h2>Watchlist</h2>
                <p>Pacing, tracking, and creative risks.</p>
              </div>
            </div>
            <div className="watchlist">
              {(report?.watchlist || [{ tone: 'neutral', text: 'No watchlist yet.' }]).map((item) => (
                <div className={`watch-item ${item.tone}`} key={item.text}>
                  {item.tone === 'danger' ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}
                  <span>{item.text}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="panel chart-panel">
          <div className="panel-heading compact">
            <div>
              <h2>Spend to conversion view</h2>
              <p>Top campaigns by current spend, contacts, and deals.</p>
            </div>
          </div>
          <div className="chart-frame">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartRows} margin={{ top: 12, right: 20, left: 0, bottom: 10 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={false} height={14} />
                <YAxis yAxisId="left" tick={{ fontSize: 12 }} />
                <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 12 }} />
                <Tooltip formatter={(value, name) => (name === 'spend' ? money(value, currency) : number(value))} />
                <Legend />
                <Bar yAxisId="left" dataKey="spend" fill="#0f8b8d" radius={[4, 4, 0, 0]} />
                <Bar yAxisId="right" dataKey="contacts" fill="#e76f51" radius={[4, 4, 0, 0]} />
                <Bar yAxisId="right" dataKey="deals" fill="#2a9d8f" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="panel table-panel">
          <div className="panel-heading">
            <div>
              <h2>Campaign decisions</h2>
              <p>Meta delivery, HubSpot conversion, and recommended budget posture.</p>
            </div>
            <div className="table-tools">
              <div className="search-box">
                <Search size={16} />
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search campaigns" />
              </div>
              <div className="segmented">
                {[
                  ['all', 'All'],
                  ['attention', 'Attention'],
                  ['scale', 'Scale'],
                ].map(([value, label]) => (
                  <button
                    key={value}
                    className={actionFilter === value ? 'selected' : ''}
                    type="button"
                    onClick={() => setActionFilter(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <CampaignTable campaigns={campaigns} currency={currency} />
        </section>

        {!!report?.unmatchedHubSpot?.length && (
          <section className="panel">
            <div className="panel-heading compact">
              <div>
                <h2>Unmatched HubSpot conversions</h2>
                <p>These conversion groups did not match a Meta campaign name or ID.</p>
              </div>
            </div>
            <div className="unmatched-grid">
              {report.unmatchedHubSpot.map((item) => (
                <div className="unmatched" key={item.campaignKey}>
                  <strong>{item.campaign}</strong>
                  <span>{number(item.contacts)} contacts</span>
                  <span>{number(item.deals)} deals</span>
                  <span>{money(item.dealAmount, currency)}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

function compactCampaignName(name) {
  const cleaned = String(name || '').replace(/^Meta\s*\|\s*/i, '');
  return cleaned.length > 20 ? `${cleaned.slice(0, 17)}...` : cleaned;
}

function friendlyErrorMessage(message = '') {
  const text = String(message || 'Request failed');
  if (text.toLowerCase().includes('access token') || text.toLowerCase().includes('logged out')) {
    return 'Meta needs to be reconnected. The saved access token is no longer valid because the Meta user session was logged out.';
  }
  return text;
}

function Field({ label, children }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function ConnectionPanel({ status, report }) {
  const metaTone = statusTone(status?.meta?.configured);
  const hubspotTone = statusTone(status?.hubspot?.configured);
  const reportTone = statusTone(report?.connections?.hubspot?.status);
  return (
    <div className="connection-panel">
      <StatusRow label="Meta API" tone={metaTone} value={status?.meta?.configured ? status.meta.tokenSource || 'Configured' : 'Not configured'} />
      <StatusRow label="HubSpot API" tone={hubspotTone} value={status?.hubspot?.configured ? status.hubspot.authMode : 'Not configured'} />
      <StatusRow label="Report data" tone={reportTone} value={report?.connections?.hubspot?.status || 'Waiting'} />
    </div>
  );
}

function StatusRow({ label, value, tone }) {
  return (
    <div className="status-row">
      <span className={`status-dot ${tone}`} />
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function KpiCard({ icon: Icon, label, value, delta }) {
  return (
    <div className="kpi-card">
      <div className="kpi-icon"><Icon size={18} /></div>
      <span>{label}</span>
      <strong>{value || '-'}</strong>
      <small>{delta || '0'}</small>
    </div>
  );
}

function TonePill({ tone, children }) {
  return <span className={`tone-pill ${tone}`}>{children}</span>;
}

function CampaignTable({ campaigns, currency }) {
  if (!campaigns.length) {
    return <div className="empty-state">Run the review or adjust filters to see campaign rows.</div>;
  }

  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Campaign</th>
            <th>Action</th>
            <th>Spend</th>
            <th>Clicks</th>
            <th>CTR</th>
            <th>Meta leads</th>
            <th>HubSpot contacts</th>
            <th>Deals</th>
            <th>Deal amount</th>
            <th>Cost / contact</th>
            <th>Cost / deal</th>
            <th>ROAS</th>
            <th>Insight</th>
          </tr>
        </thead>
        <tbody>
          {campaigns.map((campaign) => (
            <tr key={campaign.campaignId}>
              <td>
                <strong>{campaign.campaignName}</strong>
                <span>{campaign.objective || 'No objective'} · {campaign.status || 'Unknown'}</span>
              </td>
              <td><TonePill tone={campaign.action.tone}>{campaign.action.label}</TonePill></td>
              <td>
                {money(campaign.meta.currentSpend, currency)}
                <small>{signed(campaign.meta.spendDelta, (value) => money(value, currency))}</small>
              </td>
              <td>{number(campaign.meta.clicks)}</td>
              <td>{percent(campaign.meta.ctr)}</td>
              <td>
                {number(campaign.meta.metaLeads)}
                <small>{signed(campaign.meta.metaLeadDelta)}</small>
              </td>
              <td>
                {number(campaign.hubspot.contacts)}
                <small>{signed(campaign.hubspot.contactDelta)}</small>
              </td>
              <td>
                {number(campaign.hubspot.deals)}
                <small>{signed(campaign.hubspot.dealDelta)}</small>
              </td>
              <td>{money(campaign.hubspot.dealAmount, currency)}</td>
              <td>{money(campaign.blended.costPerHubSpotContact, currency)}</td>
              <td>{money(campaign.blended.costPerDeal, currency)}</td>
              <td>{number(campaign.blended.returnOnAdSpend)}x</td>
              <td className="insight-cell">{campaign.action.summary}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
