#!/usr/bin/env node

require('dotenv').config();

const fs = require('fs/promises');
const path = require('path');
const https = require('https');
const crypto = require('crypto');

const SITE_URL = 'https://josephcrawford.com';
const OUTPUT_PATH = path.resolve(__dirname, '../static/data/popular-articles.json');
const PHOTO_VIEWS_PATH = path.resolve(__dirname, '../static/data/photo-view-counts.json');
const DATA_START_DATE = '2020-01-01';
const COMMENT_WEIGHT = 25;

const {
  GA4_PROPERTY_ID,
  GA4_SERVICE_ACCOUNT_EMAIL,
  GA4_SERVICE_ACCOUNT_PRIVATE_KEY,
  GITHUB_TOKEN,
  GH_TOKEN,
  POPULAR_POSTS_REPO = 'jcrawford/jcrawford.github.io',
} = process.env;

function requestJson(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const request = https.request(url, { method, headers }, (response) => {
      let data = '';
      response.on('data', (chunk) => {
        data += chunk;
      });
      response.on('end', () => {
        if (response.statusCode < 200 || response.statusCode >= 300) {
          reject(new Error(`Request failed (${response.statusCode}): ${data}`));
          return;
        }

        try {
          resolve(data ? JSON.parse(data) : {});
        } catch (error) {
          reject(new Error(`Invalid JSON response from ${url}: ${error.message}`));
        }
      });
    });

    request.on('error', reject);

    if (body) {
      request.write(body);
    }

    request.end();
  });
}

function base64Url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function getFormattedGa4PrivateKey() {
  if (!GA4_SERVICE_ACCOUNT_PRIVATE_KEY) {
    return null;
  }

  return GA4_SERVICE_ACCOUNT_PRIVATE_KEY.replace(/\\n/g, '\n');
}

async function getGoogleAccessToken() {
  if (!GA4_PROPERTY_ID || !GA4_SERVICE_ACCOUNT_EMAIL || !GA4_SERVICE_ACCOUNT_PRIVATE_KEY) {
    return null;
  }

  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64Url(JSON.stringify({
    iss: GA4_SERVICE_ACCOUNT_EMAIL,
    scope: 'https://www.googleapis.com/auth/analytics.readonly',
    aud: 'https://oauth2.googleapis.com/token',
    exp: now + 3600,
    iat: now,
  }));

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claimSet}`);
  signer.end();

  const privateKey = getFormattedGa4PrivateKey();

  try {
    const signature = signer.sign(privateKey, 'base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');

    const assertion = `${header}.${claimSet}.${signature}`;
    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString();

    const tokenResponse = await requestJson('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(body),
      },
      body,
    });

    return tokenResponse.access_token;
  } catch (error) {
    if (/DECODER routines::unsupported|PEM routines|private key|key/i.test(error.message || '')) {
      throw new Error('Failed to parse GA4 service account private key. Ensure GA4_SERVICE_ACCOUNT_PRIVATE_KEY includes the BEGIN/END PRIVATE KEY markers and uses real newlines or escaped \\n sequences.');
    }

    throw error;
  }
}

async function fetchGa4Views() {
  let accessToken;

  try {
    accessToken = await getGoogleAccessToken();
  } catch (error) {
    console.warn(`Skipping GA4 popular article data: ${error.message || error}`);
    return new Map();
  }

  if (!accessToken || !GA4_PROPERTY_ID) {
    return new Map();
  }

  const response = await requestJson(`https://analyticsdata.googleapis.com/v1beta/properties/${GA4_PROPERTY_ID}:runReport`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      dateRanges: [{ startDate: DATA_START_DATE, endDate: 'today' }],
      dimensions: [{ name: 'pagePath' }],
      metrics: [{ name: 'screenPageViews' }],
      dimensionFilter: {
        filter: {
          fieldName: 'pagePath',
          stringFilter: {
            matchType: 'BEGINS_WITH',
            value: '/',
          },
        },
      },
      orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
      limit: 500,
    }),
  });

  const viewsByPath = new Map();
  for (const row of response.rows || []) {
    const rawPath = row.dimensionValues?.[0]?.value;
    const rawViews = row.metricValues?.[0]?.value;
    const pagePath = normalizePath(rawPath);
    const views = Number.parseInt(rawViews || '0', 10);

    if (pagePath) {
      viewsByPath.set(pagePath, (viewsByPath.get(pagePath) || 0) + views);
    }
  }

  return viewsByPath;
}

