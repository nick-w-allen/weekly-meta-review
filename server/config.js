import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) {
    return;
  }

  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/u);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }

    const separatorIndex = line.indexOf('=');
    if (separatorIndex === -1) {
      continue;
    }

    const key = line.slice(0, separatorIndex).trim();
    const value = line.slice(separatorIndex + 1).trim();
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadDotEnv(path.join(repoRoot, '.env'));

const port = Number(process.env.PORT || 4188);
const hubspotToken = process.env.HUBSPOT_SERVICE_KEY || process.env.HUBSPOT_PRIVATE_APP_TOKEN || '';

export const config = {
  repoRoot,
  port,
  currency: process.env.DEFAULT_CURRENCY || 'NZD',
  storageDir: path.join(repoRoot, '.local'),
  meta: {
    baseUrl: (process.env.META_GRAPH_BASE_URL || 'https://graph.facebook.com').replace(/\/+$/u, ''),
    authBaseUrl: (process.env.META_AUTH_BASE_URL || 'https://www.facebook.com').replace(/\/+$/u, ''),
    graphVersion: process.env.META_GRAPH_VERSION || 'v23.0',
    accessToken: process.env.META_ACCESS_TOKEN || '',
    appId: process.env.META_APP_ID || '',
    appSecret: process.env.META_APP_SECRET || '',
    redirectUri:
      process.env.META_REDIRECT_URI || `http://localhost:${port}/api/meta/oauth/callback`,
    oauthScopes:
      process.env.META_OAUTH_SCOPES ||
      'ads_management,ads_read,pages_show_list,pages_read_engagement,instagram_basic',
    adAccountId: process.env.META_AD_ACCOUNT_ID || '',
    tokenStorePath: path.join(repoRoot, '.local', 'meta-oauth.json'),
  },
  hubspot: {
    baseUrl: (process.env.HUBSPOT_BASE_URL || 'https://api.hubapi.com').replace(/\/+$/u, ''),
    token: hubspotToken,
    authMode: process.env.HUBSPOT_SERVICE_KEY
      ? 'service-key'
      : process.env.HUBSPOT_PRIVATE_APP_TOKEN
        ? 'private-app-token'
        : 'missing',
    sourceProperty: process.env.HUBSPOT_SOURCE_PROPERTY || 'hs_analytics_source',
    sourceValue: process.env.HUBSPOT_SOURCE_VALUE || 'PAID_SOCIAL',
    campaignProperty: process.env.HUBSPOT_CAMPAIGN_PROPERTY || 'hs_analytics_source_data_2',
    contactDateProperty: process.env.HUBSPOT_CONTACT_DATE_PROPERTY || 'createdate',
    dealDateProperty: process.env.HUBSPOT_DEAL_DATE_PROPERTY || 'createdate',
  },
};

export function publicStatus() {
  return {
    port: config.port,
    currency: config.currency,
    meta: {
      configured: Boolean(config.meta.accessToken || readStoredMetaTokenShallow()),
      oauthConfigured: Boolean(config.meta.appId && config.meta.appSecret),
      defaultAdAccountId: config.meta.adAccountId || null,
      graphVersion: config.meta.graphVersion,
    },
    hubspot: {
      configured: Boolean(config.hubspot.token),
      authMode: config.hubspot.authMode,
      sourceProperty: config.hubspot.sourceProperty,
      sourceValue: config.hubspot.sourceValue,
      campaignProperty: config.hubspot.campaignProperty,
    },
  };
}

function readStoredMetaTokenShallow() {
  try {
    if (!fs.existsSync(config.meta.tokenStorePath)) {
      return null;
    }
    const parsed = JSON.parse(fs.readFileSync(config.meta.tokenStorePath, 'utf8'));
    return parsed?.accessToken || null;
  } catch {
    return null;
  }
}
