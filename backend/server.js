const express = require('express');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const session = require('express-session');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const fs = require('fs');
const { authenticator } = require('otplib');
const QRCode = require('qrcode');

// ---------- Custom log file (never logs passwords or hashes) ----------
const LOG_FILE = '/var/log/studio/app.log';
function logEvent(event, fields = {}) {
  const line = JSON.stringify({ time: new Date().toISOString(), event, ...fields });
  fs.appendFile(LOG_FILE, line + '\n', err => {
    if (err) console.error('log write failed:', err.code);
  });
  console.log(line); // also goes to journald via the systemd service
}

const app = express();
const db = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME
});

app.set('trust proxy', 1);
app.use(helmet());
app.use(express.urlencoded({ extended: false }));
app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: false }
}));

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 50 });
const mfaLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10 });
const apiLimiter = rateLimit({ windowMs: 60 * 1000, max: 60 });

function requireLogin(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: 'Not logged in' });
  next();
}

// ---------- Register ----------
app.post('/api/register', authLimiter, async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password || password.length < 8) {
    logEvent('register_rejected', { reason: 'invalid_input', ip: req.ip });
    return res.status(400).send('Invalid input');
  }
  try {
    const t0 = Date.now();
    const hash = await bcrypt.hash(password, 12);
    logEvent('password_hashed', {
      algo: 'bcrypt', cost: 12, hash_length: hash.length,
      ms: Date.now() - t0, ip: req.ip
    });
    const [result] = await db.execute(
      'INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)',
      [name, email.toLowerCase(), hash]
    );
    logEvent('register_ok', { userId: result.insertId, stored: 'hash_only', ip: req.ip });
    res.redirect('/login.html');
  } catch (e) {
    logEvent('register_failed', { reason: e.code, ip: req.ip });
    res.status(409).send('Could not register');
  }
});

// ---------- Login (with MFA step) ----------
app.post('/api/login', authLimiter, async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).send('Invalid input');
  try {
    const [rows] = await db.execute(
      'SELECT id, name, password_hash, mfa_enabled FROM users WHERE email = ?',
      [email.toLowerCase()]
    );
    if (!rows.length) {
      logEvent('login_failed', { reason: 'unknown_user', ip: req.ip });
      return res.status(401).send('Invalid credentials');
    }
    const match = await bcrypt.compare(password, rows[0].password_hash);
    logEvent('password_verified', { algo: 'bcrypt', match, userId: rows[0].id, ip: req.ip });
    if (!match) {
      logEvent('login_failed', { reason: 'bad_password', userId: rows[0].id, ip: req.ip });
      return res.status(401).send('Invalid credentials');
    }
    if (rows[0].mfa_enabled) {
      req.session.pendingUserId = rows[0].id;
      logEvent('mfa_challenge', { userId: rows[0].id, ip: req.ip });
      return res.redirect('/mfa.html');
    }
    req.session.userId = rows[0].id;
    logEvent('login_ok', { userId: rows[0].id, ip: req.ip });
    res.redirect('/index.html');
  } catch (e) {
    logEvent('login_error', { reason: e.code, ip: req.ip });
    res.status(500).send('Server error');
  }
});

// ---------- Profile and logout ----------
app.get('/api/me', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!req.session.userId) return res.status(401).json({ error: 'Not logged in' });
  try {
    const [rows] = await db.execute(
      'SELECT name, email, created_at FROM users WHERE id = ?',
      [req.session.userId]
    );
    if (!rows.length) return res.status(401).json({ error: 'Not logged in' });
    res.json(rows[0]);
  } catch (e) {
    logEvent('profile_error', { reason: e.code });
    res.status(500).json({ error: 'Server error' });
  }
});

app.post('/api/logout', (req, res) => {
  logEvent('logout', { userId: req.session.userId, ip: req.ip });
  req.session.destroy(() => res.redirect('/login.html'));
});

// ---------- Search (Deezer API, called from the backend) ----------
async function deezer(path) {
  const r = await fetch('https://api.deezer.com' + path, { signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error('deezer_' + r.status);
  return r.json();
}
const mapTrack = t => ({
  id: t.id, title: t.title, artist: t.artist ? t.artist.name : '', preview: t.preview
});

app.get('/api/search', requireLogin, apiLimiter, async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (!q) return res.status(400).json({ error: 'Missing query' });
  try {
    const [t, p] = await Promise.all([
      deezer('/search?limit=10&q=' + encodeURIComponent(q)),
      deezer('/search/playlist?limit=6&q=' + encodeURIComponent(q))
    ]);
    logEvent('search', { userId: req.session.userId, q, ip: req.ip });
    res.json({
      tracks: (t.data || []).map(mapTrack),
      playlists: (p.data || []).map(x => ({ id: x.id, title: x.title, tracks: x.nb_tracks }))
    });
  } catch (e) {
    logEvent('search_failed', { userId: req.session.userId, reason: e.message });
    res.status(502).json({ error: 'Search unavailable' });
  }
});

app.get('/api/playlist/:id', requireLogin, apiLimiter, async (req, res) => {
  if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ error: 'Bad id' });
  try {
    const p = await deezer('/playlist/' + req.params.id);
    res.json({ title: p.title, tracks: ((p.tracks && p.tracks.data) || []).slice(0, 25).map(mapTrack) });
  } catch (e) {
    res.status(502).json({ error: 'Playlist unavailable' });
  }
});

app.get('/api/track/:id', requireLogin, apiLimiter, async (req, res) => {
  if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ error: 'Bad id' });
  try {
    res.json(mapTrack(await deezer('/track/' + req.params.id)));
  } catch (e) {
    res.status(502).json({ error: 'Track unavailable' });
  }
});

