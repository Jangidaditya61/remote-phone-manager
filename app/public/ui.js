// Extra controls on the phone list. To undo: delete this file and its <script> in index.html.
(() => {
    const make = (tag, props) => Object.assign(document.createElement(tag), props);
    const header = make("header", { className: "ui-header" });
    header.innerHTML = `<div class="ui-brand"><span class="ui-logo">WS</span> Phone Control</div>
<nav class="ui-nav" aria-label="Main">
<button type="button" data-act="home" aria-current="page">Devices</button>
<button type="button" data-act="add" hidden>+ Add device</button>
<button type="button" data-act="manage" hidden>Team</button>
<button type="button" data-act="reconnect">Reconnect</button>
<button type="button" data-act="help">How to connect</button>
<button type="button" data-act="reload">Refresh</button>
</nav>
<div class="ui-right">
<details class="ui-profile"><summary><span class="ui-avatar">?</span> <span class="ui-profile-name">...</span></summary>
<div class="ui-menu"><b class="ui-profile-name2">...</b><small class="ui-profile-sub">Signed in on this PC</small>
<form class="ui-password"><label>New password<input type="password" minlength="8" autocomplete="new-password" required></label><button>Change password</button></form>
<span>Theme colour</span><div class="ui-swatches"></div></div></details>
<button type="button" class="ui-logout" data-act="logout">Logout</button>
</div>`;
    let me = { username: "", role: "member", companyName: null };
    let myDeviceIds = new Set(); // real value loaded below; starts empty so nothing flashes before it loads
    // Uses the "send" helper declared further down (defined before any of these are called).
    async function loadMe() {
        me = await send("/api/admin/me");
        const name = header.querySelectorAll(".ui-profile-name, .ui-profile-name2");
        name.forEach((n) => (n.textContent = me.username));
        header.querySelector(".ui-avatar").textContent = (me.username[0] || "?").toUpperCase();
        // Only a company's owner or a team member ever load this page: the provider
        // ("super") account is kept on its own separate portal (auth.js redirects it there).
        header.querySelector(".ui-profile-sub").textContent = (me.role === "owner" ? "Company owner \u2014 " : "Team member \u2014 ") + (me.companyName || "");
        header.querySelector('[data-act="add"]').hidden = me.role === "member";
        header.querySelector('[data-act="manage"]').hidden = me.role === "member";
    }
    async function loadMyDevices() {
        const r = await send("/api/admin/my-devices");
        myDeviceIds = r.all ? null : new Set(r.ids);
        refresh();
    }
    header.querySelector(".ui-password").onsubmit = async (e) => {
        e.preventDefault();
        const input = e.target.querySelector("input");
        const r = await send("/api/admin/change-password", { password: input.value });
        input.value = "";
        alert(r.message);
    };
    // Auto-detects a phone that's plugged in (or already Wi-Fi connected) but not
    // yet added to this company, so an owner never has to type an address for the
    // simple case - just plug in, allow the prompt on the phone, then tap one button.
    const detect = make("div", { className: "ui-detect", hidden: true });
    detect.innerHTML = `<span class="ui-detect-icon">\u{1F4F1}</span><span class="ui-detect-text"></span>
<button type="button" class="ui-detect-add">Add this phone</button>
<button type="button" class="ui-detect-dismiss" aria-label="Dismiss">\u2715</button>`;
    const dismissed = new Set();
    let detectBusy = false;
    async function checkForNewDevice() {
        if (me.role === "member" || detectBusy) return;
        detectBusy = true;
        try {
            const r = await send("/api/admin/unclaimed");
            const found = (r.devices || []).find((d) => !dismissed.has(d.id));
            if (!found) { detect.hidden = true; return; }
            detect.dataset.id = found.id;
            detect.querySelector(".ui-detect-text").textContent = `New phone found: ${found.name || found.id} - not added to your company yet.`;
            detect.hidden = false;
        } catch {
            // Quietly skip this round; the next poll tries again.
        } finally {
            detectBusy = false;
        }
    }
    detect.querySelector(".ui-detect-add").onclick = async () => {
        const id = detect.dataset.id;
        detect.querySelector(".ui-detect-add").disabled = true;
        const r = await send("/api/admin/claim", { id });
        detect.querySelector(".ui-detect-add").disabled = false;
        if (r.ok) { detect.hidden = true; loadMyDevices(); } else alert(r.message);
    };
    detect.querySelector(".ui-detect-dismiss").onclick = () => {
        dismissed.add(detect.dataset.id);
        detect.hidden = true;
    };

    const bar = make("div", { className: "ui-bar" });
    const search = make("input", { type: "search", placeholder: "Search phones", ariaLabel: "Search phones", hidden: true });
    const count = make("span", { className: "ui-count", role: "status" });
    bar.append(count, search);

    const colours = { Blue: "#1f5fd1", Teal: "#00796b", Purple: "#6d3fc4", Rose: "#c2255c", Orange: "#b85200" };
    const useColour = (name) => {
        const chosen = colours[name] ? name : "Blue";
        document.documentElement.style.setProperty("--ui-accent", colours[chosen]);
        localStorage.setItem("ui-colour", chosen);
        header.querySelectorAll(".ui-swatches button").forEach((b) => b.setAttribute("aria-pressed", b.title === chosen));
    };
    for (const [name, value] of Object.entries(colours)) {
        const swatch = make("button", { type: "button", title: name, ariaLabel: name, onclick: () => useColour(name) });
        swatch.style.background = value;
        header.querySelector(".ui-swatches").append(swatch);
    }
    useColour(localStorage.getItem("ui-colour"));

    const help = make("dialog", { className: "ui-help" });
    help.innerHTML = `<h2>Connect your phone</h2>
<div class="ui-tabs"><button type="button" data-tab="usb">USB cable</button><button type="button" data-tab="wifi">Wi-Fi</button></div>
<ol data-panel="usb"><li>Settings &rarr; About phone: tap <b>Build number</b> 7 times.</li><li>In Developer options, turn on <b>USB debugging</b>.</li><li>Plug the phone into this PC.</li><li>Tap <b>Allow</b> on the phone.</li></ol>
<ol data-panel="wifi"><li>Connect by USB first.</li><li>Put the phone and PC on the same Wi-Fi.</li><li>Run <b>Connect phone over Wi-Fi.bat</b>.</li><li>Unplug the cable.</li></ol>
<form method="dialog"><button>Close</button></form>`;
    const show = (name) => {
        help.querySelectorAll("[data-panel]").forEach((p) => (p.hidden = p.dataset.panel !== name));
        help.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.tab === name));
    };
    help.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => show(b.dataset.tab)));
    show("usb");
    const add = make("dialog", { className: "ui-help ui-add" });
    add.innerHTML = `<h2>Add a device</h2>
<p><b>USB:</b> plug in each phone and tap <b>Allow</b>. They appear in the list by themselves.</p>
<h3>QR code (easiest, Android 11+)</h3>
<p>Phone: Developer options &rarr; Wireless debugging &rarr; <b>Pair device with QR code</b>, then scan.</p>
<button type="button" class="ui-qr-show">Show QR code</button>
<div class="ui-qr" hidden></div>
<p class="ui-qr-status" role="status"></p>
<form data-api="/api/connect"><h3>Wi-Fi: connect <button type="button" class="ui-info" aria-expanded="false" aria-label="How to get the phone address">i</button></h3>
<div class="ui-note" hidden><b>Where to find the address</b><ol>
<li>Phone and PC must be on the same Wi-Fi.</li>
<li>On the phone open <b>Developer options &rarr; Wireless debugging</b>. No Developer options? Tap <b>Build number</b> 7 times in About phone.</li>
<li>Turn it on and tap its name to open it.</li>
<li>Copy <b>IP address &amp; port</b> from that screen into the box below.</li></ol>
Android 10 or older: connect by USB and run <b>Connect phone over Wi-Fi.bat</b>.</div>
<input name="address" placeholder="192.168.1.20:5555" aria-label="Phone address" required><button>Connect</button></form>
<form data-api="/api/pair"><h3>Wi-Fi: pair first (Android 11+) <button type="button" class="ui-info" aria-expanded="false" aria-label="How to get the pairing code">i</button></h3>
<div class="ui-note" hidden><b>Where to find the pairing details</b><ol>
<li>Open <b>Wireless debugging</b> on the phone.</li>
<li>Tap <b>Pair device with pairing code</b>.</li>
<li>Type the <b>IP address &amp; port</b> and <b>6-digit code</b> from that small box into the boxes below.</li>
<li>Keep the box open on the phone and click <b>Pair</b>.</li>
<li>Then use <b>Connect</b> above. Its port is different from the pairing port.</li></ol></div>
<input name="address" placeholder="Pairing IP:port" aria-label="Pairing address" required>
<input name="code" placeholder="6-digit code" aria-label="Pairing code" inputmode="numeric" required><button>Pair</button></form>
<p class="ui-result" role="status"></p>
<form method="dialog"><button>Close</button></form>`;
    const result = add.querySelector(".ui-result");
    add.querySelectorAll("[data-api]").forEach((form) => (form.onsubmit = async (e) => {
        e.preventDefault();
        const button = form.querySelector("button");
        button.disabled = true;
        result.textContent = "Working...";
        try {
            const r = await fetch(form.dataset.api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(new FormData(form))) });
            if (r.redirected) return location.assign("/login");
            const answer = await r.json();
            result.textContent = answer.message + (answer.ok && form.dataset.api === "/api/pair" ? " Now use Connect with the address on the Wireless debugging screen." : "");
        } catch {
            result.textContent = "The server did not answer.";
        } finally {
            button.disabled = false;
        }
    }));
    add.querySelectorAll(".ui-info").forEach((button) => (button.onclick = () => {
        const note = button.parentElement.nextElementSibling;
        note.hidden = !note.hidden;
        button.setAttribute("aria-expanded", !note.hidden);
    }));
    const qrBox = add.querySelector(".ui-qr");
    const qrStatus = add.querySelector(".ui-qr-status");
    const qrButton = add.querySelector(".ui-qr-show");
    const post = async (url) => {
        const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        if (r.redirected) location.assign("/login");
        return r.json();
    };
    let poll = 0;
    const stopQr = (message) => {
        clearTimeout(poll);
        qrBox.hidden = true;
        qrButton.disabled = false;
        qrStatus.textContent = message;
    };
    const check = async () => {
        try {
            const s = await post("/api/qr-status");
            if (s.state !== "waiting") return stopQr(s.message);
            qrStatus.textContent = s.message;
            poll = setTimeout(check, 2000);
        } catch {
            stopQr("The server did not answer.");
        }
    };
    qrButton.onclick = async () => {
        clearTimeout(poll);
        qrButton.disabled = true;
        try {
            qrBox.innerHTML = (await post("/api/qr")).svg;
            qrBox.hidden = false;
            check();
        } catch {
            stopQr("The server did not answer.");
        }
    };
    add.addEventListener("close", () => stopQr(""));
    document.body.append(add);
    const open = make("button", { type: "button", className: "ui-unlock-open", textContent: "\u{1F512} Unlock phone" });
    const lock = make("dialog", { className: "ui-help ui-add ui-lock" });
    lock.innerHTML = `<h2>Unlock phone</h2>
<label>Phone <select></select></label>
<p><button type="button" data-unlock="wake">Wake screen</button></p>
<form data-unlock="pin"><h3>PIN or password</h3>
<input type="password" autocomplete="off" aria-label="Phone PIN or password" required minlength="4"><button>Unlock</button></form>
<form data-unlock="pattern"><h3>Pattern</h3><p>Click the dots in your pattern's order.</p>
<div class="ui-dots"></div><button>Unlock</button><button type="button" class="ui-clear">Clear</button></form>
<p class="ui-result" role="status"></p>
<form method="dialog"><button>Close</button></form>`;
    const select = lock.querySelector("select");
    const note = lock.querySelector(".ui-result");
    const secretBox = lock.querySelector("input");
    const dots = lock.querySelector(".ui-dots");
    let pattern = "";
    const clearPattern = () => {
        pattern = "";
        dots.querySelectorAll("button").forEach((b) => { b.textContent = ""; b.setAttribute("aria-pressed", "false"); });
    };
    for (let i = 1; i <= 9; i++) {
        const dot = make("button", { type: "button", ariaLabel: "Dot " + i });
        dot.onclick = () => {
            if (pattern.includes(i)) return;
            pattern += i;
            dot.textContent = pattern.length;
            dot.setAttribute("aria-pressed", "true");
        };
        dots.append(dot);
    }
    lock.querySelector(".ui-clear").onclick = clearPattern;
    const send = async (url, data) => {
        const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
        if (r.redirected) location.assign("/login");
        return r.json();
    };
    const run = async (action, secret) => {
        if (!select.value) return (note.textContent = "No phone is connected.");
        const buttons = lock.querySelectorAll("[data-unlock] button, button[data-unlock]");
        buttons.forEach((b) => (b.disabled = true));
        note.textContent = "Working...";
        try {
            note.textContent = (await send("/api/unlock", { udid: select.value, action, secret })).message;
        } catch {
            note.textContent = "The server did not answer.";
        }
        buttons.forEach((b) => (b.disabled = false));
    };
    lock.querySelector('button[data-unlock="wake"]').onclick = () => run("wake");
    lock.querySelectorAll("form[data-unlock]").forEach((form) => (form.onsubmit = (e) => {
        e.preventDefault();
        const secret = form.dataset.unlock === "pin" ? secretBox.value : pattern;
        secretBox.value = "";
        clearPattern();
        run(form.dataset.unlock, secret);
    }));
    open.onclick = async () => {
        note.textContent = "";
        lock.showModal();
        try {
            const { phones } = await send("/api/phones", {});
            select.replaceChildren(...phones.map((p) => new Option(p.name, p.id)));
            const current = new URLSearchParams(location.hash.slice(2)).get("udid");
            if (phones.some((p) => p.id === current)) select.value = current;
            if (!phones.length) note.textContent = "No phone is connected.";
        } catch {
            note.textContent = "The server did not answer.";
        }
    };
    lock.addEventListener("close", () => { secretBox.value = ""; clearPattern(); });
    // Keep typing in this panel from also being sent to the mirrored phone.
    ["keydown", "keyup", "keypress"].forEach((type) => window.addEventListener(type, (e) => { if (lock.open && e.key !== "Escape") e.stopImmediatePropagation(); }, true));
    document.body.append(open, lock);
    // "Manage" panel: a different dialog for a super account (companies) than for an owner (team + devices).
    const manage = make("dialog", { className: "ui-help ui-add ui-manage" });
    manage.innerHTML = `<h2 class="ui-manage-title">Manage</h2><div class="ui-manage-body"></div>
<form method="dialog"><button>Close</button></form>`;
    const manageBody = manage.querySelector(".ui-manage-body");
    const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

    // Only a company's owner ever opens this panel (the provider/"super" account has its
    // own separate portal at /provider, so there is no company-creation UI on this page).
    async function renderOwnerPanel() {
        manage.querySelector(".ui-manage-title").textContent = "Team";
        const [{ members }, companyDevices, { devices: unclaimedDevices }] = await Promise.all([
            send("/api/admin/members"), send("/api/admin/company-devices").then((r) => r.devices), send("/api/admin/unclaimed"),
        ]);
        const checkboxes = (prefix, selected) =>
            companyDevices.map((d) => `<label class="ui-check"><input type="checkbox" name="${prefix}" value="${escapeHtml(d.id)}" ${selected.includes(d.id) ? "checked" : ""}>${escapeHtml(d.name)}</label>`).join("") ||
            "<p>Claim a device below first.</p>";
        manageBody.innerHTML = `
<h3>Add a team member</h3>
<form class="ui-create-member"><input name="username" placeholder="Username" required>
<input name="password" type="password" placeholder="Password (8+ chars)" minlength="8" required>
<p>Devices this person can use:</p><div class="ui-checks">${checkboxes("devices", [])}</div>
<button>Create</button></form>
<p class="ui-manage-result" role="status"></p>
<h3>Team members</h3>
${members.map((m) => `<div class="ui-member"><b>${escapeHtml(m.username)}</b>
<button type="button" class="ui-member-delete" data-user="${escapeHtml(m.username)}">Remove</button>
<form class="ui-member-devices" data-user="${escapeHtml(m.username)}"><div class="ui-checks">${checkboxes("devices", m.devices)}</div><button>Save access</button></form></div>`).join("") || "<p>No team members yet.</p>"}
<h3>Your company's devices</h3>
<ul class="ui-device-list">${companyDevices.map((d) => `<li>${escapeHtml(d.name)} <small>${escapeHtml(d.id)}</small></li>`).join("") || "<li>None yet.</li>"}</ul>
<h3>Unclaimed devices on this PC</h3>
<table class="ui-table"><thead><tr><th>Device</th><th></th></tr></thead><tbody>
${unclaimedDevices.map((d) => `<tr><td>${escapeHtml(d.name || d.id)}<br><small>${escapeHtml(d.id)}</small></td><td><button type="button" data-claim-go="${escapeHtml(d.id)}">Claim for my company</button></td></tr>`).join("") || '<tr><td colspan="2">None found. Plug in or connect a phone first.</td></tr>'}
</tbody></table>`;
        const result = manageBody.querySelector(".ui-manage-result");
        manageBody.querySelector(".ui-create-member").onsubmit = async (e) => {
            e.preventDefault();
            const form = new FormData(e.target);
            const r = await send("/api/admin/create-member", { username: form.get("username"), password: form.get("password"), devices: form.getAll("devices") });
            result.textContent = r.message;
            if (r.ok) { renderOwnerPanel(); loadMyDevices(); }
        };
        manageBody.querySelectorAll(".ui-member-devices").forEach((form) => (form.onsubmit = async (e) => {
            e.preventDefault();
            const r = await send("/api/admin/set-member-devices", { username: form.dataset.user, devices: new FormData(form).getAll("devices") });
            alert(r.message);
            if (r.ok) loadMyDevices();
        }));
        manageBody.querySelectorAll(".ui-member-delete").forEach((button) => (button.onclick = async () => {
            if (!confirm(`Remove team member "${button.dataset.user}"?`)) return;
            const r = await send("/api/admin/delete-member", { username: button.dataset.user });
            alert(r.message);
            if (r.ok) renderOwnerPanel();
        }));
        manageBody.querySelectorAll("[data-claim-go]").forEach((button) => (button.onclick = async () => {
            const r = await send("/api/admin/claim", { id: button.dataset.claimGo });
            alert(r.message);
            if (r.ok) { renderOwnerPanel(); loadMyDevices(); }
        }));
    }

    const reconnectButton = header.querySelector('[data-act="reconnect"]');
    const actions = {
        manage: () => { manageBody.textContent = "Loading..."; manage.showModal(); renderOwnerPanel(); },
        reconnect: async () => {
            reconnectButton.disabled = true;
            reconnectButton.textContent = "Reconnecting...";
            try {
                const answer = await send("/api/reconnect", {});
                reconnectButton.textContent = "Reconnect";
                alert(answer.message);
            } catch {
                reconnectButton.textContent = "Reconnect";
                alert("The server did not answer.");
            }
            reconnectButton.disabled = false;
        },
        add: () => { result.textContent = ""; add.showModal(); },
        home: () => { location.hash = ""; scrollTo({ top: 0, behavior: "smooth" }); },
        help: () => help.showModal(),
        reload: () => location.reload(),
        logout: () => location.assign("/logout"),
    };
    header.querySelectorAll("[data-act]").forEach((b) => (b.onclick = actions[b.dataset.act]));
    const profile = header.querySelector(".ui-profile");
    addEventListener("click", (e) => { if (!profile.contains(e.target)) profile.open = false; });

    function refresh() {
        // The stream and file pages keep the whole screen.
        const full = /^#!/.test(location.hash) || document.body.classList.contains("stream");
        header.hidden = bar.hidden = full;
        if (full) detect.hidden = true;
        document.body.classList.toggle("ui-has-header", !full);
        const phones = [...document.querySelectorAll(".device-list .device")];
        const query = search.value.trim().toLowerCase();
        // Only phones this account may access are ever shown, even before a search is typed.
        const permitted = phones.filter((p) => myDeviceIds === null || [...myDeviceIds].some((id) => p.textContent.includes(id)));
        permitted.forEach((p) => (p.style.display = ""));
        phones.filter((p) => !permitted.includes(p)).forEach((p) => (p.style.display = "none"));
        search.hidden = permitted.length < 2 && !query;
        permitted.forEach((p) => p.classList.toggle("ui-filtered", !p.textContent.toLowerCase().includes(query)));
        const text = permitted.length === 1 ? "1 phone listed" : permitted.length + " phones listed";
        if (count.textContent !== text) count.textContent = text;
    }
    const rename = () => document.querySelectorAll(".tracker-name").forEach((n) => {
        if (n.textContent !== "My Android Devices") n.textContent = "My Android Devices";
    });
    // So typing with a laptop/PC keyboard works the moment a stream opens,
    // instead of making the user find and tick "Capture keyboard" themselves.
    const autoKeyboard = () => document.querySelectorAll('a[href*="action=stream"]').forEach((a) => {
        if (!a.href.includes("captureKeyboard=")) a.href += "&captureKeyboard=true";
    });
    new MutationObserver(() => { rename(); autoKeyboard(); }).observe(document.body, { childList: true, subtree: true });
    search.oninput = refresh;
    document.body.append(header, bar, help, manage, detect);
    addEventListener("hashchange", refresh);
    setInterval(refresh, 1000);
    setInterval(checkForNewDevice, 4000);
    rename();
    autoKeyboard();
    refresh();
    loadMe().then(checkForNewDevice);
    loadMyDevices();
})();
