import { config } from './config.js';
import { getMetaConnectionSummary, getMetaWeeklyReview } from './meta.js';
import { getHubSpotPaidSocialConversions, normalizeCampaignKey } from './hubspot.js';

function roundCurrency(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

function roundMetric(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(Number(value || 0) * factor) / factor;
}

function metricDelta(current, previous) {
  return roundMetric(Number(current || 0) - Number(previous || 0), 2);
}

function currencyDelta(current, previous) {
  return roundCurrency(Number(current || 0) - Number(previous || 0));
}

function sum(rows, selector) {
  return rows.reduce((total, row) => total + Number(selector(row) || 0), 0);
}

function weeklyBudgetFromMonthly(monthlyBudget) {
  const normalized = Number(monthlyBudget || 0);
  return normalized > 0 ? roundCurrency((normalized * 12) / 52) : 0;
}

function findConversionGroup(campaign, groups = []) {
  const campaignKey = normalizeCampaignKey(campaign.campaignName);
  const idKey = normalizeCampaignKey(campaign.campaignId);

  return (
    groups.find((group) => group.campaignKey === campaignKey || group.campaignKey === idKey) ||
    groups.find((group) => {
      if (!group.campaignKey || !campaignKey) return false;
      return campaignKey.includes(group.campaignKey) || group.campaignKey.includes(campaignKey);
    }) ||
    null
  );
}

function enrichCampaigns(metaReview, currentHubSpot, previousHubSpot, weeklyBudget) {
  const campaigns = Array.isArray(metaReview?.campaigns) ? metaReview.campaigns : [];
  const defaultBudget = campaigns.length && weeklyBudget > 0 ? weeklyBudget / campaigns.length : 0;

  return campaigns.map((campaign) => {
    const current = campaign.current || {};
    const previous = campaign.previous || {};
    const currentConversions = findConversionGroup(campaign, currentHubSpot?.byCampaign) || {};
    const previousConversions = findConversionGroup(campaign, previousHubSpot?.byCampaign) || {};
    const budget = roundCurrency(defaultBudget);
    const currentSpend = Number(current.spend || 0);
    const contacts = Number(currentConversions.contacts || 0);
    const deals = Number(currentConversions.deals || 0);
    const dealAmount = Number(currentConversions.dealAmount || 0);
    const metaLeads = Number(current.leads || 0);
    const action = classifyCampaign({
      currentSpend,
      previousSpend: previous.spend,
      clicks: current.clicks,
      previousClicks: previous.clicks,
      ctr: current.ctr,
      previousCtr: previous.ctr,
      cpc: current.cpc,
      previousCpc: previous.cpc,
      frequency: current.frequency,
      contacts,
      previousContacts: previousConversions.contacts,
      deals,
      previousDeals: previousConversions.deals,
      budget,
      metaLeads,
    });

    return {
      campaignId: campaign.campaignId,
      campaignName: campaign.campaignName,
      objective: campaign.objective,
      status: campaign.status,
      budget,
      action,
      meta: {
        currentSpend: roundCurrency(currentSpend),
        previousSpend: roundCurrency(previous.spend),
        spendDelta: currencyDelta(current.spend, previous.spend),
        impressions: Number(current.impressions || 0),
        clicks: Number(current.clicks || 0),
        clickDelta: metricDelta(current.clicks, previous.clicks),
        ctr: roundMetric(current.ctr),
        ctrDelta: metricDelta(current.ctr, previous.ctr),
        cpc: roundCurrency(current.cpc),
        cpm: roundCurrency(current.cpm),
        frequency: roundMetric(current.frequency),
        metaLeads,
        metaLeadDelta: metricDelta(current.leads, previous.leads),
        purchases: Number(current.purchases || 0),
      },
      hubspot: {
        campaign: currentConversions.campaign || '',
        contacts,
        contactDelta: metricDelta(currentConversions.contacts, previousConversions.contacts),
        mqls: Number(currentConversions.mqls || 0),
        sqls: Number(currentConversions.sqls || 0),
        opportunities: Number(currentConversions.opportunities || 0),
        customers: Number(currentConversions.customers || 0),
        deals,
        dealDelta: metricDelta(currentConversions.deals, previousConversions.deals),
        wonDeals: Number(currentConversions.wonDeals || 0),
        dealAmount: roundCurrency(dealAmount),
        dealAmountDelta: currencyDelta(currentConversions.dealAmount, previousConversions.dealAmount),
      },
      blended: {
        costPerMetaLead: metaLeads > 0 ? roundCurrency(currentSpend / metaLeads) : 0,
        costPerHubSpotContact: contacts > 0 ? roundCurrency(currentSpend / contacts) : 0,
        costPerDeal: deals > 0 ? roundCurrency(currentSpend / deals) : 0,
        returnOnAdSpend: currentSpend > 0 ? roundMetric(dealAmount / currentSpend, 2) : 0,
        budgetVariance: roundCurrency(currentSpend - budget),
      },
    };
  });
}

function classifyCampaign(input) {
  const {
    currentSpend,
    previousSpend,
    clicks,
    previousClicks,
    ctr,
    previousCtr,
    cpc,
    previousCpc,
    frequency,
    contacts,
    previousContacts,
    deals,
    previousDeals,
    budget,
    metaLeads,
  } = input;

  if (currentSpend > 0 && clicks === 0 && contacts === 0) {
    return {
      label: 'Pause / investigate',
      tone: 'danger',
      rank: 0,
      summary: 'Spend delivered without clicks or HubSpot conversions. Check delivery, tracking, and creative approval before adding budget.',
    };
  }

  if (currentSpend > budget && budget > 0 && contacts === 0 && deals === 0) {
    return {
      label: 'Trim',
      tone: 'danger',
      rank: 1,
      summary: 'Spend is ahead of entered pace with no HubSpot conversion signal yet.',
    };
  }

  if (deals > previousDeals && Number(cpc || 0) <= Number(previousCpc || 0)) {
    return {
      label: 'Scale carefully',
      tone: 'success',
      rank: 5,
      summary: 'HubSpot deal movement improved while Meta click cost held or improved.',
    };
  }

  if (contacts > previousContacts && Number(ctr || 0) >= Number(previousCtr || 0)) {
    return {
      label: 'Scale test',
      tone: 'success',
      rank: 4,
      summary: 'HubSpot contact volume and Meta engagement are both moving in the right direction.',
    };
  }

  if (frequency >= 3 || (Number(ctr || 0) < Number(previousCtr || 0) && Number(cpc || 0) > Number(previousCpc || 0))) {
    return {
      label: 'Refresh creative',
      tone: 'warn',
      rank: 2,
      summary: 'Meta efficiency is softening. Refresh creative or tighten audience before adding spend.',
    };
  }

  if (currentSpend < Number(previousSpend || 0) && (contacts > 0 || metaLeads > 0)) {
    return {
      label: 'Hold',
      tone: 'neutral',
      rank: 3,
      summary: 'Spend is lower but conversion signal still exists. Watch another week before a larger move.',
    };
  }

  return {
    label: 'Monitor',
    tone: 'neutral',
    rank: 3,
    summary: 'No decisive scale or trim signal yet.',
  };
}

function buildTotals(campaigns, currentHubSpot, previousHubSpot, metaReview) {
  const currentSpend = sum(campaigns, (row) => row.meta.currentSpend);
  const previousSpend = Number(metaReview?.totals?.previousSpend || 0);
  const contacts = Number(currentHubSpot?.totals?.contacts || 0);
  const previousContacts = Number(previousHubSpot?.totals?.contacts || 0);
  const deals = Number(currentHubSpot?.totals?.deals || 0);
  const previousDeals = Number(previousHubSpot?.totals?.deals || 0);
  const dealAmount = Number(currentHubSpot?.totals?.dealAmount || 0);
  const clicks = Number(metaReview?.totals?.currentClicks || 0);
  const impressions = Number(metaReview?.totals?.currentImpressions || 0);
  const metaLeads = Number(metaReview?.totals?.currentLeads || 0);

  return {
    currentSpend: roundCurrency(currentSpend),
    previousSpend: roundCurrency(previousSpend),
    spendDelta: currencyDelta(currentSpend, previousSpend),
    clicks,
    impressions,
    ctr: impressions > 0 ? roundMetric((clicks / impressions) * 100) : 0,
    metaLeads,
    contacts,
    contactDelta: metricDelta(contacts, previousContacts),
    deals,
    dealDelta: metricDelta(deals, previousDeals),
    wonDeals: Number(currentHubSpot?.totals?.wonDeals || 0),
    dealAmount: roundCurrency(dealAmount),
    costPerContact: contacts > 0 ? roundCurrency(currentSpend / contacts) : 0,
    costPerDeal: deals > 0 ? roundCurrency(currentSpend / deals) : 0,
    returnOnAdSpend: currentSpend > 0 ? roundMetric(dealAmount / currentSpend, 2) : 0,
  };
}

function buildSummary({ totals, campaigns, weeklyBudget, hubspotStatus }) {
  const strongest = [...campaigns].sort((left, right) => {
    return (
      right.hubspot.deals - left.hubspot.deals ||
      right.hubspot.contacts - left.hubspot.contacts ||
      right.meta.currentSpend - left.meta.currentSpend
    );
  })[0];
  const risk = campaigns.find((campaign) => campaign.action.tone === 'danger');
  const lines = [
    `${formatMoney(totals.currentSpend)} spent this week, ${formatSignedMoney(totals.spendDelta)} versus the comparison week.`,
    `${totals.contacts} HubSpot contacts and ${totals.deals} deals were attributed to paid social in the selected window.`,
  ];

  if (weeklyBudget > 0) {
    lines.push(
      `Entered monthly budget implies a ${formatMoney(weeklyBudget)} weekly pace, putting total spend at ${formatSignedMoney(totals.currentSpend - weeklyBudget)} versus plan.`
    );
  }

  if (strongest && (strongest.hubspot.contacts > 0 || strongest.hubspot.deals > 0)) {
    lines.push(`${strongest.campaignName} is the strongest conversion candidate this week.`);
  }

  if (risk) {
    lines.push(`${risk.campaignName} needs attention: ${risk.action.summary}`);
  }

  if (hubspotStatus !== 'live') {
    lines.push('HubSpot conversion data is not live yet, so conversion recommendations are limited.');
  }

  return lines;
}

function buildWatchlist(campaigns) {
  const items = [];
  const danger = campaigns.filter((campaign) => campaign.action.tone === 'danger').slice(0, 3);
  const creative = campaigns.filter((campaign) => campaign.action.label === 'Refresh creative').slice(0, 3);
  const efficient = campaigns
    .filter((campaign) => campaign.action.tone === 'success')
    .sort((left, right) => right.hubspot.deals - left.hubspot.deals || right.hubspot.contacts - left.hubspot.contacts)
    .slice(0, 2);

  for (const campaign of danger) {
    items.push({ tone: 'danger', text: `${campaign.campaignName}: ${campaign.action.summary}` });
  }
  for (const campaign of creative) {
    items.push({ tone: 'warn', text: `${campaign.campaignName}: ${campaign.action.summary}` });
  }
  for (const campaign of efficient) {
    items.push({
      tone: 'success',
      text: `${campaign.campaignName}: conversion signal improved. Consider a small budget test before wider scaling.`,
    });
  }

  if (!items.length) {
    items.push({
      tone: 'neutral',
      text: 'No severe pacing, fatigue, or conversion gap surfaced in the selected week.',
    });
  }

  return items;
}

function findUnmatchedHubSpot(currentHubSpot, campaigns) {
  const matchedKeys = new Set();
  for (const campaign of campaigns) {
    if (campaign.hubspot.campaign) {
      matchedKeys.add(normalizeCampaignKey(campaign.hubspot.campaign));
    }
  }

  return (currentHubSpot?.byCampaign || []).filter((group) => !matchedKeys.has(group.campaignKey));
}

function formatMoney(value) {
  return new Intl.NumberFormat('en-NZ', {
    style: 'currency',
    currency: config.currency,
    maximumFractionDigits: 0,
  }).format(Number(value || 0));
}

function formatSignedMoney(value) {
  const normalized = Number(value || 0);
  const formatted = formatMoney(Math.abs(normalized));
  return normalized >= 0 ? `+${formatted}` : `-${formatted}`;
}

function buildReport({
  profile,
  windows,
  monthlyBudget,
  metaReview,
  currentHubSpot,
  previousHubSpot,
  hubspotStatus,
  hubspotError,
  mode = 'live',
}) {
  const weeklyBudget = weeklyBudgetFromMonthly(monthlyBudget);
  const campaigns = enrichCampaigns(metaReview, currentHubSpot, previousHubSpot, weeklyBudget);
  const totals = buildTotals(campaigns, currentHubSpot, previousHubSpot, metaReview);
  return {
    generatedAt: new Date().toISOString(),
    mode,
    profile,
    windows,
    budget: {
      monthlyBudget: roundCurrency(monthlyBudget),
      weeklyBudget,
      projectedMonthlySpend: roundCurrency((totals.currentSpend * 52) / 12),
    },
    connections: {
      meta: getMetaConnectionSummary(),
      hubspot: {
        configured: Boolean(config.hubspot.token),
        status: hubspotStatus,
        error: hubspotError || null,
      },
    },
    totals,
    summary: buildSummary({ totals, campaigns, weeklyBudget, hubspotStatus }),
    watchlist: buildWatchlist(campaigns),
    campaigns,
    unmatchedHubSpot: findUnmatchedHubSpot(currentHubSpot, campaigns),
    notes: {
      hubspotMapping:
        'HubSpot conversions are matched by the profile campaign property, then fallback UTM campaign / source drilldown fields. Exact normalized matches are preferred, with light contains matching as fallback.',
    },
  };
}

export async function runWeeklyReview({ profile, start, end, compareStart, compareEnd, monthlyBudget = 0 }) {
  const windows = {
    current: { start, end },
    previous: { start: compareStart, end: compareEnd },
  };

  if (!start || !end || !compareStart || !compareEnd) {
    const error = new Error('start, end, compareStart, and compareEnd are required.');
    error.statusCode = 400;
    throw error;
  }

  if (!getMetaConnectionSummary().configured) {
    return buildDemoReport({ profile, windows, monthlyBudget });
  }

  const metaReview = await getMetaWeeklyReview({
    adAccountId: profile.adAccountId,
    start,
    end,
    compareStart,
    compareEnd,
  });
  let currentHubSpot = emptyHubSpot();
  let previousHubSpot = emptyHubSpot();
  let hubspotStatus = 'missing';
  let hubspotError = null;

  if (config.hubspot.token) {
    try {
      [currentHubSpot, previousHubSpot] = await Promise.all([
        getHubSpotPaidSocialConversions({
          start,
          end,
          sourceProperty: profile.hubspotSourceProperty,
          sourceValue: profile.hubspotSourceValue,
          campaignProperty: profile.hubspotCampaignProperty,
          contactDateProperty: profile.hubspotContactDateProperty,
          dealDateProperty: profile.hubspotDealDateProperty,
        }),
        getHubSpotPaidSocialConversions({
          start: compareStart,
          end: compareEnd,
          sourceProperty: profile.hubspotSourceProperty,
          sourceValue: profile.hubspotSourceValue,
          campaignProperty: profile.hubspotCampaignProperty,
          contactDateProperty: profile.hubspotContactDateProperty,
          dealDateProperty: profile.hubspotDealDateProperty,
        }),
      ]);
      hubspotStatus = 'live';
    } catch (error) {
      hubspotStatus = 'error';
      hubspotError = error.message;
    }
  }

  return buildReport({
    profile,
    windows,
    monthlyBudget,
    metaReview,
    currentHubSpot,
    previousHubSpot,
    hubspotStatus,
    hubspotError,
  });
}

function emptyHubSpot() {
  return {
    contacts: [],
    deals: [],
    byCampaign: [],
    totals: {
      contacts: 0,
      deals: 0,
      wonDeals: 0,
      dealAmount: 0,
    },
  };
}

function buildDemoReport({ profile, windows, monthlyBudget }) {
  const demoMetaReview = {
    accountId: profile.adAccountId || 'act_demo',
    windows,
    totals: {
      currentSpend: 8310,
      previousSpend: 7430,
      currentImpressions: 284000,
      previousImpressions: 260500,
      currentClicks: 4750,
      previousClicks: 4120,
      currentLeads: 176,
      previousLeads: 142,
      currentPurchases: 14,
      previousPurchases: 9,
    },
    campaigns: [
      demoCampaign('cmp-1', 'Meta | Prospecting | SMB Shipping', 'OUTCOME_LEADS', 'ACTIVE', {
        spend: 3520,
        previousSpend: 2910,
        clicks: 1960,
        previousClicks: 1620,
        impressions: 121000,
        previousImpressions: 108000,
        leads: 82,
        previousLeads: 60,
        ctr: 1.62,
        previousCtr: 1.5,
        cpc: 1.8,
        previousCpc: 1.79,
        cpm: 29.09,
        frequency: 1.9,
      }),
      demoCampaign('cmp-2', 'Meta | Retargeting | Cart Recovery', 'OUTCOME_SALES', 'ACTIVE', {
        spend: 2140,
        previousSpend: 1970,
        clicks: 1215,
        previousClicks: 1180,
        impressions: 62000,
        previousImpressions: 59000,
        leads: 48,
        previousLeads: 52,
        ctr: 1.96,
        previousCtr: 2,
        cpc: 1.76,
        previousCpc: 1.67,
        cpm: 34.52,
        frequency: 3.4,
      }),
      demoCampaign('cmp-3', 'Meta | Brand | EOFY Offer', 'OUTCOME_TRAFFIC', 'ACTIVE', {
        spend: 2650,
        previousSpend: 2550,
        clicks: 575,
        previousClicks: 740,
        impressions: 101000,
        previousImpressions: 93500,
        leads: 46,
        previousLeads: 30,
        ctr: 0.57,
        previousCtr: 0.79,
        cpc: 4.61,
        previousCpc: 3.45,
        cpm: 26.24,
        frequency: 2.6,
      }),
    ],
  };

  const currentHubSpot = {
    byCampaign: [
      {
        campaignKey: normalizeCampaignKey('Meta | Prospecting | SMB Shipping'),
        campaign: 'Meta | Prospecting | SMB Shipping',
        contacts: 43,
        mqls: 21,
        sqls: 8,
        opportunities: 4,
        customers: 1,
        deals: 6,
        wonDeals: 1,
        dealAmount: 28200,
      },
      {
        campaignKey: normalizeCampaignKey('Meta | Retargeting | Cart Recovery'),
        campaign: 'Meta | Retargeting | Cart Recovery',
        contacts: 25,
        mqls: 12,
        sqls: 5,
        opportunities: 2,
        customers: 1,
        deals: 4,
        wonDeals: 1,
        dealAmount: 14600,
      },
      {
        campaignKey: normalizeCampaignKey('Partner Lead Gen'),
        campaign: 'Partner Lead Gen',
        contacts: 7,
        mqls: 3,
        sqls: 1,
        opportunities: 0,
        customers: 0,
        deals: 1,
        wonDeals: 0,
        dealAmount: 1200,
      },
    ],
    totals: {
      contacts: 75,
      deals: 11,
      wonDeals: 2,
      dealAmount: 44000,
    },
  };
  const previousHubSpot = {
    byCampaign: [
      {
        campaignKey: normalizeCampaignKey('Meta | Prospecting | SMB Shipping'),
        campaign: 'Meta | Prospecting | SMB Shipping',
        contacts: 32,
        mqls: 14,
        sqls: 5,
        opportunities: 2,
        customers: 0,
        deals: 3,
        wonDeals: 0,
        dealAmount: 13200,
      },
      {
        campaignKey: normalizeCampaignKey('Meta | Retargeting | Cart Recovery'),
        campaign: 'Meta | Retargeting | Cart Recovery',
        contacts: 29,
        mqls: 13,
        sqls: 6,
        opportunities: 3,
        customers: 1,
        deals: 5,
        wonDeals: 1,
        dealAmount: 18000,
      },
    ],
    totals: {
      contacts: 61,
      deals: 8,
      wonDeals: 1,
      dealAmount: 31200,
    },
  };

  return buildReport({
    profile,
    windows,
    monthlyBudget,
    metaReview: demoMetaReview,
    currentHubSpot,
    previousHubSpot,
    hubspotStatus: 'demo',
    mode: 'demo',
  });
}

function demoCampaign(id, name, objective, status, values) {
  const current = {
    campaignId: id,
    campaignName: name,
    spend: values.spend,
    impressions: values.impressions,
    reach: Math.round(values.impressions * 0.72),
    clicks: values.clicks,
    ctr: values.ctr,
    cpc: values.cpc,
    cpm: values.cpm,
    frequency: values.frequency,
    leads: values.leads,
    purchases: Math.round(values.leads / 12),
  };
  const previous = {
    campaignId: id,
    campaignName: name,
    spend: values.previousSpend,
    impressions: values.previousImpressions,
    reach: Math.round(values.previousImpressions * 0.74),
    clicks: values.previousClicks,
    ctr: values.previousCtr,
    cpc: values.previousCpc,
    cpm: values.previousSpend > 0 ? (values.previousSpend / values.previousImpressions) * 1000 : 0,
    frequency: Math.max(1, values.frequency - 0.3),
    leads: values.previousLeads,
    purchases: Math.round(values.previousLeads / 13),
  };

  return {
    campaignId: id,
    campaignName: name,
    objective,
    status,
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
}