// ---------- Audio player: save and resume the timestamp ----------
app.post('/api/playback', requireLogin, async (req, res) => {
  const trackId = Number(req.body.track_id);
  const pos = Math.floor(Number(req.body.position));
  const title = String(req.body.title || '').slice(0, 255);
  const artist = String(req.body.artist || '').slice(0, 255);
  if (!Number.isInteger(trackId) || trackId <= 0 || !Number.isFinite(pos) || pos < 0 || pos > 36000) {
    return res.status(400).json({ error: 'Invalid input' });
  }
  try {
    await db.execute(
      `INSERT INTO playback (user_id, track_id, title, artist, position_seconds)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE position_seconds = VALUES(position_seconds),
                               title = VALUES(title), artist = VALUES(artist)`,
      [req.session.userId, trackId, title, artist, pos]
    );
    res.sendStatus(204);
  } catch (e) {
    logEvent('playback_error', { reason: e.code });
    res.status(500).json({ error: 'Server error' });
  }
});

app.get('/api/playback/last', requireLogin, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const [rows] = await db.execute(
      `SELECT track_id, title, artist, position_seconds FROM playback
       WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1`,
      [req.session.userId]
    );
    res.json(rows[0] || null);
  } catch (e) {
    res.status(500).json({ error: 'Server error' });
  }
});

// ---------- Comments / reviews ----------
app.get('/api/comments/:trackId', requireLogin, async (req, res) => {
  if (!/^\d+$/.test(req.params.trackId)) return res.status(400).json({ error: 'Bad id' });
  try {
    const [rows] = await db.execute(
      `SELECT c.rating, c.body, c.created_at, u.name
       FROM comments c JOIN users u ON u.id = c.user_id
       WHERE c.track_id = ? ORDER BY c.created_at DESC LIMIT 50`,
      [req.params.trackId]
    );
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: 'Server error' });
  }
});

app.post('/api/comments/:trackId', requireLogin, apiLimiter, async (req, res) => {
  const rating = Number(req.body.rating);
  const body = String(req.body.body || '').trim();
  if (!/^\d+$/.test(req.params.trackId) || !Number.isInteger(rating) || rating < 1 || rating > 5 ||
      body.length < 1 || body.length > 500) {
    return res.status(400).json({ error: 'Invalid input' });
  }
  try {
    await db.execute(
      'INSERT INTO comments (user_id, track_id, rating, body) VALUES (?, ?, ?, ?)',
      [req.session.userId, req.params.trackId, rating, body]
    );
    logEvent('comment_added', { userId: req.session.userId, trackId: req.params.trackId, ip: req.ip });
    res.sendStatus(201);
  } catch (e) {
    logEvent('comment_failed', { reason: e.code });
    res.status(500).json({ error: 'Server error' });
  }
});

// ---------- MFA (TOTP) ----------
app.post('/api/mfa/setup', requireLogin, async (req, res) => {
  try {
    const [rows] = await db.execute('SELECT email, mfa_enabled FROM users WHERE id = ?', [req.session.userId]);
    if (!rows.length) return res.status(401).json({ error: 'Not logged in' });
    if (rows[0].mfa_enabled) return res.status(400).json({ error: 'MFA is already enabled' });
    const secret = authenticator.generateSecret();
    await db.execute('UPDATE users SET mfa_secret = ? WHERE id = ?', [secret, req.session.userId]);
    const url = authenticator.keyuri(rows[0].email, 'Studio 11508', secret);
    logEvent('mfa_setup_started', { userId: req.session.userId, ip: req.ip });
    res.json({ qr: await QRCode.toDataURL(url), secret });
  } catch (e) {
    logEvent('mfa_setup_error', { reason: e.code || e.message });
    res.status(500).json({ error: 'Server error' });
  }
});

app.post('/api/mfa/enable', requireLogin, mfaLimiter, async (req, res) => {
  try {
    const [rows] = await db.execute('SELECT mfa_secret FROM users WHERE id = ?', [req.session.userId]);
    const code = String(req.body.code || '').trim();
    if (!rows.length || !rows[0].mfa_secret || !authenticator.check(code, rows[0].mfa_secret)) {
      logEvent('mfa_enable_failed', { userId: req.session.userId, ip: req.ip });
      return res.status(400).json({ error: 'Invalid code' });
    }
    await db.execute('UPDATE users SET mfa_enabled = 1 WHERE id = ?', [req.session.userId]);
    logEvent('mfa_enabled', { userId: req.session.userId, ip: req.ip });
    res.sendStatus(204);
  } catch (e) {
    res.status(500).json({ error: 'Server error' });
  }
});

app.post('/api/mfa/verify', mfaLimiter, async (req, res) => {
  const id = req.session.pendingUserId;
  if (!id) return res.status(401).send('Sign in first');
  try {
    const [rows] = await db.execute('SELECT mfa_secret FROM users WHERE id = ?', [id]);
    const code = String(req.body.code || '').trim();
    if (!rows.length || !rows[0].mfa_secret || !authenticator.check(code, rows[0].mfa_secret)) {
      logEvent('mfa_failed', { userId: id, ip: req.ip });
      return res.status(401).send('Invalid code');
    }
    delete req.session.pendingUserId;
    req.session.userId = id;
    logEvent('mfa_ok', { userId: id, ip: req.ip });
    logEvent('login_ok', { userId: id, ip: req.ip });
    res.redirect('/index.html');
  } catch (e) {
    res.status(500).send('Server error');
  }
});

app.listen(3000, '10.10.10.20', () => console.log('Backend listening on 10.10.10.20:3000'));