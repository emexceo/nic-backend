require("../testlib/helpers");
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const bcrypt = require("bcrypt");

// The preload stubs the database with an in-memory admin list that honours the
// script's query filter, so the test proves SuperAdmin is really excluded.
const preload = path.join(__dirname, "../testlib/reset-preload.js");

test("reset-admin-passwords resets everyone except the SuperAdmin", () => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "rst-")), "p.csv");
  const r = spawnSync(process.execPath, ["-r", preload, path.join(__dirname, "../scripts/reset-admin-passwords.js"), "--yes", "--out", out], {
    env: { ...process.env, STUB_DUMP: out + ".json" },
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);

  const csv = fs.readFileSync(out, "utf8").trim().split("\n");
  assert.equal(csv.length, 1 + 3); // header + 3 non-super admins
  assert.ok(!csv.join("\n").includes("ADM-SUPER"));
  assert.equal((fs.statSync(out).mode & 0o777).toString(8), "600");

  for (const line of csv.slice(1)) {
    const pw = line.split(",")[4].replace(/"/g, "");
    assert.ok(!r.stdout.includes(pw) && !r.stderr.includes(pw), "passwords must not be printed");
  }

  const db = JSON.parse(fs.readFileSync(out + ".json", "utf8"));
  const sup = db.find((a) => a.role === "SuperAdmin");
  assert.equal(sup.password, "super-hash"); // untouched
  assert.ok(!sup.passwordChangedAt);
  for (const line of csv.slice(1)) {
    const [id, , , , pw] = line.split(",").map((x) => x.replace(/^"|"$/g, ""));
    const row = db.find((a) => a.adminId === id);
    assert.ok(row.passwordChangedAt, "old sessions must be invalidated");
    assert.ok(bcrypt.compareSync(pw, row.password), "saved password matches the stored hash");
    assert.equal(pw.length, 12);
  }
});

test("dry run changes nothing", () => {
  const r = spawnSync(process.execPath, ["-r", preload, path.join(__dirname, "../scripts/reset-admin-passwords.js"), "--dry-run"], {
    env: { ...process.env }, encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run/);
  assert.doesNotMatch(r.stdout, /ADM-SUPER/);
});
