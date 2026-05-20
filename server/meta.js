import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';

const oauthStateStore = new Map();

function ensureTokenDir() {
  fs.mkdirSync(path.dirname(config.meta.tokenStorePath), { recursive: true });
}

function readStoredMetaToken() {
  try {
    if (!fs.existsSync(config.meta.tokenStorePath)) {
      return null;
    }

    const parsed = JSON.parse(fs.readFileSync(config.meta.tokenStorePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeStoredMetaToken(payload) {
  ensureTokenDir();
  fs.writeFileSync(config.meta.tokenStorePath, JSON.stringify(payload, null, 2));
}

function getMetaAccessToken() {
  return readStoredMetaToken()?.accessToken || config.meta.accessToken || '';
}

function assertMetaConfigured() {
  if (!getMetaAccessToken()) {
    const error = new Error('Meta is not configured. Set META_ACCESS_TOKEN or complete Meta OAuth.');
    error.statusCode = 503;
    throw error;
  }
}

export function normalizeAdAccountId(adAccountId = '') {
  const normalized = String(adAccountId || config.meta.adAccountId || '').trim();
  if (!normalized) {
    const error = new Error('Meta ad account ID is required.');
    error.statusCode = 400;
    throw error;
  }

  return normalized.startsWith('act_') ? normalized : `act_${normalized}`;
}

function buildMetaUrl(pathname, query = {}) {
  const url = new URL(
    `${config.meta.baseUrl}/${config.meta.graphVersion}/${String(pathname).replace(/^\/+/u, '')}`
  );

  for (const [key, value] of Object.entries(query || {})) {
    if (value === undefined || value === null || value === '') {
      continue;
    }
    url.searchParams.set(key, String(value));
  }

  url.searchParams.set('access_token', getMetaAccessToken());
  return url;
}

async function metaRequest(method, pathname, params = {}) {
  assertMetaConfigured();

  const response = await fetch(buildMetaUrl(pathname, method === 'GET' ? params : {}), {
    method,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: method === 'GET' ? undefined : new URLSearchParams(params).toString(),
  });

  const text = await response.text();
  let data = null;

  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }

  if (!response.ok || data?.error) {
    const error = new Error(
      data?.error?.message || data?.message || `Meta request failed with ${response.status}.`
    );
    error.statusCode = response.status || 500;
    error.details = data;
    throw error;
  }

  return data;
}

export function getMetaConnectionSummary() {
  const stored = readStoredMetaToken();
  return {
    configured: Boolean(getMetaAccessToken()),
    oauthConfigured: Boolean(config.meta.appId && config.meta.appSecret),
    tokenSource: stored?.accessToken ? 'stored-oauth-token' : config.meta.accessToken ? 'env-token' : 'missing',
    expiresAt: stored?.expiresAt || null,
    userId: stored?.userId || null,
    graphVersion: config.meta.graphVersion,
  };
}

export function createMetaOAuthSession() {
  if (!config.meta.appId || !config.meta.appSecret) {
    const error = new Error('Set META_APP_ID and META_APP_SECRET before starting Meta OAuth.');
    error.statusCode = 400;
    throw error;
  }

  const state = crypto.randomBytes(16).toString('hex');
  oauthStateStore.set(state, { createdAt: Date.now() });

  const url = new URL(`${config.meta.authBaseUrl}/${config.meta.graphVersion}/dialog/oauth`);
  url.searchParams.set('client_id', config.meta.appId);
  url.searchParams.set('redirect_uri', config.meta.redirectUri);
  url.searchParams.set('state', state);
  url.searchParams.set('scope', config.meta.oauthScopes);
  return { authorizeUrl: url.toString(), state };
}

async function exchangeMetaCodeForToken(code) {
  const url = new URL(`${config.meta.baseUrl}/${config.meta.graphVersion}/oauth/access_token`);
  url.searchParams.set('client_id', config.meta.appId);
  url.searchParams.set('client_secret', config.meta.appSecret);
  url.searchParams.set('redirect_uri', config.meta.redirectUri);
  url.searchParams.set('code', code);

  const response = await fetch(url);
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.error) {
    const error = new Error(data?.error?.message || 'Meta OAuth token exchange failed.');
    error.statusCode = response.status || 500;
    error.details = data;
    throw error;
  }

  return data;
}

async function exchangeForLongLivedToken(shortLivedToken) {
  const url = new URL(`${config.meta.baseUrl}/${config.meta.graphVersion}/oauth/access_token`);
  url.searchParams.set('grant_type', 'fb_exchange_token');
  url.searchParams.set('client_id', config.meta.appId);
  url.searchParams.set('client_secret', config.meta.appSecret);
  url.searchParams.set('fb_exchange_token', shortLivedToken);

  const response = await fetch(url);
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.error) {
    const error = new Error(data?.error?.message || 'Meta long-lived token exchange failed.');
    error.statusCode = response.status || 500;
    error.details = data;
    throw error;
  }

  return data;
}

async function debugToken(accessToken) {
  if (!config.meta.appId || !config.meta.appSecret) {
    return null;
  }

  const url = new URL(`${config.meta.baseUrl}/${config.meta.graphVersion}/debug_token`);
  url.searchParams.set('input_token', accessToken);
  url.searchParams.set('access_token', `${config.meta.appId}|${config.meta.appSecret}`);
  const response = await fetch(url);
  return response.json().catch(() => null);
}

export async function handleMetaOAuthCallback(query = {}) {
  const code = String(query.code || '').trim();
  const state = String(query.state || '').trim();

  if (!code || !state || !oauthStateStore.has(state)) {
    const error = new Error('Meta OAuth callback is missing a valid code or state.');
    error.statusCode = 400;
    throw error;
  }

  oauthStateStore.delete(state);
  const shortLived = await exchangeMetaCodeForToken(code);
  const longLived = await exchangeForLongLivedToken(shortLived.access_token);
  const tokenInfo = await debugToken(longLived.access_token);
  const issuedAt = new Date().toISOString();
  const expiresIn = Number(longLived.expires_in || shortLived.expires_in || 0);
  const stored = {
    accessToken: longLived.access_token,
    tokenType: longLived.token_type || shortLived.token_type || 'bearer',
    expiresIn,
    issuedAt,
    expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000).toISOString() : null,
    scope: Array.isArray(tokenInfo?.data?.scopes) ? tokenInfo.data.scopes : [],
    userId: tokenInfo?.data?.user_id || null,
  };

  writeStoredMetaToken(stored);
  return stored;
}

