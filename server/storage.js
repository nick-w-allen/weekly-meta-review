import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';

const profilesPath = path.join(config.storageDir, 'account-profiles.json');

function ensureStorageDir() {
  fs.mkdirSync(config.storageDir, { recursive: true });
}

function slugify(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function normalizeAdAccountId(adAccountId = '') {
  const normalized = String(adAccountId || '').trim();
  if (!normalized) {
    return '';
  }
  return normalized.startsWith('act_') ? normalized : `act_${normalized}`;
}

function defaultProfiles() {
  const defaultAdAccountId = normalizeAdAccountId(config.meta.adAccountId);
  if (!defaultAdAccountId) {
    return [];
  }

  return [
    {
      id: 'default-meta-account',
      name: 'Default Meta account',
      adAccountId: defaultAdAccountId,
      currency: config.currency,
      hubspotSourceProperty: config.hubspot.sourceProperty,
      hubspotSourceValue: config.hubspot.sourceValue,
      hubspotCampaignProperty: config.hubspot.campaignProperty,
      hubspotContactDateProperty: config.hubspot.contactDateProperty,
      hubspotDealDateProperty: config.hubspot.dealDateProperty,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ];
}

export function readProfiles() {
  try {
    if (!fs.existsSync(profilesPath)) {
      return defaultProfiles();
    }

    const parsed = JSON.parse(fs.readFileSync(profilesPath, 'utf8'));
    return Array.isArray(parsed?.profiles) ? parsed.profiles : defaultProfiles();
  } catch {
    return defaultProfiles();
  }
}

export function writeProfiles(profiles) {
  ensureStorageDir();
  fs.writeFileSync(profilesPath, JSON.stringify({ profiles }, null, 2));
}

export function upsertProfile(payload = {}) {
  const now = new Date().toISOString();
  const name = String(payload.name || 'Meta account').trim();
  const adAccountId = normalizeAdAccountId(payload.adAccountId);

  if (!adAccountId) {
    const error = new Error('adAccountId is required.');
    error.statusCode = 400;
    throw error;
  }

  const id = String(payload.id || slugify(`${name}-${adAccountId}`) || crypto.randomUUID()).trim();
  const profiles = readProfiles();
  const existing = profiles.find((profile) => profile.id === id);
  const nextProfile = {
    id,
    name,
    adAccountId,
    currency: payload.currency || existing?.currency || config.currency,
    hubspotSourceProperty:
      payload.hubspotSourceProperty || existing?.hubspotSourceProperty || config.hubspot.sourceProperty,
    hubspotSourceValue:
      payload.hubspotSourceValue || existing?.hubspotSourceValue || config.hubspot.sourceValue,
    hubspotCampaignProperty:
      payload.hubspotCampaignProperty ||
      existing?.hubspotCampaignProperty ||
      config.hubspot.campaignProperty,
    hubspotContactDateProperty:
      payload.hubspotContactDateProperty ||
      existing?.hubspotContactDateProperty ||
      config.hubspot.contactDateProperty,
    hubspotDealDateProperty:
      payload.hubspotDealDateProperty ||
      existing?.hubspotDealDateProperty ||
      config.hubspot.dealDateProperty,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  const nextProfiles = existing
    ? profiles.map((profile) => (profile.id === id ? nextProfile : profile))
    : [nextProfile, ...profiles];

  writeProfiles(nextProfiles);
  return nextProfile;
}

export function deleteProfile(id) {
  const profiles = readProfiles();
  const nextProfiles = profiles.filter((profile) => profile.id !== id);
  writeProfiles(nextProfiles);
  return { deleted: profiles.length !== nextProfiles.length };
}

export function resolveProfile({ profileId, adAccountId } = {}) {
  const profiles = readProfiles();
  const normalizedAdAccountId = normalizeAdAccountId(adAccountId);
  const found =
    profiles.find((profile) => profile.id === profileId) ||
    profiles.find((profile) => profile.adAccountId === normalizedAdAccountId);

  if (found) {
    return found;
  }

  const fallbackAdAccountId = normalizedAdAccountId || normalizeAdAccountId(config.meta.adAccountId || 'act_demo');

  return {
    id: fallbackAdAccountId === 'act_demo' ? 'demo-profile' : 'ad-hoc',
    name: fallbackAdAccountId === 'act_demo' ? 'Demo Meta account' : 'Ad hoc Meta account',
    adAccountId: fallbackAdAccountId,
    currency: config.currency,
    hubspotSourceProperty: config.hubspot.sourceProperty,
    hubspotSourceValue: config.hubspot.sourceValue,
    hubspotCampaignProperty: config.hubspot.campaignProperty,
    hubspotContactDateProperty: config.hubspot.contactDateProperty,
    hubspotDealDateProperty: config.hubspot.dealDateProperty,
  };
}
