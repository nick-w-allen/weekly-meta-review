import { config } from './config.js';

function assertHubSpotConfigured() {
  if (!config.hubspot.token) {
    const error = new Error('HubSpot is not configured. Set HUBSPOT_PRIVATE_APP_TOKEN or HUBSPOT_SERVICE_KEY.');
    error.statusCode = 503;
    throw error;
  }
}

function buildHubSpotUrl(pathname, query = {}) {
  const url = new URL(`${config.hubspot.baseUrl}/${String(pathname).replace(/^\/+/u, '')}`);
  for (const [key, value] of Object.entries(query || {})) {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value));
    }
  }
  return url;
}

async function hubspotRequest(method, pathname, { query, body } = {}) {
  assertHubSpotConfigured();

  const response = await fetch(buildHubSpotUrl(pathname, query), {
    method,
    headers: {
      Authorization: `Bearer ${config.hubspot.token}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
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

  if (!response.ok) {
    const error = new Error(data?.message || `HubSpot request failed with ${response.status}.`);
    error.statusCode = response.status || 500;
    error.details = data;
    throw error;
  }

  return data;
}

function dateStartMs(date) {
  return new Date(`${date}T00:00:00.000Z`).getTime().toString();
}

function dateEndMs(date) {
  return new Date(`${date}T23:59:59.999Z`).getTime().toString();
}

function buildSearchFilters({
  start,
  end,
  dateProperty = 'createdate',
  sourceProperty,
  sourceValue,
}) {
  const filters = [
    {
      propertyName: dateProperty,
      operator: 'GTE',
      value: dateStartMs(start),
    },
    {
      propertyName: dateProperty,
      operator: 'LTE',
      value: dateEndMs(end),
    },
  ];

  if (sourceProperty && sourceValue) {
    filters.unshift({
      propertyName: sourceProperty,
      operator: 'EQ',
      value: sourceValue,
    });
  }

  return [{ filters }];
}

async function searchObjects(objectType, payload) {
  const results = [];
  let after = undefined;

  do {
    const page = await hubspotRequest('POST', `/crm/v3/objects/${objectType}/search`, {
      body: {
        limit: 100,
        ...payload,
        after,
      },
    });

    const pageResults = Array.isArray(page?.results) ? page.results : [];
    results.push(...pageResults);
    after = page?.paging?.next?.after;
  } while (after);

  return results;
}

function numberValue(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function normalizeCampaignKey(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/https?:\/\/[^?\s]+/g, '')
    .replace(/[+_]/g, ' ')
    .replace(/%20/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function splitPropertyList(primary, fallbacks) {
  const values = String(primary || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  return Array.from(new Set([...values, ...fallbacks]));
}

function extractUrlCampaign(value) {
  const text = String(value || '').trim();
  if (!text) {
    return '';
  }

  try {
    const url = new URL(text);
    return url.searchParams.get('utm_campaign') || '';
  } catch {
    const match = text.match(/[?&]utm_campaign=([^&#]+)/iu);
    return match ? decodeURIComponent(match[1].replace(/\+/g, ' ')) : '';
  }
}

function pickCampaignValue(properties = {}, campaignProperty) {
  const propertyNames = splitPropertyList(campaignProperty, [
    'utm_campaign',
    'hs_analytics_source_data_2',
    'hs_analytics_latest_source_data_2',
    'hs_analytics_first_url',
    'hs_analytics_last_url',
  ]);

  for (const propertyName of propertyNames) {
    const value =
      propertyName === 'hs_analytics_first_url' || propertyName === 'hs_analytics_last_url'
        ? extractUrlCampaign(properties[propertyName])
        : properties[propertyName];
    if (String(value || '').trim()) {
      return String(value).trim();
    }
  }

  return 'Unmatched HubSpot conversion';
}

function summarizeContacts(contacts, campaignProperty) {
  return contacts.map((contact) => {
    const properties = contact.properties || {};
    const campaign = pickCampaignValue(properties, campaignProperty);
    return {
      id: contact.id,
      type: 'contact',
      campaign,
      campaignKey: normalizeCampaignKey(campaign),
      createdate: properties.createdate || null,
      lifecycleStage: properties.lifecyclestage || '',
      email: properties.email || '',
      source: properties.hs_analytics_source || properties.hs_analytics_latest_source || '',
    };
  });
}

function summarizeDeals(deals, campaignProperty) {
  return deals.map((deal) => {
    const properties = deal.properties || {};
    const campaign = pickCampaignValue(properties, campaignProperty);
    return {
      id: deal.id,
      type: 'deal',
      campaign,
      campaignKey: normalizeCampaignKey(campaign),
      dealName: properties.dealname || '',
      createdate: properties.createdate || null,
      closedate: properties.closedate || null,
      amount: numberValue(properties.amount),
      isWon: String(properties.hs_is_closed_won || '').toLowerCase() === 'true',
      stage: properties.dealstage || '',
      source: properties.hs_analytics_source || '',
    };
  });
}

function aggregateConversions({ contacts, deals }) {
  const byCampaign = new Map();

  function ensure(campaignKey, campaign) {
    if (!byCampaign.has(campaignKey)) {
      byCampaign.set(campaignKey, {
        campaignKey,
        campaign,
        contacts: 0,
        mqls: 0,
        sqls: 0,
        opportunities: 0,
        customers: 0,
        deals: 0,
        wonDeals: 0,
        dealAmount: 0,
      });
    }
    return byCampaign.get(campaignKey);
  }

  for (const contact of contacts) {
    const group = ensure(contact.campaignKey, contact.campaign);
    const stage = String(contact.lifecycleStage || '').toLowerCase();
    group.contacts += 1;
    if (stage.includes('marketingqualifiedlead') || stage === 'mql') group.mqls += 1;
    if (stage.includes('salesqualifiedlead') || stage === 'sql') group.sqls += 1;
    if (stage.includes('opportunity')) group.opportunities += 1;
    if (stage.includes('customer')) group.customers += 1;
  }

  for (const deal of deals) {
    const group = ensure(deal.campaignKey, deal.campaign);
    group.deals += 1;
    group.wonDeals += deal.isWon ? 1 : 0;
    group.dealAmount += deal.amount;
  }

  return Array.from(byCampaign.values()).sort(
    (left, right) =>
      right.deals - left.deals ||
      right.contacts - left.contacts ||
      right.dealAmount - left.dealAmount
  );
}

export async function getHubSpotPaidSocialConversions({
  start,
  end,
  sourceProperty = config.hubspot.sourceProperty,
  sourceValue = config.hubspot.sourceValue,
  campaignProperty = config.hubspot.campaignProperty,
  contactDateProperty = config.hubspot.contactDateProperty,
  dealDateProperty = config.hubspot.dealDateProperty,
} = {}) {
  if (!start || !end) {
    const error = new Error('start and end are required for HubSpot conversion lookup.');
    error.statusCode = 400;
    throw error;
  }

  const contactProperties = splitPropertyList(campaignProperty, [
    'email',
    'createdate',
    'lifecyclestage',
    'hs_analytics_source',
    'hs_analytics_source_data_1',
    'hs_analytics_source_data_2',
    'hs_analytics_latest_source',
    'hs_analytics_latest_source_data_1',
    'hs_analytics_latest_source_data_2',
    'hs_analytics_first_url',
    'hs_analytics_last_url',
    'utm_campaign',
  ]);
  const dealProperties = splitPropertyList(campaignProperty, [
    'dealname',
    'createdate',
    'closedate',
    'dealstage',
    'amount',
    'hs_is_closed_won',
    'hs_analytics_source',
    'hs_analytics_source_data_1',
    'hs_analytics_source_data_2',
    'utm_campaign',
  ]);

  const [rawContacts, rawDeals] = await Promise.all([
    searchObjects('contacts', {
      properties: contactProperties,
      filterGroups: buildSearchFilters({
        start,
        end,
        dateProperty: contactDateProperty,
        sourceProperty,
        sourceValue,
      }),
      sorts: [{ propertyName: contactDateProperty, direction: 'DESCENDING' }],
    }),
    searchObjects('deals', {
      properties: dealProperties,
      filterGroups: buildSearchFilters({
        start,
        end,
        dateProperty: dealDateProperty,
        sourceProperty,
        sourceValue,
      }),
      sorts: [{ propertyName: dealDateProperty, direction: 'DESCENDING' }],
    }),
  ]);

  const contacts = summarizeContacts(rawContacts, campaignProperty);
  const deals = summarizeDeals(rawDeals, campaignProperty);

  return {
    contacts,
    deals,
    byCampaign: aggregateConversions({ contacts, deals }),
    totals: {
      contacts: contacts.length,
      deals: deals.length,
      wonDeals: deals.filter((deal) => deal.isWon).length,
      dealAmount: deals.reduce((sum, deal) => sum + deal.amount, 0),
    },
  };
}
