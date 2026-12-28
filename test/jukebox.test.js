import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRepo, fetchCommits, slimCommit, readCache, MAX_COMMITS, QUICK_COMMITS } from '../js/github.js';
import { commitKind, commitToMotif, songStyle, STEPS_PER_COMMIT } from '../js/music.js';
import { timeline, planChunks, mp3Name, RATE } from '../js/export.js';

test('parseRepo understands the usual ways people paste a repo', () => {
  for (const input of [
    'vercel/ms',
    ' vercel/ms ',
    'github.com/vercel/ms',
    'https://github.com/vercel/ms',
    'https://www.github.com/vercel/ms.git',
    'https://github.com/vercel/ms/tree/main/src',
    'https://github.com/vercel/ms?tab=readme',
    'git@github.com:vercel/ms.git',
  ]) {
    assert.deepEqual(parseRepo(input), { owner: 'vercel', name: 'ms', full: 'vercel/ms' }, input);
  }
});

test('parseRepo turns away junk', () => {
  for (const input of ['', 'vercel', 'a b/c', '../etc/passwd', 'owner/<script>', 'https://gitlab.com']) {
    assert.equal(parseRepo(input), null, input);
  }
});

test('commitKind reads the vibe of a message', () => {
  assert.equal(commitKind('feat: add dark mode'), 'feat');
  assert.equal(commitKind('Fix crash on start'), 'fix');
  assert.equal(commitKind('docs(readme): typo'), 'docs');
  assert.equal(commitKind('chore(deps): bump x'), 'chore');
  assert.equal(commitKind('Revert "oops"'), 'revert');
  assert.equal(commitKind('Merge pull request #1 from a/b'), 'merge');
  assert.equal(commitKind('anything', 2), 'merge');
  assert.equal(commitKind('wip'), 'other');
});

const sample = { sha: 'a3f1c9e07b2d4458e6f0a1b2c3d4e5f60718293a', message: 'feat: add jukebox', author: 'devkayes', parents: 1 };

test('the same commit always plays the same tune', () => {
  assert.deepEqual(commitToMotif(sample), commitToMotif({ ...sample }));
});

test('different commits sound different', () => {
  const other = commitToMotif({ ...sample, sha: '0b9e5f2c1d3a4b5c6d7e8f90a1b2c3d4e5f60718' });
  assert.notDeepEqual(commitToMotif(sample).notes, other.notes);
});

function tenCommits(seed) {
  return Array.from({ length: 10 }, (_, i) => ({
    sha: ((i + 1) * 2654435761 >>> 0).toString(16).padStart(8, '0').repeat(5),
    message: i % 3 ? 'fix: thing' : 'feat: thing',
    author: 'dev',
    parents: 1,
  }));
}

const song = (repo, commits) => {
  const style = songStyle(repo);
  return { style, motifs: commits.map((c, i) => commitToMotif(c, style, i)) };
};

test('two repos with the same 10 commits get different songs', () => {
  const commits = tenCommits();
  const a = song('alice/app', commits);
  const b = song('bob/app', commits);
  assert.notEqual(a.style.id, b.style.id);
  assert.notDeepEqual(a.motifs.map((m) => m.notes), b.motifs.map((m) => m.notes));
});

test('the same repo always gets the same song, whatever the casing', () => {
  const commits = tenCommits();
  assert.deepEqual(song('devkayes/git-jukebox', commits), song('DevKayes/Git-Jukebox', commits));
});

test('song styles stay soft and unhurried', () => {
  for (let i = 0; i < 300; i++) {
    const s = songStyle(`owner${i}/repo${i * 7}`);
    assert.ok(s.bpm >= 68 && s.bpm <= 87);
    assert.match(s.id, /^[0-9A-Z]{4}$/);
    const m = commitToMotif({ sha: 'ab'.repeat(20), message: 'x', author: `a${i}`, parents: 1 }, s, i);
    assert.ok(['epiano', 'bell', 'pad', 'pluck'].includes(m.wave));
    assert.ok(m.drums.every((d) => d.type === 'heart' || d.type === 'brush'));
  }
});

