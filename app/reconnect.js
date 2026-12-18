// Reconnects already-paired phones that are on the network with Wireless debugging on.
const childProcess = require("child_process");

const adb = (args) =>
    new Promise((ok) =>
        childProcess.execFile("adb", args, { timeout: 15000, windowsHide: true }, (error, stdout, stderr) => ok(`${stdout}${stderr}`)),
    );

let running = null;
async function run() {
    const list = (await adb(["devices"])).split(/\r?\n/).map((l) => l.split("\t")).filter((f) => f[1]);
    const connected = list.filter((f) => f[1] === "device").map((f) => f[0]);
    // Drop extra IP:port entries: dead ones, and second copies of a phone adb connected by name.
    const byName = (await adb(["mdns", "services"])).split(/\r?\n/).map((l) => l.trim().split(/\s+/))
        .filter(([name, , address]) => address && connected.some((id) => id.startsWith(name + ".")))
        .map(([, , address]) => address.split(":")[0]);
    for (const [id, state] of list) {
        if (/^(\d{1,3}\.){3}\d{1,3}:\d+$/.test(id) && (state === "offline" || byName.includes(id.split(":")[0]))) {
            await adb(["disconnect", id]);
            if (connected.includes(id)) connected.splice(connected.indexOf(id), 1);
        }
    }
    let found = 0, added = 0, already = 0;
    for (const line of (await adb(["mdns", "services"])).split(/\r?\n/)) {
        const [name, type, address] = line.trim().split(/\s+/);
        if (!type || !type.startsWith("_adb-tls-connect.") || !/^(\d{1,3}\.){3}\d{1,3}:\d{1,5}$/.test(address || "")) continue;
        found++;
        const ip = address.split(":")[0];
        // the same phone must not be listed twice
        if (connected.some((id) => id.startsWith(name + ".") || id.startsWith(ip + ":"))) already++;
        else if (/(^|\n)(already )?connected to /.test(await adb(["connect", address]))) added++; // unpaired phones are refused
    }
    if (added) return { ok: true, message: "Phone reconnected." };
    if (already) return { ok: true, message: "Your phone is already connected." };
    return { ok: false, message: found ? "A phone was found but refused. Pair it again with the QR code." : "No phone found. Check it is on the same Wi-Fi with Wireless debugging on." };
}
const reconnect = () => running || (running = run().finally(() => (running = null)));

setInterval(() => reconnect().catch(() => {}), 15000).unref();
module.exports = reconnect;
