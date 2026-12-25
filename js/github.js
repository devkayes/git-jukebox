// Reads commits from GitHub's public REST API, right in the browser.

export const MAX_COMMITS = 300;
const PER_PAGE = 100;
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

function explain(res, repo) {
  if (res.status === 404) return new GitHubError(`Can't find ${repo}. Is it a public repo?`, 'notfound');
  if (res.status === 409) return new GitHubError(`${repo} has no commits yet. Nothing to play!`, 'empty');
  if (res.status === 401) return new GitHubError('That token was turned down by GitHub. Check it or remove it.', 'auth');
  if (res.status === 403 || res.status === 429) {
    const reset = Number(res.headers.get('x-ratelimit-reset'));
    const when = reset ? new Date(reset * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'a bit';
    return new GitHubError(`GitHub's free limit is used up. Try again at ${when}, or add a token in settings.`, 'ratelimit');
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

// Returns the latest commits (up to MAX_COMMITS), oldest first.
export async function fetchCommits(repo, { token, fetchImpl = globalThis.fetch, onProgress } = {}) {
  const all = [];
  let page = 1;
  while (all.length < MAX_COMMITS) {
    const url = `https://api.github.com/repos/${repo.owner}/${repo.name}/commits?per_page=${PER_PAGE}&page=${page}`;
    let res;
    try {
      res = await fetchImpl(url, { headers: headersFor(token) });
    } catch {
      throw new GitHubError("Couldn't reach GitHub. Are you online?", 'network');
    }
    if (!res.ok) throw explain(res, repo.full);
    const batch = await res.json();
    if (!Array.isArray(batch)) throw new GitHubError('GitHub sent something odd. Try again.', 'http');
    all.push(...batch.map(slimCommit));
    if (onProgress) onProgress(all.length);
    if (batch.length < PER_PAGE) break;
    page++;
  }
  return all.slice(0, MAX_COMMITS).reverse();
}
