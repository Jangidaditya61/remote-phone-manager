// "Unlock phone": types the PIN/password or draws the pattern on the user's own phone.
// Nothing is saved or logged, and nothing is retried (wrong tries lock the phone out).
const childProcess = require("child_process");
const store = require("./store");

const adb = (args) =>
    new Promise((ok, fail) =>
        childProcess.execFile("adb", args, { timeout: 20000, windowsHide: true }, (error, stdout) =>
            // never pass the error on: its text contains the command, and so the password
            error ? fail(new Error("adb could not reach the phone.")) : ok(stdout),
        ),
    );
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function phones() {
    return (await adb(["devices", "-l"]))
        .split(/\r?\n/)
        .filter((line) => /^\S+\s+device\b/.test(line))
        .map((line) => {
            const id = line.split(/\s+/)[0];
            return { id, name: (line.match(/model:(\S+)/) || [])[1] || id };
        });
}

async function unlock({ udid, action, secret }) {
    if (!(await phones()).some((p) => p.id === udid)) return [false, "That phone is not connected."];
    const shell = (command) => adb(["-s", udid, "shell", command]);
    const locked = async () => /isKeyguardShowing=true|mDreamingLockscreen=true/.test(await shell("dumpsys window"));

    secret = String(secret || "");
    if (action === "pin" && !/^[\x20-\x7e]{4,64}$/.test(secret)) return [false, "Enter the PIN or password (4 or more characters)."];
    if (action === "pattern" && !(/^[1-9]{4,9}$/.test(secret) && new Set(secret).size === secret.length)) return [false, "Draw a pattern of at least 4 dots."];

    await shell("input keyevent KEYCODE_WAKEUP");
    if (!(await locked())) return [true, "The phone is already unlocked."];
    await shell("wm dismiss-keyguard"); // opens the PIN / password / pattern screen
    if (action === "wake") return [true, "Screen is on. Enter your PIN, password or pattern."];
    await pause(1200);

    if (action === "pin") {
        const quoted = "'" + secret.replace(/ /g, "%s").replace(/'/g, "'\\''") + "'";
        await shell("input text " + quoted);
        await shell("input keyevent KEYCODE_ENTER");
    } else {
        const xml = await shell("uiautomator dump /sdcard/wsp-screen.xml >/dev/null && cat /sdcard/wsp-screen.xml; rm -f /sdcard/wsp-screen.xml");
        const node = xml.match(/<node [^>]*resource-id="[^"]*lockPattern[^"]*"[^>]*>/i);
        const bounds = node && node[0].match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
        if (!bounds) return [false, "The pattern screen was not found. Check the phone uses a pattern lock."];
        const [x1, y1, x2, y2] = bounds.slice(1).map(Number);
        const points = [...secret].map((d) => {
            const i = Number(d) - 1;
            return `${Math.round(x1 + (((i % 3) + 0.5) * (x2 - x1)) / 3)} ${Math.round(y1 + ((Math.floor(i / 3) + 0.5) * (y2 - y1)) / 3)}`;
        });
        const steps = points.map((p, i) => `input motionevent ${i ? "MOVE" : "DOWN"} ${p}`);
        steps.push(`input motionevent UP ${points[points.length - 1]}`);
        await shell(steps.join("; "));
    }
    await pause(1500);
    return (await locked()) ? [false, "Still locked. Check it and try again carefully."] : [true, "Phone unlocked."];
}

module.exports = async (data, path, user) => {
    // null = no restriction (the "super" role); otherwise a Set of device ids this user may reach.
    const allowed = store.allowedDevices(user);
    if (path === "/api/phones") {
        const all = await phones();
        return { ok: true, phones: allowed ? all.filter((p) => allowed.has(p.id)) : all };
    }
    if (allowed && !allowed.has(String((data && data.udid) || ""))) return { ok: false, message: "Your account does not have access to that phone." };
    const [ok, message] = await unlock(data);
    return { ok, message };
};
