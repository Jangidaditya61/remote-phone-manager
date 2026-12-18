// Companies, users (super / owner / member) and which phones belong to which company.
// Saved as JSON next to this file: fine for the handful of records a small install needs.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const FILE = path.join(__dirname, "data", "store.json");

// A plain {} inherits Object.prototype, so a lookup like data.users["__proto__"]
// or data.users["constructor"] returns an inherited, truthy, but garbage value
// instead of undefined - which used to crash login (and could crash the whole
// server) on a POST with username=__proto__. Object.create(null) has no
// prototype chain, so those lookups just correctly return undefined.
const bare = (obj) => Object.assign(Object.create(null), obj);

function seed() {
    // Keeps the password already set for the original single "Admin" account,
    // now as the first "super" (platform owner) account.
    return {
        companies: bare({}),
        users: bare({
            admin: {
                username: "Admin",
                role: "super",
                companyId: null,
                devices: [],
                salt: "7d8a4bf35d0fd169f730f586fdf6f377",
                hash: "da43c0dc7bfd78816832d29e6713b131230baf09ef9af67bb2d7c73f54df63fe",
            },
        }),
        devices: bare({}),
    };
}

let data;
try {
    data = JSON.parse(fs.readFileSync(FILE, "utf8"));
    data.companies = bare(data.companies);
    data.users = bare(data.users);
    data.devices = bare(data.devices);
} catch {
    data = seed();
}

let saving = Promise.resolve();
function save() {
    // Queued so two changes in a row can't corrupt the file; written to a temp
    // file first so a crash mid-write never leaves a half-written store.json.
    saving = saving.then(
        () =>
            new Promise((ok) => {
                fs.mkdirSync(path.dirname(FILE), { recursive: true });
                const tmp = FILE + "." + process.pid + ".tmp";
                fs.writeFile(tmp, JSON.stringify(data, null, 2), () => fs.rename(tmp, FILE, ok));
            }),
    );
    return saving;
}

const hashOf = (password, saltHex = crypto.randomBytes(16).toString("hex")) => ({
    salt: saltHex,
    hash: crypto.scryptSync(password, Buffer.from(saltHex, "hex"), 32).toString("hex"),
});

function user(username) {
    return data.users[String(username || "").trim().toLowerCase()];
}

function verify(username, password) {
    const found = user(username);
    if (!found) return null;
    const given = crypto.scryptSync(password || "", Buffer.from(found.salt, "hex"), 32);
    return crypto.timingSafeEqual(given, Buffer.from(found.hash, "hex")) ? found : null;
}

const USERNAME_RE = /^[A-Za-z][A-Za-z0-9._-]{2,31}$/;
// Also accepted so an owner can be identified by email instead of a plain username.
const EMAIL_RE = /^[A-Za-z0-9][A-Za-z0-9._%+-]{0,63}@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}$/;
const checkUsername = (name) =>
    USERNAME_RE.test(name || "") || EMAIL_RE.test(name || "")
        ? null
        : "Use a username (3-32 letters/numbers/._-, starting with a letter) or a valid email address.";
const checkPassword = (pw) => (String(pw || "").length >= 8 ? null : "Use a password of at least 8 characters.");

function companyDevices(companyId) {
    return Object.entries(data.devices)
        .filter(([, d]) => d.companyId === companyId)
        .map(([id, d]) => ({ id, name: d.name || id }));
}

// Device ids this user may open. null means "no restriction" (the "super" role).
function allowedDevices(u) {
    if (!u || u.role === "super") return null;
    if (u.role === "owner") return new Set(companyDevices(u.companyId).map((d) => d.id));
    return new Set((u.devices || []).filter((id) => (data.devices[id] || {}).companyId === u.companyId));
}

function createCompany(name, ownerUsername, ownerPassword) {
    name = String(name || "").trim();
    if (name.length < 2 || name.length > 60) return Promise.resolve({ ok: false, message: "Company name must be 2-60 characters." });
    const error = checkUsername(ownerUsername) || checkPassword(ownerPassword);
    if (error) return Promise.resolve({ ok: false, message: error });
    if (user(ownerUsername)) return Promise.resolve({ ok: false, message: "That username is already taken." });
    const id = "c-" + crypto.randomBytes(4).toString("hex");
    data.companies[id] = { name, createdAt: Date.now() };
    data.users[ownerUsername.trim().toLowerCase()] = { username: ownerUsername.trim(), role: "owner", companyId: id, devices: [], ...hashOf(ownerPassword) };
    return save().then(() => ({ ok: true, message: `Company "${name}" created with owner "${ownerUsername.trim()}".` }));
}

