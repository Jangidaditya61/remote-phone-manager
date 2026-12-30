// Login for ws-scrcpy. Passwords are stored only as salted scrypt hashes (store.js).
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const os = require("os");
const store = require("./store");

const PROVIDER_HTML = fs.readFileSync(path.join(__dirname, "provider.html"), "utf8");

require("./reconnect"); // starts the automatic reconnect
const COOKIE = "wsp_session";
const LIFETIME = 12 * 60 * 60 * 1000;
const REMEMBER_LIFETIME = 30 * 24 * 60 * 60 * 1000;
const sessions = new Map(); // token -> { username, expiry }; cleared when the server restarts
let failures = 0, lockedUntil = 0;

// Only this PC's own names and addresses, and only pages served by this server (blocks other websites).
const localHost = (req) => {
    const name = (req.headers.host || "").replace(/:\d+$/, "").toLowerCase();
    const own = Object.values(os.networkInterfaces()).flat().filter((i) => i.family === "IPv4").map((i) => i.address);
    return ["localhost", "[::1]", os.hostname().toLowerCase(), ...own].includes(name);
};
const sameOrigin = (req) => !req.headers.origin || req.headers.origin === "http://" + req.headers.host;

function token(req) {
    const found = (req.headers.cookie || "").match(new RegExp("(?:^|; )" + COOKIE + "=([a-f0-9]{64})"));
    return found && found[1];
}
// Re-reads the account from the store every time, so a deleted user or a
// changed role takes effect immediately, not just at the next sign-in.
function currentUser(req) {
    const session = sessions.get(token(req));
    if (!session || session.expiry < Date.now()) return null;
    return store.user(session.username) || null;
}

// Two completely separate sign-in doors, never one shared form that branches
// afterward: /login only ever signs in a company (owner/employee); /provider/login
// only ever signs in the provider account. Each refuses the other kind of
// account right at the password check, with its own message - see signIn().
const DOORS = {
    company: {
        action: "/login",
        logo: "WS",
        brand: "Phone Control",
        title: "Sign in",
        accent: "#0d9488",
        otherDoor: { href: "/provider/login", label: "Provider portal sign-in \u2192" },
        guide: "Sign in here with the username and password your company gave you. An owner then sees <b>Team</b> to manage phones and staff; an employee sees only the phones they were given access to.",
    },
    provider: {
        action: "/provider/login",
        logo: "P",
        brand: "Provider Portal",
        title: "Provider sign in",
        accent: "#7c3aed",
        otherDoor: { href: "/login", label: "Company portal sign-in \u2192" },
        guide: "This door is only for the platform provider's own account, used to create companies and their owner logins. A company's own staff sign in at the Company Portal instead.",
    },
};

