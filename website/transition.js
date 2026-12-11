const root = document.documentElement;
const FADE_MS = 350;
function reveal() { requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add("is-loaded"))); }
function leave(go) { root.classList.remove("is-loaded"); setTimeout(go, FADE_MS); }
document.addEventListener("click", (e) => {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const link = e.target.closest("a");
  if (!link) return;
  const href = link.getAttribute("href");
  if (href && !href.startsWith("http") && !href.startsWith("#") && !href.startsWith("mailto:") && !link.hasAttribute("download") && link.target !== "_blank") {
    e.preventDefault(); leave(() => { window.location.href = href; });
  }
});
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", reveal); else reveal();
window.addEventListener("pageshow", (e) => { if (e.persisted) reveal(); });
