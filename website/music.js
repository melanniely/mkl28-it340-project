const $ = (id) => document.getElementById(id);
let spotifyConnected = false;
let playerInitialized = false;
let player = null;
let deviceId = null;
let currentTrack = null;
let currentPositionMs = 0;
let currentDurationMs = 0;
let saveTimer = null;
let lastSavedSecond = -1;

function showMessage(element, message, isError = false) {
  element.textContent = message;
  element.classList.toggle("error", isError);
}
async function api(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    ...options,
    headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) }
  });
  const data = response.status === 204 ? null : await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error || `Request failed (${response.status})`);
  return data;
}
function formatTime(ms) {
  const seconds = Math.floor((ms || 0) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
function safeImage(images) {
  return images && images.length ? images[0].url : "assets/leftpanel.jpg";
}
function makeResultCard({ title, subtitle, image, uri, kind, extra }) {
  const card = document.createElement("article");
  card.className = "result-card";
  const img = document.createElement("img");
  img.src = image || "assets/leftpanel.jpg";
  img.alt = `${title} artwork`;
  const details = document.createElement("div");
  details.className = "result-copy";
  const heading = document.createElement("h3");
  heading.textContent = title || "Untitled";
  const sub = document.createElement("p");
  sub.textContent = subtitle || kind;
  const type = document.createElement("span");
  type.className = "tag";
  type.textContent = kind;
  details.append(heading, sub, type);
  const button = document.createElement("button");
  button.className = "btn-secondary result-action";
  button.type = "button";
  button.textContent = kind === "playlist" ? "Play playlist" : kind === "track" ? "Play song" : "View artist";
  button.disabled = !uri || kind === "artist";
  if (kind === "track" || kind === "playlist") {
    button.addEventListener("click", () => playSelection({ uri, title, subtitle, image, kind }));
  }
  card.append(img, details, button);
  return card;
}
async function searchSpotify(query, type) {
  const results = $("search-results");
  results.replaceChildren();
  showMessage($("search-message"), "Searching Spotify...");
  try {
    const data = await api(`/api/spotify/search?q=${encodeURIComponent(query)}&type=${encodeURIComponent(type)}`);
    let count = 0;
    if (data.tracks?.items?.length) {
      const heading = document.createElement("h3"); heading.className = "result-section-title"; heading.textContent = "Songs"; results.append(heading);
      data.tracks.items.forEach((track) => {
        const subtitle = track.artists.map((a) => a.name).join(", ");
        results.append(makeResultCard({ title: track.name, subtitle, image: safeImage(track.album.images), uri: track.uri, kind: "track" }));
        count++;
      });
    }
    if (data.artists?.items?.length) {
      const heading = document.createElement("h3"); heading.className = "result-section-title"; heading.textContent = "Artists"; results.append(heading);
      data.artists.items.forEach((artist) => {
        results.append(makeResultCard({ title: artist.name, subtitle: `${artist.followers?.total?.toLocaleString?.() || 0} followers`, image: safeImage(artist.images), uri: artist.uri, kind: "artist" }));
        count++;
      });
    }
    if (data.playlists?.items?.length) {
      const heading = document.createElement("h3"); heading.className = "result-section-title"; heading.textContent = "Playlists"; results.append(heading);
      data.playlists.items.filter(Boolean).forEach((playlist) => {
        results.append(makeResultCard({ title: playlist.name, subtitle: `${playlist.owner?.display_name || "Spotify user"} · ${playlist.tracks?.total ?? 0} tracks`, image: safeImage(playlist.images), uri: playlist.uri, kind: "playlist" }));
        count++;
      });
    }
    showMessage($("search-message"), count ? `${count} result(s) found. Select a song or playlist to play.` : "No results found. Try another search.");
  } catch (error) {
    showMessage($("search-message"), error.message, true);
  }
}
async function playSelection(item) {
  if (!player || !deviceId) {
    showMessage($("player-message"), "Connect Spotify and wait for the player to become ready.", true);
    return;
  }
  try {
    let resumeAt = 0;
    if (item.kind === "track") {
      const saved = await api(`/api/progress?trackUri=${encodeURIComponent(item.uri)}`);
      if (saved.position_ms && saved.duration_ms && saved.position_ms < saved.duration_ms - 5000) {
        resumeAt = Number(saved.position_ms);
      }
      currentTrack = { uri: item.uri, name: item.title, artist: item.subtitle };
      currentPositionMs = resumeAt;
      currentDurationMs = 0;
      lastSavedSecond = -1;
      $("review-target").textContent = `Reviews for ${item.title} · ${item.subtitle}`;
      loadComments("track", item.uri, $("track-review-list"));
    } else {
      currentTrack = null;
      $("review-target").textContent = `Playlist: ${item.title}. Select an individual song to review it.`;
      $("track-review-list").replaceChildren();
    }
    await api("/api/spotify/play", {
      method: "POST",
      body: JSON.stringify({ uri: item.uri, deviceId, positionMs: resumeAt })
    });
    $("now-title").textContent = item.title;
    $("now-artist").textContent = item.subtitle;
    $("now-art").src = item.image;
    showMessage($("player-message"), resumeAt ? `Resuming from ${formatTime(resumeAt)}.` : "Sending playback to your Studio 11508 player...");
  } catch (error) {
    showMessage($("player-message"), error.message, true);
  }
}
async function loadComments(type, id, container) {
  container.replaceChildren();
  try {
    const rows = await api(`/api/comments?type=${encodeURIComponent(type)}&id=${encodeURIComponent(id)}`);
    if (!rows.length) {
      const empty = document.createElement("p"); empty.className = "small-muted"; empty.textContent = "No reviews yet. Be the first to share your thoughts."; container.append(empty); return;
    }
    rows.forEach((row) => {
      const article = document.createElement("article"); article.className = "review-item";
      const top = document.createElement("div"); top.className = "review-top";
      const author = document.createElement("strong"); author.textContent = row.author;
      const date = document.createElement("time"); date.textContent = new Date(row.created_at).toLocaleDateString();
      top.append(author, date);
      const rating = document.createElement("span"); rating.className = "review-stars"; rating.textContent = row.rating ? `${"★".repeat(row.rating)}${"☆".repeat(5-row.rating)}` : "No rating";
      const body = document.createElement("p"); body.textContent = row.comment;
      article.append(top, rating, body); container.append(article);
    });
  } catch (error) {
    const message = document.createElement("p"); message.className = "notice error"; message.textContent = error.message; container.append(message);
  }
}
async function saveCurrentProgress() {
  if (!currentTrack || !currentPositionMs) return;
  try {
    await api("/api/progress", {
      method: "POST",
      body: JSON.stringify({
        trackUri: currentTrack.uri, trackName: currentTrack.name, artistName: currentTrack.artist,
        positionMs: currentPositionMs, durationMs: currentDurationMs
      })
    });
  } catch (error) {
    console.warn("Could not save listening progress:", error.message);
  }
}
function setupPlayer() {
  if (!window.Spotify || !spotifyConnected || playerInitialized) return;
  playerInitialized = true;
  player = new Spotify.Player({
    name: "Studio 11508 Web Player",
    volume: 0.75,
    getOAuthToken: async (callback) => {
      try { const data = await api("/api/spotify/token"); callback(data.access_token); }
      catch (error) { showMessage($("player-message"), error.message, true); }
    }
  });
  player.addListener("ready", ({ device_id }) => {
    deviceId = device_id;
    $("player-state").textContent = "Player ready";
    showMessage($("player-message"), "Spotify player connected. Search and select a song.");
  });
  player.addListener("not_ready", () => {
    deviceId = null;
    $("player-state").textContent = "Player offline";
  });
  player.addListener("initialization_error", ({ message }) => showMessage($("player-message"), message, true));
  player.addListener("authentication_error", ({ message }) => showMessage($("player-message"), message, true));
  player.addListener("account_error", ({ message }) => showMessage($("player-message"), message, true));
  player.addListener("playback_error", ({ message }) => showMessage($("player-message"), message, true));
  player.addListener("player_state_changed", (state) => {
    if (!state) return;
    currentPositionMs = state.position;
    currentDurationMs = state.duration;
    const track = state.track_window.current_track;
    if (track) {
      currentTrack = {
        uri: track.uri,
        name: track.name,
        artist: track.artists.map((a) => a.name).join(", ")
      };
      $("now-title").textContent = track.name;
      $("now-artist").textContent = currentTrack.artist;
      $("now-art").src = track.album.images?.[0]?.url || "assets/leftpanel.jpg";
    }
    $("current-time").textContent = formatTime(state.position);
    $("total-time").textContent = formatTime(state.duration);
    $("progress-fill").style.width = state.duration ? `${(state.position / state.duration) * 100}%` : "0%";
    $("player-state").textContent = state.paused ? "Paused" : "Playing";
    const second = Math.floor(state.position / 1000);
    if (!state.paused && second > 0 && second % 10 === 0 && second !== lastSavedSecond) {
      lastSavedSecond = second;
      saveCurrentProgress();
    }
    if (state.paused) saveCurrentProgress();
  });
  player.connect().then((connected) => {
    if (connected) $("player-state").textContent = "Connecting player...";
  });
}
window.onSpotifyWebPlaybackSDKReady = setupPlayer;

$("search-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const query = $("search-query").value.trim();
  if (query.length >= 2) searchSpotify(query, $("search-type").value);
});
$("track-review-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!currentTrack) return showMessage($("review-target"), "Select a song before posting a review.", true);
  try {
    await api("/api/comments", {
      method: "POST",
      body: JSON.stringify({ type: "track", id: currentTrack.uri, comment: $("track-comment").value, rating: $("track-rating").value || null })
    });
    $("track-comment").value = ""; $("track-rating").value = "";
    await loadComments("track", currentTrack.uri, $("track-review-list"));
  } catch (error) { showMessage($("review-target"), error.message, true); }
});
$("toggle-play").addEventListener("click", () => player?.togglePlay());
$("previous").addEventListener("click", () => player?.previousTrack());
$("next").addEventListener("click", () => player?.nextTrack());
window.addEventListener("beforeunload", () => {
  if (currentTrack && navigator.sendBeacon) {
    const payload = JSON.stringify({
      trackUri: currentTrack.uri, trackName: currentTrack.name, artistName: currentTrack.artist,
      positionMs: currentPositionMs, durationMs: currentDurationMs
    });
    // Periodic saves above are the reliable path; beforeunload is best-effort only.
    navigator.sendBeacon("/api/progress-beacon", new Blob([payload], { type: "application/json" }));
  }
});