function page(res, status, message, doorName = "company") {
    const door = DOORS[doorName];
    res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${door.title} - ${door.brand}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<style>
:root {
  color-scheme: light dark;
  --accent: ${door.accent};
  --accent-ink: #fff;
  --navy-900: #0b1f38; --navy-800: #0f2a4a; --navy-700: #15345d;
  --grey-50: #f8fafc; --grey-100: #eef1f6; --grey-200: #e3e8ef; --grey-500: #64748b; --grey-700: #334155; --grey-900: #0f172a;
  --danger: #dc2626; --danger-bg: #fef2f2; --danger-border: #fecaca;
  --bg: var(--navy-900); --card: #fff; --text: var(--grey-900); --sub: var(--grey-500); --border: var(--grey-200);
  --radius-sm: 6px; --radius-md: 10px; --radius-lg: 16px;
  --shadow-lg: 0 24px 64px rgba(11,31,56,.28), 0 2px 8px rgba(11,31,56,.12);
  --font: "Inter", system-ui, "Segoe UI", sans-serif;
}
html[data-theme="dark"] { --card: #1b2434; --text: #eef1f6; --sub: #93a1b8; --border: #2c3b54; --grey-100: #233045; }
* { box-sizing: border-box; }
body {
  margin: 0; min-height: 100vh; font-family: var(--font); color: var(--text);
  display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(360px, 560px);
  background: var(--bg);
}
@media (max-width: 880px) { body { grid-template-columns: 1fr; } }

/* Left brand panel */
.brand-panel {
  position: relative; overflow: hidden; display: flex; flex-direction: column; justify-content: space-between;
  padding: 48px clamp(28px, 5vw, 72px); color: #fff;
  background: radial-gradient(1200px 600px at -10% -10%, var(--navy-700), var(--navy-900) 60%);
}
@media (max-width: 880px) { .brand-panel { padding: 28px 24px; } .brand-panel .pitch, .brand-panel .foot { display: none; } }
.brand-panel::after {
  content: ""; position: absolute; inset: auto -20% -30% auto; width: 70%; height: 70%;
  background: radial-gradient(circle, ${door.accent}33, transparent 60%); pointer-events: none;
}
.brand-mark { display: flex; align-items: center; gap: 12px; font-weight: 700; font-size: 18px; z-index: 1; }
.brand-mark .logo { display: grid; place-items: center; width: 40px; height: 40px; border-radius: var(--radius-md); background: var(--accent); color: var(--accent-ink); font-weight: 800; box-shadow: 0 8px 20px rgba(0,0,0,.25); }
.pitch { z-index: 1; max-width: 460px; }
.pitch h2 { font-size: clamp(26px, 3vw, 36px); line-height: 1.25; margin: 0 0 14px; font-weight: 700; }
.pitch p { color: #c7d2e3; font-size: 15px; line-height: 1.6; margin: 0; }
.foot { z-index: 1; color: #90a0ba; font-size: 13px; }

/* Right form panel */
.form-panel { display: grid; place-items: center; padding: 32px 20px; background: var(--grey-50); }
html[data-theme="dark"] .form-panel { background: #11182a; }
.card { position: relative; width: min(400px, 100%); padding: 40px 36px 32px; border-radius: var(--radius-lg); background: var(--card); box-shadow: var(--shadow-lg); border: 1px solid var(--border); }
.card-top { display: flex; align-items: center; gap: 10px; margin-bottom: 26px; }
#theme-toggle { margin-left: auto; width: 32px; height: 32px; border-radius: 50%; border: 1px solid var(--border); background: linear-gradient(90deg, var(--text) 50%, transparent 50%); cursor: pointer; padding: 0; transition: transform .15s; }
#theme-toggle:hover { transform: scale(1.08); }
h1 { margin: 0 0 6px; font-size: 24px; font-weight: 700; letter-spacing: -.01em; }
.sub { margin: 0 0 24px; color: var(--sub); font-size: 14px; }
label { display: block; margin-bottom: 16px; font-size: 13px; font-weight: 600; color: var(--grey-700); }
html[data-theme="dark"] label { color: var(--sub); }
input[type=text], input[type=password] {
  box-sizing: border-box; width: 100%; margin-top: 7px; padding: 12px 14px; font: 14px/1.4 var(--font); color: var(--text);
  background: var(--card); border: 1.5px solid var(--border); border-radius: var(--radius-md); transition: border-color .15s, box-shadow .15s;
}
input[type=text]:hover, input[type=password]:hover { border-color: var(--grey-500); }
input[type=text]:focus, input[type=password]:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 18%, transparent); }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.remember { display: flex; align-items: center; gap: 8px; font-weight: 500; color: var(--text); font-size: 14px; margin-bottom: 22px; }
.remember input { width: 17px; height: 17px; accent-color: var(--accent); }
button.submit {
  width: 100%; padding: 13px; font: 700 15px var(--font); border: 0; border-radius: var(--radius-md); background: var(--accent); color: var(--accent-ink);
  cursor: pointer; transition: filter .15s, transform .1s, box-shadow .15s; box-shadow: 0 2px 8px color-mix(in srgb, var(--accent) 35%, transparent);
  display: flex; align-items: center; justify-content: center; gap: 8px;
}
button.submit:hover { filter: brightness(1.08); box-shadow: 0 4px 16px color-mix(in srgb, var(--accent) 45%, transparent); }
button.submit:active { transform: scale(.98); }
button.submit:disabled { cursor: progress; filter: brightness(.95); }
.spinner { display: none; width: 15px; height: 15px; border-radius: 50%; border: 2px solid #ffffff55; border-top-color: #fff; animation: spin .7s linear infinite; }
button.submit:disabled .spinner { display: inline-block; }
@keyframes spin { to { transform: rotate(360deg); } }
.links { display: flex; flex-wrap: wrap; gap: 10px 18px; justify-content: space-between; margin-top: 20px; font-size: 13px; }
.links a, .links button.link { background: none; border: 0; padding: 0; font: inherit; font-weight: 600; color: var(--accent); cursor: pointer; text-decoration: none; }
.links a:hover, .links button.link:hover { text-decoration: underline; }
.note { display: none; margin-top: 14px; padding: 12px 14px; border-radius: var(--radius-sm); background: color-mix(in srgb, var(--accent) 10%, var(--grey-50)); border: 1px solid color-mix(in srgb, var(--accent) 28%, transparent); font-size: 13px; color: var(--text); line-height: 1.5; }
html[data-theme="dark"] .note { background: color-mix(in srgb, var(--accent) 16%, transparent); }
.note.open { display: block; }
p.error { display: flex; align-items: center; gap: 8px; color: var(--danger); background: var(--danger-bg); border: 1px solid var(--danger-border); border-radius: var(--radius-sm); margin: 0 0 18px; padding: 10px 12px; font-size: 13px; font-weight: 500; }
html[data-theme="dark"] p.error { background: #3a1414; border-color: #5c1f1f; }
</style></head><body>
<div class="brand-panel">
  <div class="brand-mark"><span class="logo">${door.logo}</span><span>${door.brand}</span></div>
  <div class="pitch">
    <h2>Manage every connected phone from one secure place.</h2>
    <p>Screen mirroring, device control and team access, organised by company and role.</p>
  </div>
  <div class="foot">&copy; ${new Date().getFullYear()} Phone Control. Created by Aditya Jangid. Internal use only.</div>
</div>
<div class="form-panel">
<form class="card" method="post" action="${door.action}" id="signin-form">
<div class="card-top"><button type="button" id="theme-toggle" aria-label="Toggle dark mode"></button></div>
<h1>${door.title}</h1>
<p class="sub">Enter your username and password</p>
${message ? "<p class=\"error\" role=\"alert\">" + message + "</p>" : ""}
<label>Username or email<input type="text" name="username" autocomplete="username" required autofocus></label>
<label>Password<input type="password" name="password" autocomplete="current-password" required></label>
<label class="remember"><input type="checkbox" name="remember" value="1"> Remember me for 30 days</label>
<button class="submit" type="submit"><span class="spinner"></span><span>Sign in</span></button>
<div class="links">
<button type="button" class="link" data-note="forgot">Forgot password?</button>
<button type="button" class="link" data-note="guide">User guide</button>
<a href="${door.otherDoor.href}">${door.otherDoor.label}</a>
</div>
<p class="note" data-for="forgot">Passwords aren't emailed or reset automatically. Ask whoever created your account to set a new one for you.</p>
<p class="note" data-for="guide">${door.guide}</p>
</form>
</div>
<script>
const root = document.documentElement;
const toggle = document.getElementById("theme-toggle");
const apply = (t) => { root.dataset.theme = t; localStorage.setItem("wsp-theme", t); };
apply(localStorage.getItem("wsp-theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
toggle.onclick = () => apply(root.dataset.theme === "dark" ? "light" : "dark");
document.querySelectorAll("[data-note]").forEach((b) => (b.onclick = () => {
    const note = document.querySelector('.note[data-for="' + b.dataset.note + '"]');
    const open = note.classList.contains("open");
    document.querySelectorAll(".note").forEach((n) => n.classList.remove("open"));
    if (!open) note.classList.add("open");
}));
// Purely a loading indicator: the form still submits normally (no preventDefault).
document.getElementById("signin-form").addEventListener("submit", (e) => {
    e.target.querySelector("button.submit").disabled = true;
});
</script>
</body></html>`);
}

function redirect(res, to, cookie) {
    const headers = { Location: to, "Cache-Control": "no-store" };
    if (cookie) headers["Set-Cookie"] = cookie;
    res.writeHead(303, headers);
    res.end();
}

function signIn(req, res, doorName) {
    let body = "";
    req.on("data", (chunk) => {
        body += chunk;
        if (body.length > 4096) req.destroy();
    });
    req.on("end", () => {
        // Defense in depth: a single bad request here must never be able to crash the
        // whole process (and every other company's session with it). store.js's own
        // lookups are now safe against this, but this still catches anything unforeseen.
        try {
            if (Date.now() < lockedUntil) return page(res, 429, "Too many attempts. Wait 30 seconds.", doorName);
            const form = new URLSearchParams(body);
            const user = store.verify(form.get("username"), form.get("password"));
            const wrongDoor = user && (doorName === "provider" ? user.role !== "super" : user.role === "super");
            if (!user || wrongDoor) {
                if (++failures >= 5) { failures = 0; lockedUntil = Date.now() + 30000; }
                // A right password at the wrong door still says "wrong username or password":
                // confirming an account merely exists would let someone probe for usernames.
                return page(res, 401, "Wrong username or password.", doorName);
            }
            failures = 0;
            const remember = form.get("remember") === "1";
            const lifetime = remember ? REMEMBER_LIFETIME : LIFETIME;
            const id = crypto.randomBytes(32).toString("hex");
            sessions.set(id, { username: user.username, expiry: Date.now() + lifetime });
            // Without "remember me" the cookie has no Max-Age, so it also clears when the browser closes;
            // the server-side expiry above still caps it at 12 hours either way.
            const maxAge = remember ? `; Max-Age=${Math.round(lifetime / 1000)}` : "";
            redirect(res, doorName === "provider" ? "/provider" : "/", `${COOKIE}=${id}; HttpOnly; SameSite=Strict; Path=/${maxAge}`);
        } catch {
            page(res, 400, "Something went wrong. Please try again.", doorName);
        }
    });
}

const API_PATHS = ["/api/connect", "/api/pair", "/api/qr", "/api/qr-status", "/api/phones", "/api/unlock", "/api/reconnect"];

exports.middleware = (req, res, next) => {
    if (!localHost(req)) { res.writeHead(403); return res.end("Forbidden"); }
    const path = req.url.split("?")[0];
    if (path === "/login" || path === "/provider/login") {
        const doorName = path === "/provider/login" ? "provider" : "company";
        if (req.method !== "POST") return page(res, 200, null, doorName);
        if (!sameOrigin(req)) { res.writeHead(403); return res.end("Forbidden"); }
        return signIn(req, res, doorName);
    }
    if (path === "/logout") {
        const wasSuper = (currentUser(req) || {}).role === "super";
        sessions.delete(token(req));
        return redirect(res, wasSuper ? "/provider/login" : "/login", `${COOKIE}=; Max-Age=0; Path=/`);
    }
    const user = currentUser(req);
    // Two separate portals with two separate sign-in doors: "super" (the platform
    // provider) only ever reaches /provider, through /provider/login. A company's
    // owner and its employees only ever reach the main site, through /login.
    if (!user) return redirect(res, path === "/provider" ? "/provider/login" : "/login");
    if (user.role === "super" && path !== "/provider" && !path.startsWith("/api/")) return redirect(res, "/provider");
    if (user.role !== "super" && path === "/provider") return redirect(res, "/");
    if (path === "/provider") {
        if (req.method !== "GET") { res.writeHead(405); return res.end(); }
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        return res.end(PROVIDER_HTML);
    }
    if (path.startsWith("/api/admin/") || API_PATHS.includes(path)) {
        const json = (req.headers["content-type"] || "").startsWith("application/json");
        if (req.method !== "POST" || !json || !sameOrigin(req)) { res.writeHead(403); return res.end("Forbidden"); }
        if (path.startsWith("/api/admin/")) return respondJson(req, res, async () => require("./admin")(await readBody(req), path.slice("/api/admin/".length), user));
        return require("./devices")(req, res, path, user);
    }
    next();
};

// Shared helper for the simple JSON endpoints in admin.js: read the body, run
// the handler, send the answer. devices.js still reads its own body (it also
// has to stream adb's reply through), so this is only used for /api/admin/*.
function readBody(req) {
    return new Promise((ok) => {
        let body = "";
        req.on("data", (chunk) => {
            body += chunk;
            if (body.length > 4096) req.destroy();
        });
        req.on("end", () => {
            try { ok(JSON.parse(body)); } catch { ok({}); }
        });
    });
}
async function respondJson(req, res, run) {
    let answer;
    try { answer = await run(); } catch (e) { answer = { ok: false, message: e.message || "Something went wrong." }; }
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(answer));
}

// Used for every WebSocket connection (screen, control, files).
exports.verifyClient = (info) => localHost(info.req) && sameOrigin(info.req) && !!currentUser(info.req);
