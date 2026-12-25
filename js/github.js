// Reads commits from GitHub's public REST API, right in the browser.
//
// Without a token GitHub allows 60 requests an hour per IP address. On a
// mobile network many people share one IP, so the budget can be gone before
// you've made a single request. To be kind to it we:
//   - ask /rate_limit first (that call is free) and say plainly if it's empty,
//   - by default fetch only the latest 15 commits, in a single request,
//   - fetch deeper history (up to 300, 100 per request) only when asked,
//   - fetch fewer pages when only a few requests are left,
//   - cache each repo in localStorage for 30 minutes.

export const QUICK_COMMITS = 15;
export const MAX_COMMITS = 300;
const PER_PAGE = 100;
const CACHE_PREFIX = 'git-jukebox:cache:';
const CACHE_TTL_MS = 30 * 60 * 1000;
const NAME = /^[A-Za-z0-9_.-]{1,100}$/;

// Accepts "owner/name", "github.com/owner/name", full URLs, ".git", "/tree/main" ...
export function parseRepo(input = '') {
  let s = String(input).trim();
  if (!s) return null;
  s = s.replace(/^git@github\.com:/i, '');
  s = s.replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '');
  s = s.split(/[?#]/)[0];
  const parts = s.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const owner = parts[0];
  const name = parts[1].replace(/\.git$/i, '');
  if (!NAME.test(owner) || !NAME.test(name) || owner.startsWith('.') || name.startsWith('.')) return null;
  return { owner, name, full: `${owner}/${name}` };
}

export class GitHubError extends Error {
  constructor(message, kind) {
    super(message);
    this.kind = kind;
  }
}

function headersFor(token) {
  const h = { Accept: 'application/vnd.github+json' };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

function header(res, name) {
  return res.headers && typeof res.headers.get === 'function' ? res.headers.get(name) : null;
}

function clock(resetSeconds) {
  if (!resetSeconds) return 'within the hour';
  return `at ${new Date(resetSeconds * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

export function rateLimitMessage(resetSeconds, hasToken, used) {
  if (hasToken) return `Your token's GitHub limit is used up. It resets ${clock(resetSeconds)}.`;
  const count = Number.isFinite(used) && used > 0 ? `${used} of 60` : 'all 60';
  return `GitHub says your internet address has used ${count} of its free requests this hour, so it's paused until ${clock(resetSeconds).replace(/^at /, '')}. ` +
    'git-jukebox only uses 1 per song, so the rest came from other apps or devices, or from other homes, since many internet providers share one address. ' +
    'Play the demo meanwhile, or add a free token in ⚙️ settings to get your own 5,000.';
}

async function explain(res, repo, hasToken) {
  if (res.status === 404) return new GitHubError(`Can't find ${repo}. Is it a public repo?`, 'notfound');
  if (res.status === 409) return new GitHubError(`${repo} has no commits yet. Nothing to play!`, 'empty');
  if (res.status === 401) return new GitHubError('That token was turned down by GitHub. Check it or remove it.', 'auth');
  const remaining = header(res, 'x-ratelimit-remaining');
  if (res.status === 429 || (res.status === 403 && remaining === '0')) {
    return new GitHubError(rateLimitMessage(Number(header(res, 'x-ratelimit-reset')), hasToken), 'ratelimit');
  }
  if (res.status === 403) {
    // Not the hourly limit: a short burst limit or a blocked repo. Show GitHub's own words.
    let why = '';
    try {
      const body = await res.json();
      why = body && typeof body.message === 'string' ? body.message.slice(0, 160) : '';
    } catch { /* no body */ }
    const retry = header(res, 'retry-after');
    return new GitHubError(`GitHub turned this down${why ? `: "${why}"` : ''}. ${retry ? `Try again in ${retry} seconds.` : 'Try again in a minute.'}`, 'forbidden');
  }
  return new GitHubError(`GitHub said ${res.status}. Try again in a moment.`, 'http');
}

// Simplifies a GitHub API commit to what the jukebox needs.
export function slimCommit(c) {
  const message = (c.commit && c.commit.message) || '';
  const author = (c.author && c.author.login) || (c.commit && c.commit.author && c.commit.author.name) || 'someone';
  return {
    sha: c.sha,
    short: String(c.sha).slice(0, 7),
    message: message.split('\n')[0],
    author,
    avatar: (c.author && c.author.avatar_url) || '',
    date: (c.commit && c.commit.author && c.commit.author.date) || '',
    parents: Array.isArray(c.parents) ? c.parents.length : 1,
    url: c.html_url || '',
  };
}

// Asks GitHub how many requests are left. This call doesn't count against the limit.
// Returns { remaining, limit, reset } or null if GitHub couldn't be asked.
export async function checkRateLimit({ token, fetchImpl = globalThis.fetch } = {}) {
  try {
    const res = await fetchImpl('https://api.github.com/rate_limit', { headers: headersFor(token) });
    if (!res.ok) return null;
    const body = await res.json();
    const core = body && body.resources && body.resources.core;
    if (!core || typeof core.remaining !== 'number') return null;
    return { remaining: core.remaining, limit: core.limit, reset: core.reset, used: core.used };
  } catch {
    return null;
  }
}

// ---------- cache ----------

function store() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

export function readCache(repo, now = Date.now()) {
  const s = store();
  if (!s) return null;
  try {
    const hit = JSON.parse(s.getItem(CACHE_PREFIX + repo.full.toLowerCase()) || 'null');
    if (hit && Array.isArray(hit.commits) && now - hit.at < CACHE_TTL_MS) return hit;
  } catch { /* broken entry */ }
  return null;
}

export function writeCache(repo, data, now = Date.now()) {
  const s = store();
  if (!s) return;
  const key = CACHE_PREFIX + repo.full.toLowerCase();
  const value = JSON.stringify({ at: now, ...data });
  try {
    s.setItem(key, value);
  } catch {
    // Storage is full: drop the other cached repos and try once more.
    try {
      for (let i = s.length - 1; i >= 0; i--) {
        const k = s.key(i);
        if (k && k.startsWith(CACHE_PREFIX) && k !== key) s.removeItem(k);
      }
      s.setItem(key, value);
    } catch { /* give up quietly, the cache is only a nicety */ }
  }
}

// ---------- fetching ----------

// Returns { commits (oldest first), remaining, partial, complete, cached }.
// `want` is how many of the latest commits to get: 15 by default, up to 300.
// `complete` is true when the repo has no older commits than the ones returned.
export async function fetchCommits(repo, { want = QUICK_COMMITS, token, fetchImpl = globalThis.fetch, onProgress, useCache = true } = {}) {
  want = Math.max(1, Math.min(MAX_COMMITS, want));
  const hit = useCache ? readCache(repo) : null;
  if (hit && (hit.commits.length >= want || hit.complete)) {
    return { commits: hit.commits.slice(-want), remaining: null, partial: false, complete: !!hit.complete && hit.commits.length <= want, cached: true };
  }

  const perPage = Math.min(PER_PAGE, want);
  const pagesNeeded = Math.ceil(want / perPage);
  let maxPages = pagesNeeded;
  const limit = await checkRateLimit({ token, fetchImpl });
  if (limit) {
    if (limit.remaining < 1) throw new GitHubError(rateLimitMessage(limit.reset, !!token, limit.used), 'ratelimit');
    // For deep loads, leave one request spare when we can, so a quick load still works afterwards.
    if (pagesNeeded > 1) maxPages = Math.max(1, Math.min(pagesNeeded, limit.remaining - 1));
  }

  const all = [];
  let remaining = limit ? limit.remaining : null;
  let partial = false;
  let complete = false;
  for (let page = 1; page <= maxPages; page++) {
    const url = `https://api.github.com/repos/${repo.owner}/${repo.name}/commits?per_page=${perPage}&page=${page}`;
    let res;
    try {
      res = await fetchImpl(url, { headers: headersFor(token) });
    } catch {
      if (all.length) { partial = true; break; }
      throw new GitHubError("Couldn't reach GitHub. Are you online?", 'network');
    }
    const leftHeader = header(res, 'x-ratelimit-remaining');
    if (leftHeader !== null && Number.isFinite(Number(leftHeader))) remaining = Number(leftHeader);
    if (!res.ok) {
      const err = await explain(res, repo.full, !!token);
      // Keep what we already have rather than throwing it away.
      if (all.length && err.kind === 'ratelimit') { partial = true; break; }
      throw err;
    }
    const batch = await res.json();
    if (!Array.isArray(batch)) throw new GitHubError('GitHub sent something odd. Try again.', 'http');
    all.push(...batch.map(slimCommit));
    if (onProgress) onProgress(all.length);
    if (batch.length < perPage) { complete = true; break; }
    if (page === maxPages && maxPages < pagesNeeded) partial = true;
  }

  const commits = all.slice(0, want).reverse();
  // Don't let a quick load replace a deeper copy that's still fresh.
  if (!hit || commits.length >= hit.commits.length) writeCache(repo, { commits, complete });
  return { commits, remaining, partial, complete, cached: false };
}
