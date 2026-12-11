const byId = (id) => document.getElementById(id);
async function request(url, options = {}) {
  const response = await fetch(url, { credentials: "same-origin", ...options,
    headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}
async function displayGalleryComments(id) {
  const container = byId(`comments-${id}`); container.replaceChildren();
  try {
    const rows = await request(`/api/comments?type=gallery&id=${encodeURIComponent(id)}`);
    if (!rows.length) { const p = document.createElement("p"); p.className = "small-muted"; p.textContent = "No comments yet."; container.append(p); return; }
    rows.forEach((row) => {
      const item = document.createElement("article"); item.className = "review-item";
      const top = document.createElement("div"); top.className = "review-top";
      const author = document.createElement("strong"); author.textContent = row.author;
      const date = document.createElement("time"); date.textContent = new Date(row.created_at).toLocaleDateString();
      const comment = document.createElement("p"); comment.textContent = row.comment;
      top.append(author, date); item.append(top, comment); container.append(item);
    });
  } catch (error) { const p = document.createElement("p"); p.className = "notice error"; p.textContent = error.message; container.append(p); }
}
document.querySelectorAll(".gallery-comment-button").forEach((button) => button.addEventListener("click", () => displayGalleryComments(button.dataset.id)));
document.querySelectorAll(".gallery-review-form").forEach((form) => form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const id = form.dataset.id; const textarea = form.querySelector("textarea");
  try {
    await request("/api/comments", { method: "POST", body: JSON.stringify({ type: "gallery", id, comment: textarea.value, rating: null }) });
    textarea.value = ""; await displayGalleryComments(id);
  } catch (error) { alert(error.message); }
}));
(async function initGalleryProfile() {
  try {
    const user = await request("/api/me");
    byId("nav-login").style.display = "none"; byId("nav-register").style.display = "none";
    byId("user-menu").style.display = "inline-block"; byId("welcome-name").textContent = user.name.split(" ")[0];
    byId("profile-name").textContent = user.name; byId("profile-email").textContent = user.email;
    byId("profile-since").textContent = `Member since ${new Date(user.created_at).toLocaleDateString()}`;
    byId("user-menu-toggle").addEventListener("click", (e) => { e.stopPropagation(); byId("user-dropdown").classList.toggle("open"); });
    document.addEventListener("click", (e) => { if (!byId("user-dropdown").contains(e.target)) byId("user-dropdown").classList.remove("open"); });
  } catch {}
})();
