// "Add device": runs adb connect / adb pair. auth.js only lets signed-in users reach this,
// and only an "owner" or "super" account may add a device (role check below).
const { execFile } = require("child_process");
const store = require("./store");
const qr = require("./qr");
const unlock = require("./unlock");

const ADDRESS = /^(\d{1,3}\.){3}\d{1,3}:\d{1,5}$/;

function reply(res, ok, message) {
    res.writeHead(ok ? 200 : 400, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ ok, message }));
}
function denyRole(res) {
    res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ ok: false, message: "Your account cannot add devices. Ask your company owner." }));
}

// Arguments are passed as a list (no shell), after validation.
const adb = (args) =>
    new Promise((ok) => execFile("adb", args, { timeout: 20000, windowsHide: true }, (error, stdout, stderr) => ok(`${stdout}${stderr}`.trim())));

async function nameOf(id) {
    const model = await adb(["-s", id, "shell", "getprop", "ro.product.model"]);
    return /^[\x20-\x7e]{1,40}$/.test(model) ? model : id;
}

module.exports = (req, res, path, user) => {
    const canAddDevices = user.role === "owner" || user.role === "super";

    if (path === "/api/qr" || path === "/api/qr-status") {
        req.resume();
        if (path === "/api/qr" && !canAddDevices) return denyRole(res);
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        // A "super" account is the platform owner, not a company: it has nothing to auto-claim into.
        return res.end(JSON.stringify(path === "/api/qr" ? qr.start(user.role === "owner" ? user.companyId : null) : qr.status()));
    }
    let body = "";
    req.on("data", (chunk) => {
        body += chunk;
        if (body.length > 1024) req.destroy();
    });
    req.on("end", async () => {
        let data;
        try { data = JSON.parse(body); } catch { data = null; }
        if (path === "/api/reconnect") {
            const answer = await require("./reconnect")();
            res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
            return res.end(JSON.stringify(answer));
        }
        if (path === "/api/phones" || path === "/api/unlock") {
            const answer = await unlock(data || {}, path, user).catch((e) => ({ ok: false, message: e.message }));
            res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
            return res.end(JSON.stringify(answer));
        }
        if (!canAddDevices) return denyRole(res);
        const address = String((data && data.address) || "").trim();
        if (!ADDRESS.test(address)) return reply(res, false, "Enter the address as IP:port, for example 192.168.1.20:5555.");
        if (path === "/api/connect") {
            const answer = await adb(["connect", address]);
            const ok = /(^|\n)(already )?connected to /.test(answer);
            if (ok && user.role === "owner") await store.claimDevice(address, user.companyId, await nameOf(address));
            return reply(res, ok, answer || "adb did not answer.");
        }
        const code = String(data.code || "").trim();
        if (!/^\d{6}$/.test(code)) return reply(res, false, "The pairing code is 6 digits.");
        const answer = await adb(["pair", address, code]);
        reply(res, /Successfully paired/.test(answer), answer || "adb did not answer.");
    });
};
