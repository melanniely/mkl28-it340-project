const $ = id => document.getElementById(id);

async function post(path, params) {
    const res = await fetch(path, {
        method: 'POST', credentials: 'same-origin', body: new URLSearchParams(params || {})
    });
    if (res.status === 401) location.href = 'login.html';
    return res;
}

$('setup-btn').addEventListener('click', async () => {
    const res = await post('/api/mfa/setup');
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { $('msg').textContent = data.error || 'Could not start setup.'; return; }
    $('qr').src = data.qr;
    $('secret').textContent = data.secret;
    $('setup-box').style.display = 'block';
});

$('enable-btn').addEventListener('click', async () => {
    const res = await post('/api/mfa/enable', { code: $('code').value.trim() });
    $('msg').textContent = res.ok
    ? 'Two-factor authentication is on. You will be asked for a code at every login.'
    : 'That code did not match. Try again.';
});