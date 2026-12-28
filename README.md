# 🎶 git-jukebox

**Turn GitHub commits into music.** Paste a public GitHub repo, press play, and listen to its commit history as a song, one commit at a time. You can save it as an MP3 too.

**[▶ Play it at git-jukebox.vercel.app](https://git-jukebox.vercel.app)**

[![git-jukebox playing the commit history of its own GitHub repo](docs/demo.gif)](https://git-jukebox.vercel.app/docs/demo.mp4)

🔊 **[Watch it with sound](https://git-jukebox.vercel.app/docs/demo.mp4)** (16 seconds)

No backend, no sign-up, no build step. It's just a static page that talks to GitHub's public API from your browser and makes noise with the Web Audio API.

## 🕹️ Demo

- **Live:** https://git-jukebox.vercel.app
- **Try it:** https://git-jukebox.vercel.app/?repo=vercel/ms

## 🎵 How a Git commit becomes music

The sound is soft and cozy on purpose: electric piano, music box, warm pads and nylon plucks, a quiet chord underneath, a little reverb, a gentle heartbeat instead of drums, and an unhurried 68 to 87 bpm.

**Every repo gets its own song.** A hash of `owner/name` picks the song's key, mood (cozy, dreamy, romantic, mellow or sunny), chord progression, tempo and instrument mix, and the page shows it as a song ID like `🎼 song RXPS · D♭ major · cozy · 68 bpm`. Two repos with the same number of commits never sound alike, and the same repo always plays the same song.

Inside that song, **each commit plays its own little tune** from its SHA:

| What | What you hear |
| --- | --- |
| The commit's hash | the melody and the rhythm |
| `feat` / `add` ✨ | a happy major pentatonic |
| `fix` / `bug` 🐛 | a minor colour and a soft brush |
| `docs` 📚 | a dreamy lydian line |
| `chore` / `refactor` / `bump` 🧹 | a dorian groove |
| merge commits 🔀 | a warm major 7th chord and a rising arpeggio |
| `revert` ⏪ | the melody played backwards |
| the author 🎹 | their own instrument and colour |
| a longer message | a little louder |

Play the latest 100 commits (one GitHub request; tap 📼 for up to 300), try the 🎧 demo, skip around, play a single commit with ♪, change the speed and volume, and share a link like `?repo=owner/name`.

**Take it with you:** ⬇️ Download MP3 saves the loaded song at the speed you picked. It's made in your browser, nothing is uploaded.

**Keys:** `Space` play or pause, `←` `→` previous or next commit.

## 🚀 Run git-jukebox locally

```bash
npm run dev     # serves the folder on http://localhost:5173
npm test        # unit tests, plain node:test, no dependencies
```

Any static server works, because the page uses ES modules (opening `index.html` straight from disk won't).

## ☁️ Deploy

Import the repo in [Vercel](https://vercel.com/new), keep the defaults (framework: **Other**, no build command) and press Deploy. Netlify, GitHub Pages and Cloudflare Pages work the same way.

## 🔑 GitHub API rate limits

Without a token, GitHub allows 60 API requests an hour **per IP address**. Everyone on the same connection shares that, and on mobile data one IP can serve a lot of people, so the limit can be used up before you've loaded anything.

The jukebox goes easy on it:

- it asks `/rate_limit` first (free) and tells you plainly when the budget is empty, how much was used and when it resets,
- a song is the latest 100 commits, in **one** request (GitHub's page size); older history (up to 300) loads only when you tap 📼,
- each repo is kept in localStorage for 30 minutes, so reloads and shared links cost nothing,
- the 🎧 demo plays a saved song with no GitHub requests at all.

To skip the shared limit, open **GitHub token** on the page and paste a [fine-grained token](https://github.com/settings/personal-access-tokens/new) with no extra permissions (5,000 requests an hour). It's kept in your browser's localStorage and only ever sent to `api.github.com`.

## 🧩 Files

```
index.html       the jukebox
style.css        the neon
js/github.js     reads commits from the GitHub API
js/music.js      turns a commit into notes (pure functions)
js/audio.js      a tiny Web Audio synth and drum kit
js/export.js     renders the song and saves it as an MP3
js/mp3-worker.js encodes the MP3 off the main thread
js/vendor/       lamejs, the MP3 encoder (LGPL-3.0)
js/app.js        player, visualizer and UI
demo.json        a saved song so the demo works without GitHub
test/            node:test unit tests
```

## License

MIT, made for fun by [Kayes](https://kayes.dev). The bundled MP3 encoder, [lamejs](https://www.npmjs.com/package/@breezystack/lamejs), is LGPL-3.0.
