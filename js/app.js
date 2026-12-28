import { parseRepo, fetchCommits, QUICK_COMMITS, MAX_COMMITS } from './github.js';
import { commitToMotif, songStyle, KINDS } from './music.js';
import { Synth } from './audio.js';
import { songToMp3, mp3Name } from './export.js';

const TOKEN_KEY = 'git-jukebox:token';
const $ = (id) => document.getElementById(id);

const ui = {
  form: $('repo-form'), input: $('repo-input'), chips: $('chips'), message: $('message'),
  token: $('token-input'), tokenSave: $('token-save'), tokenClear: $('token-clear'),
  player: $('player'), record: $('record'), recordText: $('record-text'), arm: $('arm'),
  kind: $('now-kind'), sha: $('now-sha'), msg: $('now-msg'), avatar: $('now-avatar'),
  author: $('now-author'), date: $('now-date'),
  play: $('btn-play'), stop: $('btn-stop'), prev: $('btn-prev'), next: $('btn-next'),
  speed: $('speed'), volume: $('volume'), share: $('btn-share'), download: $('btn-download'),
  bar: $('progress-bar'), counter: $('counter'), repoName: $('repo-name'), songId: $('song-id'), more: $('btn-more'), demo: $('btn-demo'),
  viz: $('viz'), legend: $('legend'), tracks: $('tracks'), bgNotes: document.querySelector('.bg-notes'),
};

const state = {
  repo: null,
  commits: [],
  motifs: [],
  style: songStyle(''),
  current: -1,
  playing: false,
  nextIndex: 0,
  nextTime: 0,
  queue: [],
  timer: null,
  synth: null,
  loading: false,
  saving: false,
};

// ---------- helpers ----------

function say(text, type = '') {
  ui.message.textContent = text;
  ui.message.className = `message ${type}`;
}

function toast(text) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = text;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 1800);
}

function synth() {
  if (!state.synth) {
    state.synth = new Synth();
    state.synth.setVolume(Number(ui.volume.value));
  }
  if (state.synth.ctx.state === 'suspended') state.synth.ctx.resume();
  return state.synth;
}

function stepDur() {
  return 60 / state.style.bpm / 4 / Number(ui.speed.value);
}

function fmtDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
}

// owner/name only holds safe characters (checked in parseRepo), so the slash can stay readable.
function shareUrl(repo) {
  return `${location.origin}${location.pathname}?repo=${repo.full}`;
}

function setHue(hue) {
  document.documentElement.style.setProperty('--hue', hue);
}

function floatNote(hue) {
  if (document.hidden) return;
  const s = document.createElement('span');
  s.textContent = ['♪', '♫', '♬', '🎵', '🎶'][Math.floor(Math.random() * 5)];
  s.style.left = `${5 + Math.random() * 90}%`;
  s.style.color = `hsl(${hue} 60% 72%)`;
  ui.bgNotes.appendChild(s);
  setTimeout(() => s.remove(), 2700);
}

// ---------- loading ----------

function showRepo(repo, commits, { canLoadMore = false } = {}) {
  state.repo = repo;
  state.commits = commits;
  state.style = songStyle(repo.full);
  state.motifs = commits.map((c, i) => commitToMotif(c, state.style, i));
  ui.songId.textContent = `🎼 song ${state.style.id} · ${state.style.label}`;
  state.current = -1;
  renderTracks();
  ui.player.hidden = false;
  ui.repoName.textContent = repo.full;
  ui.recordText.textContent = repo.name.charAt(0).toUpperCase();
  ui.more.hidden = !canLoadMore;
  updateCounter();
  showCommit(0, { soft: true });
}