export async function listMetaAdAccounts() {
  return metaRequest('GET', 'me/adaccounts', {
    limit: 200,
    fields: 'id,name,account_id,currency,timezone_name,account_status',
  });
}

function parseNumericMetric(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function extractActionCount(actions, keys) {
  const wanted = new Set(keys.map((key) => String(key).toLowerCase()));
  return (Array.isArray(actions) ? actions : []).reduce((sum, action) => {
    const type = String(action?.action_type || '').toLowerCase();
    if (!wanted.has(type)) {
      return sum;
    }
    return sum + parseNumericMetric(action?.value);
  }, 0);
}

function summarizeInsightRow(row = {}) {
  const spend = parseNumericMetric(row.spend);
  const impressions = parseNumericMetric(row.impressions);
  const reach = parseNumericMetric(row.reach);
  const clicks = parseNumericMetric(row.clicks);
  const ctr = parseNumericMetric(row.ctr);
  const cpc = parseNumericMetric(row.cpc);
  const cpm = parseNumericMetric(row.cpm);
  const frequency = parseNumericMetric(row.frequency);
  const actions = Array.isArray(row.actions) ? row.actions : [];
  const leads = extractActionCount(actions, [
    'lead',
    'onsite_conversion.lead_grouped',
    'onsite_web_lead',
    'offsite_conversion.fb_pixel_lead',
  ]);
  const purchases = extractActionCount(actions, [
    'purchase',
    'omni_purchase',
    'offsite_conversion.fb_pixel_purchase',
  ]);

  return {
    campaignId: String(row.campaign_id || '').trim(),
    campaignName: String(row.campaign_name || '').trim() || 'Unknown',
    spend,
    impressions,
    reach,
    clicks,
    ctr,
    cpc,
    cpm,
    frequency,
    leads,
    purchases,
  };
}

function mergeCampaignMaps(currentMap, previousMap, campaignDetails) {
  const keys = new Set([...currentMap.keys(), ...previousMap.keys(), ...campaignDetails.keys()]);
  return Array.from(keys).map((campaignId) => {
    const current = currentMap.get(campaignId) || summarizeInsightRow({});
    const previous = previousMap.get(campaignId) || summarizeInsightRow({});
    const detail = campaignDetails.get(campaignId) || {};

    return {
      campaignId,
      campaignName: detail.name || current.campaignName || previous.campaignName || 'Unknown',
      objective: detail.objective || '',
      status: detail.effective_status || detail.status || '',
      current,
      previous,
      deltas: {
        spend: current.spend - previous.spend,
        impressions: current.impressions - previous.impressions,
        clicks: current.clicks - previous.clicks,
        leads: current.leads - previous.leads,
        purchases: current.purchases - previous.purchases,
        ctr: current.ctr - previous.ctr,
        cpc: current.cpc - previous.cpc,
        cpm: current.cpm - previous.cpm,
        frequency: current.frequency - previous.frequency,
      },
    };
  });
}

function sumMetrics(rows, selector) {
  return rows.reduce((sum, row) => sum + selector(row), 0);
}

export async function listMetaCampaigns(adAccountId, query = {}) {
  const normalizedAccountId = normalizeAdAccountId(adAccountId);
  return metaRequest('GET', `${normalizedAccountId}/campaigns`, {
    limit: query.limit || 200,
    fields:
      query.fields ||
      'id,name,objective,status,effective_status,daily_budget,lifetime_budget,created_time,updated_time',
  });
}

export async function getMetaAdAccountInsights(adAccountId, query = {}) {
  const normalizedAccountId = normalizeAdAccountId(adAccountId);
  return metaRequest('GET', `${normalizedAccountId}/insights`, {
    level: query.level || 'campaign',
    time_range: query.time_range,
    limit: query.limit || 500,
    fields:
      query.fields ||
      [
        'campaign_id',
        'campaign_name',
        'spend',
        'impressions',
        'reach',
        'clicks',
        'ctr',
        'cpc',
        'cpm',
        'frequency',
        'actions',
      ].join(','),
  });
}

export async function getMetaWeeklyReview({
  adAccountId = config.meta.adAccountId,
  start,
  end,
  compareStart,
  compareEnd,
} = {}) {
  if (!start || !end || !compareStart || !compareEnd) {
    const error = new Error('start, end, compareStart, and compareEnd are required.');
    error.statusCode = 400;
    throw error;
  }

  const normalizedAccountId = normalizeAdAccountId(adAccountId);
  const [campaignsPayload, currentInsightsPayload, previousInsightsPayload] = await Promise.all([
    listMetaCampaigns(normalizedAccountId, {}),
    getMetaAdAccountInsights(normalizedAccountId, {
      time_range: JSON.stringify({ since: start, until: end }),
    }),
    getMetaAdAccountInsights(normalizedAccountId, {
      time_range: JSON.stringify({ since: compareStart, until: compareEnd }),
    }),
  ]);

  const campaigns = Array.isArray(campaignsPayload?.data) ? campaignsPayload.data : [];
  const campaignDetails = new Map(
    campaigns.map((campaign) => [
      String(campaign.id || '').trim(),
      {
        name: String(campaign.name || '').trim(),
        objective: String(campaign.objective || '').trim(),
        status: String(campaign.status || '').trim(),
        effective_status: String(campaign.effective_status || '').trim(),
      },
    ])
  );

  const currentInsights = Array.isArray(currentInsightsPayload?.data)
    ? currentInsightsPayload.data.map(summarizeInsightRow)
    : [];
  const previousInsights = Array.isArray(previousInsightsPayload?.data)
    ? previousInsightsPayload.data.map(summarizeInsightRow)
    : [];
  const currentMap = new Map(currentInsights.map((row) => [row.campaignId, row]));
  const previousMap = new Map(previousInsights.map((row) => [row.campaignId, row]));
  const campaignsMerged = mergeCampaignMaps(currentMap, previousMap, campaignDetails)
    .filter((row) => row.campaignId || row.campaignName !== 'Unknown')
    .sort((left, right) => right.current.spend - left.current.spend || right.current.clicks - left.current.clicks);

  return {
    accountId: normalizedAccountId,
    windows: {
      current: { start, end },
      previous: { start: compareStart, end: compareEnd },
    },
    totals: {
      currentSpend: sumMetrics(campaignsMerged, (row) => row.current.spend),
      previousSpend: sumMetrics(campaignsMerged, (row) => row.previous.spend),
      currentImpressions: sumMetrics(campaignsMerged, (row) => row.current.impressions),
      previousImpressions: sumMetrics(campaignsMerged, (row) => row.previous.impressions),
      currentClicks: sumMetrics(campaignsMerged, (row) => row.current.clicks),
      previousClicks: sumMetrics(campaignsMerged, (row) => row.previous.clicks),
      currentLeads: sumMetrics(campaignsMerged, (row) => row.current.leads),
      previousLeads: sumMetrics(campaignsMerged, (row) => row.previous.leads),
      currentPurchases: sumMetrics(campaignsMerged, (row) => row.current.purchases),
      previousPurchases: sumMetrics(campaignsMerged, (row) => row.previous.purchases),
    },
    campaigns: campaignsMerged,
  };
}
