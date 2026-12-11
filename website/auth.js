document.querySelectorAll('form[action="/api/login"], form[action="/api/register"]').forEach((form) => {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    const original = button.textContent;
    button.disabled = true; button.textContent = "Please wait...";
    const body = Object.fromEntries(new FormData(form).entries());
    try {
      const response = await fetch(form.action, {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not complete the request.");
      window.location.href = data.redirect || "index.html";
    } catch (error) {
      let message = form.querySelector(".form-error");
      if (!message) { message = document.createElement("p"); message.className = "form-error"; form.append(message); }
      message.textContent = error.message;
      button.disabled = false; button.textContent = original;
    }
  });
});