async function fetchGa4ShareCounts() {
  let accessToken;

  try {
    accessToken = await getGoogleAccessToken();
  } catch (error) {
    console.warn(`Skipping GA4 share counts: ${error.message || error}`);
    return new Map();
  }

  if (!accessToken || !GA4_PROPERTY_ID) {
    return new Map();
  }

  const response = await requestJson(`https://analyticsdata.googleapis.com/v1beta/properties/${GA4_PROPERTY_ID}:runReport`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      dateRanges: [{ startDate: DATA_START_DATE, endDate: 'today' }],
      dimensions: [
        { name: 'pagePath' },
        { name: 'customEvent:method' },
      ],
      metrics: [{ name: 'eventCount' }],
      dimensionFilter: {
        filter: {
          fieldName: 'eventName',
          stringFilter: {
            matchType: 'EXACT',
            value: 'share',
          },
        },
      },
      orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
      limit: 500,
    }),
  }).catch((error) => {
    // customEvent dimensions require registration in GA4 admin — return empty if not registered yet
    if (error.message && error.message.includes('customEvent:method')) {
      console.warn('GA4 custom dimension method not registered yet — returning empty share counts');
      return { rows: [] };
    }
    throw error;
  });

  // Map: pagePath → { facebook, linkedin, copy }
  const sharesByPath = new Map();
  for (const row of response.rows || []) {
    const rawPath = row.dimensionValues?.[0]?.value;
    const rawMethod = row.dimensionValues?.[1]?.value;
    const rawCount = row.metricValues?.[0]?.value;
    const pagePath = normalizePath(rawPath);
    const count = Number.parseInt(rawCount || '0', 10);

    if (pagePath && rawMethod && count > 0) {
      if (!sharesByPath.has(pagePath)) {
        sharesByPath.set(pagePath, { facebook: 0, linkedin: 0, copy: 0 });
      }
      const entry = sharesByPath.get(pagePath);
      // Map GA4 method values to our keys
      const methodKey = rawMethod.toLowerCase();
      if (methodKey === 'facebook' || methodKey === 'linkedin' || methodKey === 'copy') {
        entry[methodKey] = count;
      }
    }
  }

  return sharesByPath;
}

async function fetchGa4PhotoViewCounts() {
  let accessToken;

  try {
    accessToken = await getGoogleAccessToken();
  } catch (error) {
    console.warn(`Skipping GA4 photo view counts: ${error.message || error}`);
    return new Map();
  }

  if (!accessToken || !GA4_PROPERTY_ID) {
    return new Map();
  }

  const response = await requestJson(`https://analyticsdata.googleapis.com/v1beta/properties/${GA4_PROPERTY_ID}:runReport`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      dateRanges: [{ startDate: DATA_START_DATE, endDate: 'today' }],
      dimensions: [
        { name: 'customEvent:photo_url' },
      ],
      metrics: [{ name: 'eventCount' }],
      dimensionFilter: {
        filter: {
          fieldName: 'eventName',
          stringFilter: {
            matchType: 'EXACT',
            value: 'photo_view',
          },
        },
      },
      orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
      limit: 500,
    }),
  }).catch((error) => {
    // customEvent dimensions require registration in GA4 admin — return empty if not registered yet
    if (error.message && error.message.includes('customEvent:photo_url')) {
      console.warn('GA4 custom dimension photo_url not registered yet — returning empty photo view counts');
      return { rows: [] };
    }
    throw error;
  });

  // Map: photo_url → view count
  const photoViewsBySrc = new Map();
  for (const row of response.rows || []) {
    const rawPhotoUrl = row.dimensionValues?.[0]?.value;
    const rawCount = row.metricValues?.[0]?.value;
    const count = Number.parseInt(rawCount || '0', 10);

    if (rawPhotoUrl && count > 0) {
      photoViewsBySrc.set(rawPhotoUrl, count);
    }
  }

  return photoViewsBySrc;
}

const MUSIC_TRACK_PLAYS_PATH = path.resolve(__dirname, '../src/data/music-track-plays.json');

