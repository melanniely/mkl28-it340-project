fetch("/api/me", { credentials: "same-origin" })
  .then((response) => response.ok ? response.json() : null)
  .then((user) => {
    if (!user) return;
    const welcome = document.getElementById("welcome-name");
    const menu = document.getElementById("user-menu");
    if (welcome) welcome.textContent = user.name.split(" ")[0];
    if (menu) menu.style.display = "inline-block";
    const login = document.getElementById("nav-login");
    const register = document.getElementById("nav-register");
    if (login) login.style.display = "none";
    if (register) register.style.display = "none";
    const name = document.getElementById("profile-name");
    const email = document.getElementById("profile-email");
    const since = document.getElementById("profile-since");
    if (name) name.textContent = user.name;
    if (email) email.textContent = user.email;
    if (since) since.textContent = `Member since ${new Date(user.created_at).toLocaleDateString()}`;
    const toggle = document.getElementById("user-menu-toggle");
    const dropdown = document.getElementById("user-dropdown");
    if (toggle && dropdown && !toggle.dataset.bound) {
      toggle.dataset.bound = "true";
      toggle.addEventListener("click", (event) => { event.stopPropagation(); dropdown.classList.toggle("open"); });
      document.addEventListener("click", (event) => { if (!dropdown.contains(event.target)) dropdown.classList.remove("open"); });
    }
  }).catch(() => {});
