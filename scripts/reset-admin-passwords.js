#!/usr/bin/env node
/**
 * Resets the password of every admin account EXCEPT the SuperAdmin.
 *
 *   npm run reset-admin-passwords -- --dry-run          show who would be reset
 *   npm run reset-admin-passwords                       reset, save new passwords to a file
 *   npm run reset-admin-passwords -- --email            also email each admin their new password
 *   npm run reset-admin-passwords -- --yes              skip the confirmation question
 *   npm run reset-admin-passwords -- --out passwords.csv   choose the output file
 *
 * New passwords are random, hashed before saving, and never printed to the
 * terminal. Any session an admin already has is signed out (their old tokens
 * stop working). SuperAdmin accounts are never touched.
 *
 * Needs MONGO_URI and JWT_SECRET in the .env file in the project root.
 */
const path = require("path");
// Must run before anything from ../src is required
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

const fs = require("fs");
const readline = require("readline");
const mongoose = require("mongoose");
const Admin = require("../src/model/Admin");
const { generateTempPassword } = require("../src/config/generateToken");
const { hashPassword } = require("../src/utils/password");
const { sendEmail, emailConfigured } = require("../src/config/email");
const { escapeHtml } = require("../src/utils/helpers");

const MONGO_URI = process.env.MONGO_URI;

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const val = (f) => {
  const i = args.indexOf(f);
  return i >= 0 ? args[i + 1] : undefined;
};

const dryRun = has("--dry-run");
const sendMail = has("--email");
const assumeYes = has("--yes");
const outFile = path.resolve(val("--out") || `admin-passwords-${new Date().toISOString().replace(/[:.]/g, "-")}.csv`);

const ask = (q) =>
  new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(q, (a) => {
      rl.close();
      resolve(a.trim());
    });
  });

const csv = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;

(async () => {
  if (!MONGO_URI) {
    throw new Error("MONGO_URI is not set. Add it to the .env file in the project root.");
  }

  if (sendMail && !emailConfigured()) {
    console.error("--email needs EMAIL_USER and EMAIL_PASS to be set. Nothing was changed.");
    process.exitCode = 1;
    return;
  }

  await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 15000 });
  const admins = await Admin.find({ role: { $ne: "SuperAdmin" } }).select("adminId fullName email role status").lean();

  if (!admins.length) {
    console.log("There are no non-SuperAdmin accounts to reset.");
    return;
  }
  console.log(`${admins.length} admin account(s) (SuperAdmin excluded):`);
  for (const a of admins) {
    console.log(`  ${a.adminId}  ${String(a.role ?? "").padEnd(17)} ${String(a.status ?? "").padEnd(9)} ${a.fullName} <${a.email || "no email"}>`);
  }

  if (dryRun) {
    console.log("\nDry run: nothing was changed.");
    return;
  }
  if (!assumeYes && (await ask("\nType RESET to set a new password for each of them: ")) !== "RESET") {
    console.log("Cancelled. Nothing was changed.");
    return;
  }

  const now = new Date();
  const rows = admins.map((a) => ({ ...a, password: generateTempPassword(12) }));

  const operations = await Promise.all(
    rows.map(async (r) => ({
      updateOne: {
        filter: { _id: r._id, role: { $ne: "SuperAdmin" } }, // belt and braces
        update: { $set: { password: await hashPassword(r.password), passwordChangedAt: now } },
      },
    })),
  );

  // Save the new passwords BEFORE changing the database, so they can't be lost
  // if the file cannot be written. "wx" refuses to overwrite an existing file.
  const lines = [
    "adminId,fullName,email,role,newPassword",
    ...rows.map((r) => [r.adminId, r.fullName, r.email, r.role, r.password].map(csv).join(",")),
  ];
  fs.writeFileSync(outFile, lines.join("\n") + "\n", { mode: 0o600, flag: "wx" });

  await Admin.bulkWrite(operations);

  console.log(`\nReset ${rows.length} password(s). New passwords saved to: ${outFile}`);
  console.log("Give them to the admins, then delete that file.");

  if (sendMail) {
    let sent = 0;
    for (const r of rows) {
      if (!r.email) continue;
      try {
        await sendEmail({
          to: r.email,
          subject: "Your admin password has been reset - Nic Maurice Nursing Academy",
          html: `<p>Dear ${escapeHtml(r.fullName)},</p>
                 <p>Your administrator password has been reset.</p>
                 <ul><li><strong>Admin ID:</strong> ${escapeHtml(r.adminId)}</li>
                 <li><strong>New password:</strong> ${escapeHtml(r.password)}</li></ul>
                 <p>Please sign in and change it straight away.</p>`,
        });
        sent++;
      } catch (e) {
        console.warn(`  Could not email ${r.email}: ${e.message}`);
      }
    }
    console.log(`Emailed ${sent} of ${rows.length} admin(s).`);
  }
})()
  .catch((e) => {
    console.error("Failed:", e.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());