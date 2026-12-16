require("../testlib/helpers");
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const Admin = require("../src/model/Admin");
const SiteContent = require("../src/model/SiteContent");
const ContactMessage = require("../src/model/ContactMessage");
const { signToken } = require("../src/config/auth");

// In-memory stand-ins for the database
let account = { status: "Active", role: "SuperAdmin" };
Admin.findById = () => ({ select: () => ({ lean: async () => account }) });
const stored = new Map([["contact", { address: ["x"], phones: [], emails: [], hours: [] }]]);
SiteContent.find = () => ({ select: () => ({ lean: async () => [...stored].map(([key, data]) => ({ key, data })) }) });
SiteContent.findOneAndUpdate = (f, u) => ({ lean: async () => { stored.set(f.key, u.$set.data); return { data: u.$set.data }; } });
const saved = [];
ContactMessage.create = async (d) => { saved.push(d); return d; };

const app = express();
app.use(express.json());
app.use("/site", require("../src/routes/site"));
app.use("/contact", require("../src/routes/contact"));
app.use((err, req, res, next) => res.status(err.expose ? err.status : 500).json({ message: err.message })); // eslint-disable-line

let server, base;
test.before(() => new Promise((r) => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
test.after(() => server.close());

const adminToken = (role = "SuperAdmin") => signToken({ id: "a".repeat(24), role, type: "admin", name: "A" });
const call = async (method, url, { token, body } = {}) => {
  const res = await fetch(base + url, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
};

test("GET /site is public and returns the stored blocks", async () => {
  const r = await call("GET", "/site");
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.content.contact.address, ["x"]);
});

test("PUT /site needs a token and the SuperAdmin role", async () => {
  assert.equal((await call("PUT", "/site/contact", { body: { data: {} } })).status, 401);
  account = { status: "Active", role: "HROfficer" };
  assert.equal((await call("PUT", "/site/contact", { token: adminToken("HROfficer"), body: { data: {} } })).status, 403);
  account = { status: "Active", role: "SuperAdmin" };
});

test("the role in the database wins over the role in the token", async () => {
  account = { status: "Active", role: "HROfficer" }; // demoted after the token was issued
  assert.equal((await call("PUT", "/site/contact", { token: adminToken("SuperAdmin"), body: { data: {} } })).status, 403);
  account = { status: "Active", role: "SuperAdmin" };
});

test("a suspended admin's existing token stops working", async () => {
  account = { status: "Suspended", role: "SuperAdmin" };
  assert.equal((await call("PUT", "/site/contact", { token: adminToken(), body: { data: {} } })).status, 403);
  account = { status: "Active", role: "SuperAdmin" };
});

test("a token issued before a password reset is rejected", async () => {
  const token = adminToken();
  account = { status: "Active", role: "SuperAdmin", passwordChangedAt: new Date(Date.now() + 60_000) };
  const r = await call("PUT", "/site/contact", { token, body: { data: {} } });
  assert.equal(r.status, 401);
  assert.match(r.json.message, /password was changed/i);
  account = { status: "Active", role: "SuperAdmin" };
});

test("PUT /site validates what it stores", async () => {
  const token = adminToken();
  assert.equal((await call("PUT", "/site/nope", { token, body: { data: [] } })).status, 404);
  assert.equal((await call("PUT", "/site/social", { token, body: { data: [{ name: "Facebook", url: "javascript:alert(1)" }] } })).status, 400);
  assert.equal((await call("PUT", "/site/social", { token, body: { data: [{ name: "Myspace", url: "https://x.com" }] } })).status, 400);
  assert.equal((await call("PUT", "/site/contact", { token, body: { data: { phones: "not a list" } } })).status, 400);
  const ok = await call("PUT", "/site/social", { token, body: { data: [{ name: "Facebook", url: "https://facebook.com/nic" }] } });
  assert.equal(ok.status, 200);
  assert.deepEqual(stored.get("social"), [{ name: "Facebook", url: "https://facebook.com/nic" }]);
});

test("contact form validates input and saves the message", async () => {
  assert.equal((await call("POST", "/contact", { body: { name: "", email: "a@b.co", message: "hello there friend" } })).status, 400);
  assert.equal((await call("POST", "/contact", { body: { name: "A", email: "nope", message: "hello there friend" } })).status, 400);
  assert.equal((await call("POST", "/contact", { body: { name: "A", email: "a@b.co", message: "short" } })).status, 400);
  const ok = await call("POST", "/contact", { body: { name: "Ada", email: "ADA@Example.com", message: "Is the next intake open?", subject: "admissions", studentType: "alumni" } });
  assert.equal(ok.status, 201);
  assert.equal(saved.at(-1).email, "ada@example.com");
  assert.equal(saved.at(-1).audience, "alumni");
});

test("reading contact enquiries needs staff", async () => {
  assert.equal((await call("GET", "/contact")).status, 401);
  account = { status: "Active", role: "RegistrarOfficer" };
  assert.equal((await call("GET", "/contact", { token: adminToken("RegistrarOfficer") })).status, 403);
  account = { status: "Active", role: "SuperAdmin" };
});