async function loadRepo(raw, { quiet = false, want = QUICK_COMMITS } = {}) {
  const repo = parseRepo(raw);
  if (!repo) {
    say('Hmm, that doesn\'t look like a repo. Try owner/name, like vercel/ms.', 'error');
    return;
  }
  if (state.loading) return;
  state.loading = true;
  stopSong();
  ui.input.value = repo.full;
  say(`Digging through ${repo.full}… 🔍`);
  try {
    const { commits, remaining, partial, complete, cached } = await fetchCommits(repo, {
      want,
      token: localStorage.getItem(TOKEN_KEY) || '',
      onProgress: (n) => say(`Digging through ${repo.full}… ${n} commits so far 🔍`),
    });
    showRepo(repo, commits, { canLoadMore: !complete && commits.length < MAX_COMMITS });
    history.replaceState(null, '', shareUrl(repo));
    const n = commits.length;
    const scope = complete ? (n === 1 ? '' : ' (the whole history)')
      : partial ? ` (the latest ${n}, GitHub's free limit is running low)` : ` (the latest ${n})`;
    const budget = cached ? ' From this browser\'s memory, no GitHub requests used.'
      : remaining !== null && !localStorage.getItem(TOKEN_KEY) && remaining < 20 ? ` ${remaining} free GitHub requests left this hour.` : '';
    say(`${n} commit${n === 1 ? '' : 's'} loaded${scope}. Press ▶${quiet ? ' to play.' : '!'}${budget}`, 'ok');
  } catch (err) {
    say(err.message || 'Something went wrong. Try again.', 'error');
  } finally {
    state.loading = false;
  }
}

async function playDemo() {
  if (state.loading) return;
  stopSong();
  try {
    const res = await fetch('demo.json');
    const data = await res.json();
    const repo = parseRepo(data.repo);
    showRepo(repo, data.commits);
    ui.input.value = repo.full;
    say(`Demo: ${data.commits.length} saved commits from ${repo.full}, no GitHub requests needed. Press ▶!`, 'ok');
  } catch {
    say('The demo didn\'t load. Check your connection and try again.', 'error');
  }
}

// ---------- rendering ----------

function renderLegend() {
  ui.legend.replaceChildren(
    ...Object.entries(KINDS).map(([, k]) => {
      const s = document.createElement('span');
      s.textContent = `${k.emoji} ${k.label}`;
      return s;
    }),
    Object.assign(document.createElement('span'), { textContent: '🎹 each author gets their own sound' }),
  );
}

function renderTracks() {
  const frag = document.createDocumentFragment();
  state.commits.forEach((c, i) => {
    const m = state.motifs[i];
    const li = document.createElement('li');
    li.dataset.index = i;
    li.style.setProperty('--row-hue', m.hue);
    const num = Object.assign(document.createElement('span'), { className: 'num', textContent: i + 1 });
    const kind = Object.assign(document.createElement('span'), { textContent: KINDS[m.kind].emoji, title: KINDS[m.kind].label });
    const msg = Object.assign(document.createElement('span'), { className: 'msg', textContent: c.message, title: c.message });
    const who = Object.assign(document.createElement('span'), { className: 'who', textContent: c.author });
    const one = Object.assign(document.createElement('button'), { className: 'one', type: 'button', textContent: '♪', title: 'Play just this commit' });
    one.dataset.one = i;
    li.append(num, kind, msg, who, one);
    frag.appendChild(li);
  });
  ui.tracks.replaceChildren(frag);
}

function updateCounter() {
  const total = state.commits.length;
  const n = Math.max(0, state.current + 1);
  ui.counter.textContent = `${n} / ${total}`;
  ui.bar.style.width = total ? `${(n / total) * 100}%` : '0';
}

