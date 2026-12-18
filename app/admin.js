// Company / user / device management. auth.js has already checked the session
// and only calls here for a logged-in user; every handler below still checks
// that user's role itself, since this is the real permission boundary.
const childProcess = require("child_process");
const store = require("./store");

const adb = (args) =>
    new Promise((ok) => childProcess.execFile("adb", args, { timeout: 15000, windowsHide: true }, (error, stdout, stderr) => ok(`${stdout}${stderr}`)));

async function liveDevices() {
    return (await adb(["devices", "-l"]))
        .split(/\r?\n/)
        .filter((line) => /^\S+\s+device\b/.test(line))
        .map((line) => ({ id: line.split(/\s+/)[0], name: (line.match(/model:(\S+)/) || [])[1] }));
}

module.exports = async (data, path, user) => {
    const isSuper = user.role === "super";
    const isOwner = user.role === "owner";
    const denied = { ok: false, message: "Your account cannot do that." };

    if (path === "me") return { ok: true, username: user.username, role: user.role, companyName: isSuper ? null : (store.allCompanies().find((c) => c.id === user.companyId) || {}).name };

    if (path === "my-devices") {
        const allowed = store.allowedDevices(user);
        return { ok: true, all: allowed === null, ids: allowed ? [...allowed] : [] };
    }

    if (path === "change-password") return store.setPassword(user.username, data.password);

    // --- super only: companies ---
    if (path === "companies") return isSuper ? { ok: true, companies: store.allCompanies() } : denied;
    if (path === "all-users") return isSuper ? { ok: true, users: store.allUsers() } : denied;
    if (path === "create-company") return isSuper ? store.createCompany(data.name, data.username, data.password) : denied;
    if (path === "all-devices") return isSuper ? { ok: true, devices: store.allClaimedDevices() } : denied;
    // The provider can set a new password for any owner or employee without
    // knowing their old one - for when someone forgets it. Never targets a
    // "super" account through this path, so one provider login can't reset another.
    if (path === "reset-password") {
        if (!isSuper) return denied;
        const target = store.user(data.username);
        if (!target || target.role === "super") return { ok: false, message: "That user was not found." };
        return store.setPassword(data.username, data.password);
    }

    // --- owner or super: devices ---
    if (path === "unclaimed") {
        if (!isSuper && !isOwner) return denied;
        const claimed = new Set(store.allClaimedDevices().map((d) => d.id));
        return { ok: true, devices: (await liveDevices()).filter((d) => !claimed.has(d.id)) };
    }
    if (path === "claim") {
        if (!isSuper && !isOwner) return denied;
        // An owner may only take an unclaimed device. Moving a device another
        // company already claimed is a "super" action, not something any owner can do.
        if (isOwner && store.allClaimedDevices().some((d) => d.id === data.id))
            return { ok: false, message: "That device already belongs to a company." };
        const live = (await liveDevices()).find((d) => d.id === data.id);
        // Only a device adb can actually see may be claimed - otherwise an id typed
        // or guessed by hand would add a phantom entry nothing is ever connected to.
        if (!live) return { ok: false, message: "That device is not currently connected to this PC." };
        const companyId = isSuper ? data.companyId : user.companyId;
        const ok = await store.claimDevice(data.id, companyId, live.name || data.id, isSuper);
        return ok ? { ok: true, message: "Device claimed." } : { ok: false, message: "Could not claim that device. Pick a company." };
    }
    if (path === "unclaim") {
        if (isSuper) {
            await store.unclaimDevice(data.id);
            return { ok: true, message: "Device released." };
        }
        if (isOwner) {
            const mine = store.companyDevices(user.companyId).some((d) => d.id === data.id);
            if (!mine) return denied;
            await store.unclaimDevice(data.id);
            return { ok: true, message: "Device released." };
        }
        return denied;
    }
    if (path === "company-devices") {
        if (!isSuper && !isOwner) return denied;
        const companyId = isSuper ? data.companyId : user.companyId;
        return { ok: true, devices: store.companyDevices(companyId) };
    }

    // --- owner only: their company's member accounts ---
    if (path === "members") return isOwner ? { ok: true, members: store.companyMembers(user.companyId) } : denied;
    if (path === "create-member") return isOwner ? store.createMember(user.companyId, data.username, data.password, data.devices) : denied;
    if (path === "set-member-devices") return isOwner ? store.setMemberDevices(user.companyId, data.username, data.devices) : denied;
    if (path === "delete-member") return isOwner ? store.deleteMember(user.companyId, data.username) : denied;

    return { ok: false, message: "Unknown request." };
};
