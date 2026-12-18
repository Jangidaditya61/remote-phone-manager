// QR pairing (Android 11+): show a QR code, wait for the phone to scan it, then pair and connect.
const crypto = require("crypto");
const childProcess = require("child_process");
const qrcode = require("./vendor/qrcode-generator/qrcode.js");
const store = require("./store");

const WAIT = 120000;
let session = null; // only the newest QR code is watched

const adb = (args) =>
    new Promise((ok) =>
        childProcess.execFile("adb", args, { timeout: 20000, windowsHide: true }, (error, stdout, stderr) => ok(`${stdout}${stderr}`.trim())),
    );
const pause = () => new Promise((ok) => setTimeout(ok, 1500));

// Lines of "adb mdns services" look like: <name> <type> <ip:port>
async function services(type) {
    return (await adb(["mdns", "services"]))
        .split(/\r?\n/)
        .map((line) => line.trim().split(/\s+/))
        .filter((f) => f.length === 3 && f[1].startsWith(type) && /^(\d{1,3}\.){3}\d{1,3}:\d{1,5}$/.test(f[2]))
        .map(([name, , address]) => ({ name, address }));
}

async function claim(companyId, id) {
    if (!companyId || !id) return; // no company to auto-claim into (e.g. a "super" account's own test scan)
    const model = await adb(["-s", id, "shell", "getprop", "ro.product.model"]);
    await store.claimDevice(id, companyId, /^[\x20-\x7e]{1,40}$/.test(model) ? model : id);
}

async function watch(mine, name, password, companyId) {
    const end = Date.now() + WAIT;
    const finish = (state, message) => Object.assign(mine, { state, message });
    let phone;
    while (!phone) {
        if (session !== mine) return;
        if (Date.now() > end) return finish("failed", "No phone scanned the code in time. Check both are on the same Wi-Fi, then try again.");
        phone = (await services("_adb-tls-pairing.")).find((s) => s.name === name);
        if (!phone) await pause();
    }
    finish("waiting", "Phone found. Pairing...");
    const paired = await adb(["pair", phone.address, password]);
    if (!/Successfully paired/.test(paired)) return finish("failed", paired || "Pairing failed.");

    finish("waiting", "Paired. Connecting...");
    const guid = (paired.match(/guid=([^\]\s]+)/) || [])[1];
    const ip = phone.address.split(":")[0];
    for (let attempt = 0; attempt < 10 && session === mine; attempt++) {
        await pause();
        const listed = (await adb(["devices"])).split(/\r?\n/).map((line) => line.split("\t"));
        const match = listed.find(([id, state]) => state === "device" && ((guid && id.startsWith(guid + ".")) || id.startsWith(ip + ":")));
        if (match) { await claim(companyId, match[0]); return finish("done", "Phone added. It is now in the list."); }
        if (attempt < 3) continue; // give adb time to connect on its own
        const found = (await services("_adb-tls-connect.")).find((s) => s.name === guid || s.address.startsWith(ip + ":"));
        if (found) {
            const answer = await adb(["connect", found.address]);
            if (/(^|\n)(already )?connected to /.test(answer)) { await claim(companyId, found.address); return finish("done", "Phone added. It is now in the list."); }
        }
    }
    finish("done", "Paired. If the phone is not listed, use Wi-Fi: connect with the address on the Wireless debugging screen.");
}

exports.start = (companyId) => {
    const name = "wsscrcpy-" + crypto.randomBytes(4).toString("hex");
    const password = crypto.randomBytes(8).toString("hex");
    session = { state: "waiting", message: "Waiting for the phone to scan..." };
    watch(session, name, password, companyId).catch((e) => Object.assign(session, { state: "failed", message: e.message }));
    const code = qrcode(0, "M");
    code.addData(`WIFI:T:ADB;S:${name};P:${password};;`);
    code.make();
    return { svg: code.createSvgTag({ cellSize: 6, margin: 24, scalable: true }) };
};
exports.status = () => session || { state: "failed", message: "Show a new QR code." };
