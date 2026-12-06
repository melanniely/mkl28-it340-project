const $ = id => document.getElementById(id);
const audio = $('audio');
let current = null;
let pendingSeek = 0;
let switching = false;
let lastSave = 0;

async function api(path, options) {
    const res = await fetch(path, { credentials: 'same-origin', ...options });
    if (res.status === 401) { location.href = 'login.html'; return null; }
    return res;
}
const fmt = s => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');

function addItem(list, text, label, onClick) {
    const li = document.createElement('li');
    const span = document.createElement('span');
    span.textContent = text;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'music-btn';
    btn.textContent = label;
    btn.addEventListener('click', onClick);
    li.append(span, btn);
    list.appendChild(li);
}

function showTracks(tracks) {
    $('tracks').replaceChildren();
    tracks.forEach(t =>
        addItem($('tracks'), t.title + ' - ' + t.artist, 'Play', () => playTrack(t, 0, true)));
}

async function search() {
    const q = $('q').value.trim();
    if (!q) return;
    $('status').textContent = 'Searching...';
    const res = await api('/api/search?q=' + encodeURIComponent(q));
    if (!res) return;
    if (!res.ok) { $('status').textContent = 'Search failed. Try again.'; return; }
    const data = await res.json();
    $('status').textContent = '';
    showTracks(data.tracks);
    $('playlists').replaceChildren();
    data.playlists.forEach(p =>
    addItem($('playlists'), p.title + ' (' + p.tracks + ' tracks)', 'Open', () => openPlaylist(p.id)));
}

async function openPlaylist(id) {
    const res = await api('/api/playlist/' + id);
    if (!res || !res.ok) { $('status').textContent = 'Could not load playlist.'; return; }
    const data = await res.json();
    $('status').textContent = 'Playlist: ' + data.title;
    showTracks(data.tracks);
}

function savePos(pos) {
    if (!current || switching) return;
    api('/api/playback', {
        method: 'POST',
        body: new URLSearchParams({
        track_id: current.id, title: current.title, artist: current.artist, position: Math.floor(pos)
        })
    });
}

function playTrack(t, startAt, autoplay) {
    if (!t.preview) { $('status').textContent = 'No preview available for that track.'; return; }
    savePos(audio.currentTime);          // save the song we are leaving
    switching = true;
    current = t;
    pendingSeek = startAt;
    audio.src = t.preview;
    $('now-playing').textContent = t.title + ' - ' + t.artist;
    $('resume-note').textContent = '';
    loadComments();
    if (autoplay) audio.play().catch(() => {});
}

audio.addEventListener('loadedmetadata', () => {
    if (pendingSeek) { audio.currentTime = pendingSeek; pendingSeek = 0; }
    switching = false;
});
audio.addEventListener('timeupdate', () => {
    if (Date.now() - lastSave > 5000) { lastSave = Date.now(); savePos(audio.currentTime); }
});
audio.addEventListener('pause', () => savePos(audio.currentTime));
audio.addEventListener('ended', () => savePos(0));

async function loadComments() {
    const list = $('comments');
    list.replaceChildren();
    if (!current) return;
    const res = await api('/api/comments/' + current.id);
    if (!res || !res.ok) return;
    (await res.json()).forEach(c => {
        const li = document.createElement('li');
        li.textContent = c.name + ' - ' + '★'.repeat(c.rating) + ' - ' + c.body;
        list.appendChild(li);
    });
}

async function postComment() {
    if (!current) { $('status').textContent = 'Play a song first.'; return; }
    const body = $('body').value.trim();
    if (!body) return;
    const res = await api('/api/comments/' + current.id, {
        method: 'POST',
        body: new URLSearchParams({ rating: $('rating').value, body })
    });
    if (res && res.ok) { $('body').value = ''; loadComments(); }
}

$('search-btn').addEventListener('click', search);
$('q').addEventListener('keydown', e => { if (e.key === 'Enter') search(); });
$('comment-btn').addEventListener('click', postComment);

// Resume where the user left off (no autoplay, browsers block it)
(async () => {
    const res = await api('/api/playback/last');
    const last = res && res.ok ? await res.json() : null;
    if (!last) return;
    const tr = await api('/api/track/' + last.track_id);
    if (!tr || !tr.ok) return;
    const t = await tr.json();
    playTrack(t, last.position_seconds, false);
    $('resume-note').textContent = 'Resumed at ' + fmt(last.position_seconds) + '. Press play to continue.';
})();