async function fetchGa4TrackPlayCounts() {
  let accessToken;

  try {
    accessToken = await getGoogleAccessToken();
  } catch (error) {
    console.warn(`Skipping GA4 track play counts: ${error.message || error}`);
    return new Map();
  }

  if (!accessToken || !GA4_PROPERTY_ID) {
    return new Map();
  }

  const response = await requestJson(`https://analyticsdata.googleapis.com/v1beta/properties/${GA4_PROPERTY_ID}:runReport`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      dateRanges: [{ startDate: DATA_START_DATE, endDate: 'today' }],
      dimensions: [
        { name: 'customEvent:track_slug' },
      ],
      metrics: [{ name: 'eventCount' }],
      dimensionFilter: {
        filter: {
          fieldName: 'eventName',
          stringFilter: {
            matchType: 'EXACT',
            value: 'track_play',
          },
        },
      },
      orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
      limit: 500,
    }),
  }).catch((error) => {
    // customEvent dimensions require registration in GA4 admin — return empty if not registered yet
    if (error.message && error.message.includes('customEvent:track_slug')) {
      console.warn('GA4 custom dimension track_slug not registered yet — returning empty track play counts');
      return { rows: [] };
    }
    throw error;
  });

  // Map: track_slug → play count
  const playsBySlug = new Map();
  for (const row of response.rows || []) {
    const rawSlug = row.dimensionValues?.[0]?.value;
    const rawCount = row.metricValues?.[0]?.value;
    const count = Number.parseInt(rawCount || '0', 10);

    // "(not set)" is what GA4 reports for events collected before track_slug
    // existed as a custom dimension. It is not a slug — never surface it.
    if (rawSlug && rawSlug !== '(not set)' && count > 0) {
      playsBySlug.set(rawSlug, count);
    }
  }

  // Fallback for the transition period: track_slug only has values for plays
  // collected after the custom dimension was registered (2026-12-02). Plays
  // that predate it still carry the page they were started from, so for any
  // track with no exact count yet, take the number of track_play events fired
  // on that song's own page. Exact counts always win once they exist.
  try {
    const pageResponse = await requestJson(`https://analyticsdata.googleapis.com/v1beta/properties/${GA4_PROPERTY_ID}:runReport`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        dateRanges: [{ startDate: DATA_START_DATE, endDate: 'today' }],
        dimensions: [{ name: 'pagePath' }],
        metrics: [{ name: 'eventCount' }],
        dimensionFilter: {
          filter: {
            fieldName: 'eventName',
            stringFilter: { matchType: 'EXACT', value: 'track_play' },
          },
        },
        limit: 500,
      }),
    });

    const manifestPath = path.resolve(__dirname, '../src/data/music-manifest.json');
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
    const knownSlugs = new Set((manifest.tracks || []).map((track) => track.slug));

    for (const row of pageResponse.rows || []) {
      const pagePath = row.dimensionValues?.[0]?.value || '';
      const match = /^\/music\/([^/]+)\/?$/.exec(pagePath);
      const count = Number.parseInt(row.metricValues?.[0]?.value || '0', 10);
      const slug = match ? match[1] : null;
      if (slug && knownSlugs.has(slug) && count > 0 && !playsBySlug.has(slug)) {
        playsBySlug.set(slug, count);
      }
    }
  } catch (error) {
    console.warn(`Skipping GA4 page-level play fallback: ${error.message || error}`);
  }

  return playsBySlug;
}

async function fetchDiscussionCommentCounts() {
  const token = GITHUB_TOKEN || GH_TOKEN;
  if (!token) {
    console.warn('Skipping discussion comment counts: no GITHUB_TOKEN or GH_TOKEN found in environment');
    return new Map();
  }

  const [owner, name] = POPULAR_POSTS_REPO.split('/');
  const query = `query PopularDiscussions($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) {
      discussions(first: 100, orderBy: { field: UPDATED_AT, direction: DESC }) {
        nodes {
          title
          comments {
            totalCount
          }
        }
      }
    }
  }`;

  const response = await requestJson('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'popular-articles-generator',
    },
    body: JSON.stringify({ query, variables: { owner, name } }),
  });

  if (response.errors?.length) {
    throw new Error(`GitHub GraphQL error: ${response.errors.map((error) => error.message).join('; ')}`);
  }

  const commentsByPath = new Map();
  for (const discussion of response.data?.repository?.discussions?.nodes || []) {
    const discussionPath = normalizeDiscussionTitle(discussion.title);
    if (!discussionPath) continue;
    commentsByPath.set(discussionPath, discussion.comments?.totalCount || 0);
  }

  return commentsByPath;
}