(async function init() {
  try {
    const user = await api("/api/me");
    $("nav-login").style.display = "none"; $("nav-register").style.display = "none";
    $("user-menu").style.display = "inline-block"; $("welcome-name").textContent = user.name.split(" ")[0];
    $("profile-name").textContent = user.name; $("profile-email").textContent = user.email;
    $("profile-since").textContent = `Member since ${new Date(user.created_at).toLocaleDateString()}`;
    $("user-menu-toggle").addEventListener("click", (e) => { e.stopPropagation(); $("user-dropdown").classList.toggle("open"); });
    document.addEventListener("click", (e) => { if (!$("user-dropdown").contains(e.target)) $("user-dropdown").classList.remove("open"); });
    const status = await api("/api/spotify/status");
    spotifyConnected = status.connected;
    if (spotifyConnected) {
      $("spotify-status").textContent = "Spotify connected";
      $("spotify-connect").textContent = "Reconnect Spotify";
      showMessage($("search-message"), "Spotify is connected. Search for a song, artist, or playlist.");
      // SDK callback fires after its external script is ready.
      if (window.Spotify) setupPlayer();
    } else {
      $("spotify-status").textContent = "Spotify not connected";
      showMessage($("search-message"), "Connect your Spotify account to start searching.");
    }
  } catch {
    showMessage($("search-message"), "Sign in to Studio 11508, then connect your Spotify account.", true);
    $("spotify-connect").textContent = "Sign in first";
    $("spotify-connect").href = "login.html";
  }
})();