test('every motif fits inside its half bar', () => {
  for (let i = 0; i < 500; i++) {
    const sha = (i * 2654435761 >>> 0).toString(16).padStart(8, '0').repeat(5);
    for (const message of ['feat: x', 'fix: y', 'Merge branch', 'Revert z', 'docs', 'misc']) {
      const m = commitToMotif({ sha, message, author: `a${i % 7}`, parents: message.startsWith('Merge') ? 2 : 1 });
      assert.equal(m.steps, STEPS_PER_COMMIT);
      assert.ok(m.notes.length > 0);
      for (const n of m.notes) {
        assert.ok(n.step >= 0 && n.step < STEPS_PER_COMMIT);
        assert.ok(n.midi >= 48 && n.midi <= 96, `midi ${n.midi}`);
        assert.ok(n.vel > 0 && n.vel <= 1);
      }
    }
  }
});

function fakeApi(total, { remaining = 60, failPage = 0, failWith } = {}) {
  const commits = Array.from({ length: total }, (_, i) => ({
    sha: i.toString(16).padStart(40, '0'),
    html_url: `https://github.com/o/r/commit/${i}`,
    commit: { message: `commit ${total - i}\n\nbody`, author: { name: 'Ana', date: '2024-01-01T00:00:00Z' } },
    author: { login: 'ana', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' },
    parents: [{}],
  }));
  const calls = [];
  let left = remaining;
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.endsWith('/rate_limit')) {
      return { ok: true, status: 200, headers: new Map(), json: async () => ({ resources: { core: { limit: 60, remaining: left, used: 60 - left, reset: 1700000000 } } }) };
    }
    const q = new URL(url).searchParams;
    const page = Number(q.get('page'));
    const per = Number(q.get('per_page'));
    if (page === failPage) return failWith;
    left--;
    const body = commits.slice((page - 1) * per, page * per);
    return { ok: true, status: 200, headers: new Map([['x-ratelimit-remaining', String(left)]]), json: async () => body };
  };
  const apiCalls = () => calls.filter((u) => !u.endsWith('/rate_limit')).length;
  return { fetchImpl, calls, apiCalls };
}

const R = { owner: 'o', name: 'r', full: 'o/r' };
const opts = (fetchImpl, want = MAX_COMMITS) => ({ fetchImpl, useCache: false, want });

test('by default a load is one request for the latest 100 commits', async () => {
  const { fetchImpl, calls, apiCalls } = fakeApi(450);
  const out = await fetchCommits(R, { fetchImpl, useCache: false });
  assert.equal(apiCalls(), 1);
  assert.match(calls.at(-1), /per_page=100&page=1$/);
  assert.equal(out.commits.length, QUICK_COMMITS);
  assert.equal(out.commits.at(-1).message, 'commit 450');
  assert.equal(out.complete, false);
});

test('a small repo is marked complete', async () => {
  const { fetchImpl } = fakeApi(9);
  const out = await fetchCommits(R, { fetchImpl, useCache: false });
  assert.equal(out.commits.length, 9);
  assert.equal(out.complete, true);
});

test('fetchCommits checks the free rate limit first, then pages, caps and returns oldest first', async () => {
  const { fetchImpl, calls, apiCalls } = fakeApi(450);
  const out = await fetchCommits(R, opts(fetchImpl));
  assert.ok(calls[0].endsWith('/rate_limit'));
  assert.equal(out.commits.length, MAX_COMMITS);
  assert.equal(apiCalls(), 3);
  assert.equal(out.commits.at(-1).message, 'commit 450');
  assert.equal(out.commits[0].message, 'commit 151');
  assert.equal(out.remaining, 57);
  assert.equal(out.partial, false);
});

test('fetchCommits stops on a short page', async () => {
  const { fetchImpl, apiCalls } = fakeApi(42);
  const out = await fetchCommits(R, opts(fetchImpl));
  assert.equal(out.commits.length, 42);
  assert.equal(apiCalls(), 1);
  assert.equal(out.complete, true);
});

test('an empty budget makes no commit requests and says so plainly', async () => {
  const { fetchImpl, apiCalls } = fakeApi(42, { remaining: 0 });
  await assert.rejects(fetchCommits(R, opts(fetchImpl)), /used 60 of 60/);
  assert.equal(apiCalls(), 0);
});

