# Weekly Meta Review

Weekly Meta Review is a standalone local web app for reviewing Meta Ads performance and mapping it against HubSpot conversion data.

It is designed for marketers or operators who manage multiple Meta ad accounts and want a repeatable weekly workflow for spend, engagement, pacing, HubSpot contacts, HubSpot deals, and campaign-level action recommendations.

## Features

- Meta ad account profiles for switching between accounts
- Meta campaign insights by current week versus comparison week
- HubSpot paid-social contact and deal lookup
- Campaign matching from HubSpot campaign/source fields and UTM fields
- Budget pacing, watchlist, recommendations, charting, and CSV export
- Demo mode when credentials are not configured
- Server-side credential handling so API tokens are not exposed to the browser

## Tech Stack

- React and Vite for the browser UI
- Node.js HTTP server for API routes and static hosting
- Meta Marketing API for ad account, campaign, and insight data
- HubSpot CRM API for contact and deal conversion data

## Repository Safety

Do not commit runtime secrets.

This repo intentionally ignores:

- `.env`
- `.env.local`
- `.env.*.local`
- `.local/`
- `dist/`
- `node_modules/`

Use [.env.example](./.env.example) as the public template only. Keep real credentials in a local `.env` file or in your deployment provider's secret store.

## Quick Start

Install dependencies:

```bash
npm install
```

Build and run the production app locally:

```bash
npm run build
npm start
```

Open:

```text
http://localhost:4188
```

Without credentials, the app can still render and run in demo mode.

## Environment Setup

Copy the example file:

```bash
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Fill in the values in `.env`.

### Required For Live Meta Data

```text
META_APP_ID=
META_APP_SECRET=
META_REDIRECT_URI=http://localhost:4188/api/meta/oauth/callback
META_AD_ACCOUNT_ID=act_<YOUR_AD_ACCOUNT_ID>
```

You can either provide a long-lived token:

```text
META_ACCESS_TOKEN=
```

or use the in-app Meta OAuth flow. OAuth tokens are saved locally under `.local/`, which is ignored by git.

### Meta OAuth Settings

In the Meta developer app, add the exact local redirect URI to the Facebook Login / OAuth settings:

```text
http://localhost:4188/api/meta/oauth/callback
```

If your Meta app already has a different localhost redirect URI registered, set `META_REDIRECT_URI` to that exact URI. The server can listen on the main app port and the redirect port when the redirect URI uses another localhost port.

### Required For Live HubSpot Data

Use a HubSpot private app token with read access to contacts and deals:

```text
HUBSPOT_PRIVATE_APP_TOKEN=
HUBSPOT_BASE_URL=https://api.hubapi.com
```

The app reads contacts and deals using HubSpot CRM search endpoints. If HubSpot returns an authentication or scope error, check that the token is current and has CRM read permissions for the objects you want to report on.

## HubSpot Conversion Mapping

Default paid-social mapping:

```text
HUBSPOT_SOURCE_PROPERTY=hs_analytics_source
HUBSPOT_SOURCE_VALUE=PAID_SOCIAL
HUBSPOT_CAMPAIGN_PROPERTY=hs_analytics_source_data_2
HUBSPOT_CONTACT_DATE_PROPERTY=createdate
HUBSPOT_DEAL_DATE_PROPERTY=createdate
```

`HUBSPOT_CAMPAIGN_PROPERTY` can be a comma-separated list of fallback fields:

```text
HUBSPOT_CAMPAIGN_PROPERTY=hs_analytics_source_data_2,utm_campaign,hs_analytics_last_url
```

The UI also lets you edit mapping values per account profile.

## Scripts

```bash
npm run build
```

Build the browser app into `dist/`.

```bash
npm start
```

Serve the built app and API on `PORT` or `4188`.

```bash
npm run check
```

Run syntax checks over the server modules.

```bash
npm run dev
```

Run the Vite development server. For API-backed development, also run the Node server so `/api` requests can be proxied.

## Local OAuth Notes

Meta OAuth is strict about redirect URIs. The `redirect_uri` sent by the app must exactly match a URI configured in the Meta developer app.

If you open `/api/meta/oauth/callback` manually, the app will show an explanation page. That endpoint only succeeds when Meta redirects back with `code` and `state` query parameters.

## Public Deployment Notes

For a public deployment:

1. Deploy the Node server and built `dist/` output together.
2. Set production environment variables in the host's secret store.
3. Set `META_REDIRECT_URI` to the deployed callback URL.
4. Add that exact callback URL to the Meta developer app.
5. Do not commit `.env`, `.local/`, local logs, or generated tokens.

## CSV Export

After running a review, use the CSV button to export campaign-level metrics and recommendations. The export includes campaign name, spend, clicks, CTR, Meta leads, HubSpot contacts, HubSpot deals, deal amount, blended cost metrics, ROAS, action, and insight.