function createMember(companyId, username, password, deviceIds) {
    const error = checkUsername(username) || checkPassword(password);
    if (error) return Promise.resolve({ ok: false, message: error });
    if (user(username)) return Promise.resolve({ ok: false, message: "That username is already taken." });
    const allowed = new Set(companyDevices(companyId).map((d) => d.id));
    data.users[username.trim().toLowerCase()] = {
        username: username.trim(),
        role: "member",
        companyId,
        devices: (deviceIds || []).filter((id) => allowed.has(id)),
        ...hashOf(password),
    };
    return save().then(() => ({ ok: true, message: `User "${username.trim()}" created.` }));
}

function setMemberDevices(companyId, username, deviceIds) {
    const target = user(username);
    if (!target || target.companyId !== companyId || target.role !== "member")
        return Promise.resolve({ ok: false, message: "That user was not found in your company." });
    const allowed = new Set(companyDevices(companyId).map((d) => d.id));
    target.devices = (deviceIds || []).filter((id) => allowed.has(id));
    return save().then(() => ({ ok: true, message: "Access updated." }));
}

function deleteMember(companyId, username) {
    const target = user(username);
    if (!target || target.companyId !== companyId || target.role !== "member")
        return Promise.resolve({ ok: false, message: "That user was not found in your company." });
    delete data.users[username.trim().toLowerCase()];
    return save().then(() => ({ ok: true, message: `User "${target.username}" removed.` }));
}

function setPassword(username, password) {
    const target = user(username);
    const error = checkPassword(password);
    if (!target) return Promise.resolve({ ok: false, message: "That user was not found." });
    if (error) return Promise.resolve({ ok: false, message: error });
    Object.assign(target, hashOf(password));
    return save().then(() => ({ ok: true, message: "Password changed." }));
}

// Claims a device for a company. Refuses, rather than silently moving it, if the
// device already belongs to a DIFFERENT company - pass force to move it anyway
// (only admin.js's "super"-only path does that; owners and the auto-claim on
// connect/pair/QR never can).
function claimDevice(id, companyId, name, force) {
    if (!id || !companyId || !data.companies[companyId]) return Promise.resolve(false);
    const existing = data.devices[id];
    if (existing && existing.companyId !== companyId && !force) return Promise.resolve(false);
    data.devices[id] = { companyId, name: name || (existing && existing.name) || id, claimedAt: Date.now() };
    return save().then(() => true);
}

function unclaimDevice(id) {
    delete data.devices[id];
    return save();
}

function companyMembers(companyId) {
    return Object.values(data.users)
        .filter((u) => u.companyId === companyId && u.role === "member")
        .map((u) => ({ username: u.username, devices: u.devices }));
}

function allCompanies() {
    return Object.entries(data.companies).map(([id, c]) => ({
        id,
        name: c.name,
        owner: (Object.values(data.users).find((u) => u.companyId === id && u.role === "owner") || {}).username || "(none)",
        deviceCount: companyDevices(id).length,
    }));
}

// Every account on the system except "super" accounts themselves - for the provider
// portal's overview. Never includes passwords: only the salted hash is ever stored,
// and that isn't returned either.
function allUsers() {
    return Object.values(data.users)
        .filter((u) => u.role !== "super")
        .map((u) => ({ username: u.username, role: u.role, companyName: (data.companies[u.companyId] || {}).name || "(removed company)", deviceCount: u.role === "owner" ? companyDevices(u.companyId).length : (u.devices || []).length }));
}

function allClaimedDevices() {
    return Object.entries(data.devices).map(([id, d]) => ({ id, name: d.name || id, companyId: d.companyId, companyName: (data.companies[d.companyId] || {}).name || "(removed company)" }));
}

module.exports = {
    verify,
    user,
    checkUsername,
    checkPassword,
    createCompany,
    createMember,
    setMemberDevices,
    deleteMember,
    setPassword,
    claimDevice,
    unclaimDevice,
    companyDevices,
    companyMembers,
    allCompanies,
    allUsers,
    allClaimedDevices,
    allowedDevices,
};