test('a low budget fetches fewer pages and keeps one spare', async () => {
  const { fetchImpl, apiCalls } = fakeApi(450, { remaining: 2 });
  const out = await fetchCommits(R, opts(fetchImpl));
  assert.equal(apiCalls(), 1);
  assert.equal(out.commits.length, 100);
  assert.equal(out.partial, true);
});

test('hitting the limit halfway keeps the commits already loaded', async () => {
  const failWith = { ok: false, status: 403, headers: new Map([['x-ratelimit-remaining', '0'], ['x-ratelimit-reset', '1700000000']]) };
  const { fetchImpl } = fakeApi(450, { failPage: 2, failWith });
  const out = await fetchCommits(R, opts(fetchImpl));
  assert.equal(out.commits.length, 100);
  assert.equal(out.partial, true);
});

test('a 403 that is not the hourly limit is not called a rate limit', async () => {
  const failWith = { ok: false, status: 403, headers: new Map([['x-ratelimit-remaining', '41']]), json: async () => ({ message: 'Repository access blocked' }) };
  const { fetchImpl } = fakeApi(42, { failPage: 1, failWith });
  await assert.rejects(fetchCommits(R, opts(fetchImpl)), (err) => err.kind === 'forbidden' && /Repository access blocked/.test(err.message));
});

test('fetchCommits explains a missing repo', async () => {
  const failWith = { ok: false, status: 404, headers: new Map() };
  const { fetchImpl } = fakeApi(42, { failPage: 1, failWith });
  await assert.rejects(fetchCommits(R, opts(fetchImpl)), /Can't find o\/r/);
});

test('if /rate_limit cannot be reached, loading still works', async () => {
  const { fetchImpl: inner } = fakeApi(42);
  const fetchImpl = async (url, o) => (url.endsWith('/rate_limit') ? Promise.reject(new Error('offline')) : inner(url, o));
  const out = await fetchCommits(R, opts(fetchImpl));
  assert.equal(out.commits.length, 42);
});

test('a second load of the same repo comes from the cache with no requests', async () => {
  const mem = new Map();
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k), key: (i) => [...mem.keys()][i] ?? null, get length() { return mem.size; },
  };
  try {
    const { fetchImpl, calls } = fakeApi(42);
    await fetchCommits(R, { fetchImpl, want: 300 });
    const before = calls.length;
    const again = await fetchCommits({ owner: 'O', name: 'R', full: 'O/R' }, { fetchImpl, want: 300 });
    assert.equal(calls.length, before);
    assert.equal(again.cached, true);
    assert.equal(again.commits.length, 42);
    const quick = await fetchCommits(R, { fetchImpl });
    assert.equal(calls.length, before, 'a quick load reuses the deeper copy');
    assert.equal(quick.commits.length, 42);
    assert.equal(quick.commits.at(-1).message, 'commit 42');
    assert.equal(readCache(R, Date.now() + 31 * 60 * 1000), null, 'expires after 30 minutes');
  } finally {
    delete globalThis.localStorage;
  }
});

test('slimCommit copes with commits that have no GitHub user', () => {
  const c = slimCommit({ sha: 'abc1234def', commit: { message: 'hi', author: { name: 'Ghost', date: '' } }, author: null, parents: [{}, {}] });
  assert.equal(c.author, 'Ghost');
  assert.equal(c.parents, 2);
  assert.equal(c.short, 'abc1234');
});

test('the MP3 plan covers the whole song with no gaps or overlaps', () => {
  const motifs = Array.from({ length: 300 }, (_, i) => commitToMotif({ ...sample, sha: `${i}`.padStart(40, 'a') }, songStyle('vercel/ms'), i));
  const { starts, seconds } = timeline(motifs, 0.2);
  assert.equal(starts.length, 300);
  assert.ok(seconds > starts[299] + STEPS_PER_COMMIT * 0.2);
  const chunks = planChunks(seconds);
  assert.equal(chunks[0].from, 0);
  assert.equal(chunks[0].lead, 0);
  for (let i = 1; i < chunks.length; i++) {
    assert.equal(chunks[i].from, chunks[i - 1].to);
    assert.ok(chunks[i].lead > 0);
  }
  assert.equal(chunks.at(-1).to, Math.ceil(seconds * RATE));
});

test('the MP3 is named after the repo', () => {
  assert.equal(mp3Name(parseRepo('vercel/ms')), 'vercel-ms-git-jukebox.mp3');
});