function showCommit(i, { soft = false } = {}) {
  const c = state.commits[i];
  if (!c) return;
  const m = state.motifs[i];
  if (!soft) state.current = i;
  setHue(m.hue);
  ui.kind.textContent = `${KINDS[m.kind].emoji} ${KINDS[m.kind].label}`;
  ui.sha.textContent = c.short;
  ui.sha.href = c.url || '#';
  ui.msg.textContent = c.message || '(no message)';
  ui.author.textContent = c.author;
  ui.date.textContent = fmtDate(c.date);
  if (c.avatar) {
    ui.avatar.src = `${c.avatar}${c.avatar.includes('?') ? '&' : '?'}s=56`;
    ui.avatar.hidden = false;
  } else {
    ui.avatar.hidden = true;
  }
  ui.tracks.querySelector('.playing')?.classList.remove('playing');
  if (!soft) {
    const row = ui.tracks.children[i];
    if (row) {
      row.classList.add('playing');
      row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    floatNote(m.hue);
    updateCounter();
  }
}

// ---------- playback ----------

function setPlayingUi(on) {
  ui.play.textContent = on ? '⏸' : '▶';
  ui.play.title = on ? 'Pause (space)' : 'Play (space)';
  ui.record.classList.toggle('spin', on);
  ui.arm.classList.toggle('on', on);
}

function schedule() {
  const s = state.synth;
  while (state.playing && state.nextIndex < state.motifs.length && state.nextTime < s.now + 0.3) {
    const i = state.nextIndex;
    const len = s.playMotif(state.motifs[i], state.nextTime, stepDur());
    state.queue.push({ t: state.nextTime, i });
    state.nextTime += len;
    state.nextIndex++;
  }
  if (state.playing && state.nextIndex >= state.motifs.length && s.now > state.nextTime) {
    stopSong({ keepPosition: true });
    say('That\'s the whole history! 🎉 Press ▶ to hear it again.', 'ok');
  }
}

function startSong(from = 0) {
  if (!state.commits.length) return;
  const s = synth();
  s.newBus();
  state.playing = true;
  state.nextIndex = from;
  state.nextTime = s.now + 0.08;
  state.queue = [];
  clearInterval(state.timer);
  state.timer = setInterval(schedule, 40);
  schedule();
  setPlayingUi(true);
}

function pauseSong() {
  if (!state.playing) return;
  // Keep the commit that is on screen, drop whatever was queued after it.
  state.playing = false;
  clearInterval(state.timer);
  state.synth.newBus();
  state.queue = [];
  setPlayingUi(false);
}

function stopSong({ keepPosition = false } = {}) {
  state.playing = false;
  clearInterval(state.timer);
  if (state.synth) state.synth.newBus();
  state.queue = [];
  if (!keepPosition) state.current = -1;
  setPlayingUi(false);
  updateCounter();
}

function togglePlay() {
  if (state.playing) pauseSong();
  else {
    const next = state.current + 1;
    startSong(next > 0 && next < state.commits.length ? next : 0);
  }
}

function jump(i) {
  i = Math.max(0, Math.min(state.commits.length - 1, i));
  if (state.playing) startSong(i);
  else playOne(i);
}

function playOne(i) {
  if (state.playing) pauseSong();
  const s = synth();
  s.newBus();
  s.playMotif(state.motifs[i], s.now + 0.05, stepDur());
  showCommit(i);
}

function frame() {
  const s = state.synth;
  if (s) {
    while (state.queue.length && state.queue[0].t <= s.now) showCommit(state.queue.shift().i);
  }
  drawViz();
  requestAnimationFrame(frame);
}

// ---------- visualizer ----------

const vizCtx = ui.viz.getContext('2d');
let vizData = null;

function drawViz() {
  const { width: w, height: h } = ui.viz;
  vizCtx.clearRect(0, 0, w, h);
  const hue = Number(getComputedStyle(document.documentElement).getPropertyValue('--hue')) || 300;
  const s = state.synth;
  const bars = 48;
  if (s) {
    vizData = vizData || new Uint8Array(s.analyser.frequencyBinCount);
    s.analyser.getByteFrequencyData(vizData);
  }
  const gap = 4;
  const bw = (w - gap * (bars - 1)) / bars;
  for (let i = 0; i < bars; i++) {
    const v = vizData ? vizData[Math.floor((i / bars) * vizData.length * 0.75)] / 255 : 0;
    const bh = Math.max(4, v * (h - 12));
    vizCtx.fillStyle = `hsl(${(hue + i * 3) % 360} 62% ${84 - v * 14}%)`;
    vizCtx.beginPath();
    vizCtx.roundRect ? vizCtx.roundRect(i * (bw + gap), h - bh, bw, bh, 4) : vizCtx.rect(i * (bw + gap), h - bh, bw, bh);
    vizCtx.fill();
  }
}

// ---------- events ----------

ui.form.addEventListener('submit', (e) => {
  e.preventDefault();
  loadRepo(ui.input.value);
});

ui.chips.addEventListener('click', (e) => {
  const repo = e.target.dataset && e.target.dataset.repo;
  if (repo) loadRepo(repo);
});

ui.demo.addEventListener('click', (e) => { e.stopPropagation(); playDemo(); });
ui.more.addEventListener('click', () => { if (state.repo) loadRepo(state.repo.full, { want: MAX_COMMITS }); });

ui.tokenSave.addEventListener('click', () => {
  const t = ui.token.value.trim();
  if (!t) return;
  localStorage.setItem(TOKEN_KEY, t);
  ui.token.value = '';
  ui.token.placeholder = 'token saved in this browser ✔';
  toast('Token saved 🔑');
});

ui.tokenClear.addEventListener('click', () => {
  localStorage.removeItem(TOKEN_KEY);
  ui.token.value = '';
  ui.token.placeholder = 'ghp_… (read-only, no scopes needed)';
  toast('Token forgotten 👋');
});

ui.play.addEventListener('click', togglePlay);
ui.stop.addEventListener('click', () => { stopSong(); showCommit(0, { soft: true }); });
ui.prev.addEventListener('click', () => jump(state.current - 1));
ui.next.addEventListener('click', () => jump(state.current + 1));
ui.volume.addEventListener('input', () => state.synth && state.synth.setVolume(Number(ui.volume.value)));
ui.speed.addEventListener('change', () => { if (state.playing) startSong(Math.max(0, state.current + 1)); });

ui.tracks.addEventListener('click', (e) => {
  const one = e.target.closest('[data-one]');
  if (one) { playOne(Number(one.dataset.one)); return; }
  const li = e.target.closest('li');
  if (li) startSong(Number(li.dataset.index));
});

ui.share.addEventListener('click', async () => {
  if (!state.repo) return;
  const url = new URL(shareUrl(state.repo));
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      await navigator.share({ title: `${state.repo.full} on git-jukebox`, url: url.href });
    } else {
      await navigator.clipboard.writeText(url.href);
      toast('Link copied! 🔗');
    }
  } catch {
    prompt('Copy this link:', url.href);
  }
});