function normalizeDiscussionTitle(title) {
  if (!title) return null;
  const cleaned = title.startsWith('/') ? title : `/${title}`;
  return normalizePath(cleaned);
}

function normalizePath(input) {
  if (!input) return null;

  try {
    const url = input.startsWith('http://') || input.startsWith('https://')
      ? new URL(input)
      : new URL(input, SITE_URL);
    let pathname = url.pathname;

    if (pathname !== '/' && pathname.endsWith('/')) {
      pathname = pathname.slice(0, -1);
    }

    return pathname || '/';
  } catch {
    return null;
  }
}

async function main() {
  const [viewsByPath, commentsByPath, sharesByPath, photoViewsBySrc, trackPlaysBySlug] = await Promise.all([
    fetchGa4Views(),
    fetchDiscussionCommentCounts().catch((error) => {
      console.warn(`Skipping discussion comment counts: ${error.message || error}`);
      return new Map();
    }),
    fetchGa4ShareCounts().catch((error) => {
      console.warn(`Skipping GA4 share counts: ${error.message || error}`);
      return new Map();
    }),
    fetchGa4PhotoViewCounts().catch((error) => {
      console.warn(`Skipping GA4 photo view counts: ${error.message || error}`);
      return new Map();
    }),
    fetchGa4TrackPlayCounts().catch((error) => {
      console.warn(`Skipping GA4 track play counts: ${error.message || error}`);
      return new Map();
    }),
  ]);

  const uniquePaths = new Set([
    ...viewsByPath.keys(),
    ...commentsByPath.keys(),
    ...sharesByPath.keys(),
  ]);

  const popularArticles = Array.from(uniquePaths)
    .filter((pathName) => pathName.startsWith('/posts/') || pathName.startsWith('/series/') || pathName.startsWith('/reviews/') || pathName.startsWith('/brewing/'))
    .map((pathName) => {
      const views = viewsByPath.get(pathName) || 0;
      const comments = commentsByPath.get(pathName) || 0;
      const shares = sharesByPath.get(pathName) || { facebook: 0, linkedin: 0, copy: 0 };
      const score = views + comments * COMMENT_WEIGHT;
      return {
        path: pathName,
        views,
        comments,
        score,
        shares,
      };
    })
    .sort((a, b) => b.score - a.score || b.views - a.views || b.comments - a.comments)
    .slice(0, 25);

  await fs.mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  await fs.writeFile(OUTPUT_PATH, JSON.stringify({
    generatedAt: new Date().toISOString(),
    windowDays: 'lifetime',
    entries: popularArticles.map((article) => ({
      id: article.path,
      views: article.views,
      comments: article.comments,
      score: article.score,
      shares: article.shares,
    })),
  }, null, 2) + '\n');

  console.log(`Wrote ${popularArticles.length} popular articles to ${OUTPUT_PATH}`);

  // Write photo view counts to separate file for gallery album pages
  const photoViewEntries = Object.fromEntries(photoViewsBySrc);
  await fs.writeFile(PHOTO_VIEWS_PATH, JSON.stringify({
    generatedAt: new Date().toISOString(),
    windowDays: 'lifetime',
    counts: photoViewEntries,
  }, null, 2) + '\n');

  console.log(`Wrote ${Object.keys(photoViewEntries).length} photo view counts to ${PHOTO_VIEWS_PATH}`);

  // Write music track play counts to separate file for song pages
  const trackPlayEntries = Object.fromEntries(trackPlaysBySlug);
  await fs.writeFile(MUSIC_TRACK_PLAYS_PATH, JSON.stringify({
    generatedAt: new Date().toISOString(),
    windowDays: 'lifetime',
    counts: trackPlayEntries,
  }, null, 2) + '\n');

  console.log(`Wrote ${Object.keys(trackPlayEntries).length} track play counts to ${MUSIC_TRACK_PLAYS_PATH}`);
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