ui.download.addEventListener('click', async () => {
  if (!state.repo || !state.motifs.length || state.saving) return;
  // Hold on to this song, in case another repo is loaded while it's being saved.
  const { repo, motifs } = state;
  const label = ui.download.textContent;
  state.saving = true;
  ui.download.disabled = true;
  ui.download.textContent = '⏳ 0%';
  try {
    const blob = await songToMp3(motifs, stepDur(), (p) => { ui.download.textContent = `⏳ ${Math.round(p * 100)}%`; });
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: mp3Name(repo) });
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    toast('Your song is saved! 🎶');
  } catch {
    say('Couldn\'t make the MP3 in this browser. Try again, or try another browser.', 'error');
  } finally {
    state.saving = false;
    ui.download.disabled = false;
    ui.download.textContent = label;
  }
});

document.addEventListener('keydown', (e) => {
  if (e.target.matches('input, select, textarea, button')) return;
  if (!state.commits.length) return;
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  if (e.code === 'ArrowRight') jump(state.current + 1);
  if (e.code === 'ArrowLeft') jump(state.current - 1);
});

// ---------- start ----------

if (localStorage.getItem(TOKEN_KEY)) ui.token.placeholder = 'token saved in this browser ✔';
renderLegend();
requestAnimationFrame(frame);
const fromUrl = new URLSearchParams(location.search).get('repo');
if (fromUrl) loadRepo(fromUrl, { quiet: true });
