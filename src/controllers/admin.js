const Admin = require("../model/Admin");
const {
  generateAdminId,
  generatePassword,
} = require("../config/generateToken");
const { sendEmail } = require("../config/email");
const { signToken, ADMIN_ROLES } = require("../config/auth");
const { hashPassword, verifyPassword } = require("../utils/password");
const { escapeHtml, str, normEmail, isEmail } = require("../utils/helpers");

// Creates the first SuperAdmin from env vars. Never crashes the server: if the
// variables are missing and no SuperAdmin exists, it just logs a warning.
exports.createSuperAdmin = async () => {
  try {
    const { SUPERADMIN_NAME, SUPERADMIN_EMAIL, SUPERADMIN_PASSWORD } =
      process.env;

    if (await Admin.exists({ role: "SuperAdmin" })) return;

    if (!SUPERADMIN_NAME || !SUPERADMIN_EMAIL || !SUPERADMIN_PASSWORD) {
      console.warn(
        "No SuperAdmin exists. Set SUPERADMIN_NAME, SUPERADMIN_EMAIL and SUPERADMIN_PASSWORD to create one.",
      );
      return;
    }

    await Admin.create({
      adminId: await generateAdminId(),
      fullName: SUPERADMIN_NAME,
      email: SUPERADMIN_EMAIL.toLowerCase(),
      password: await hashPassword(SUPERADMIN_PASSWORD),
      role: "SuperAdmin",
    });
    console.log("SuperAdmin created. You can now remove SUPERADMIN_PASSWORD from the environment.");
  } catch (error) {
    console.error("Error creating SuperAdmin:", error.message);
  }
};

// Create Admin (SuperAdmin only)
exports.createAdmin = async (req, res) => {
  if (req.user.role !== "SuperAdmin") {
    return res.status(403).json({ message: "You are unauthorised" });
  }

  const fullName = str(req.body.fullName, 120);
  const email = normEmail(req.body.email);
  const role = str(req.body.role, 40);

  if (!fullName || !email || !role) {
    return res.status(400).json({ message: "All fields are required" });
  }
  if (!isEmail(email)) {
    return res.status(400).json({ message: "Enter a valid email address" });
  }
  if (!ADMIN_ROLES.includes(role) || role === "SuperAdmin") {
    return res.status(400).json({
      message: `Role must be one of: ${ADMIN_ROLES.filter((r) => r !== "SuperAdmin").join(", ")}`,
    });
  }
  if (await Admin.exists({ email })) {
    return res.status(409).json({ message: "Admin already exists" });
  }

  const adminId = await generateAdminId();
  const pass = generatePassword();
  const admin = await Admin.create({
    adminId,
    fullName,
    email,
    password: await hashPassword(pass),
    role,
  });

  try {
    await sendEmail({
      to: email,
      subject: "Admin Account Details – Nic Maurice Nursing Academy",
      html: `
        <p>Dear ${escapeHtml(fullName)},</p>
        <p>Your administrative account has been created.</p>
        <p><strong>Your Admin Details:</strong></p>
        <ul>
          <li><strong>Admin ID:</strong> ${escapeHtml(adminId)}</li>
          <li><strong>Password:</strong> ${escapeHtml(pass)}</li>
        </ul>
      `,
    });
  } catch (err) {
    // Without the email nobody could ever learn the password: undo.
    await Admin.deleteOne({ _id: admin._id });
    console.error("Admin welcome email failed:", err.message);
    return res.status(502).json({
      message: "The account could not be created because the email could not be sent. Try again.",
    });
  }

  res.status(201).json({ message: "Admin account created successfully" });
};

// Admin Login
exports.loginAdmin = async (req, res) => {
  const adminId = str(req.body.adminId, 40);
  const password = typeof req.body.password === "string" ? req.body.password : "";

  if (!adminId || !password) {
    return res.status(400).json({ message: "Admin ID and password are required" });
  }

  const admin = await Admin.findOne({ adminId }).select("+password");
  const ok = await verifyPassword(password, admin && admin.password);
  if (!admin || !ok) {
    return res.status(401).json({ message: "Invalid credentials" });
  }
  if (admin.status !== "Active") {
    return res.status(403).json({ message: "Admin account suspended" });
  }

  admin.lastLogin = new Date();
  await admin.save();

  const token = signToken({
    id: String(admin._id),
    role: admin.role,
    type: "admin",
    name: admin.fullName,
  });

  res.status(200).json({
    message: "Admin login successful",
    token,
    admin: {
      id: admin.adminId,
      fullName: admin.fullName,
      email: admin.email,
      role: admin.role,
    },
  });
};

// Any admin can change their own password
exports.changePassword = async (req, res) => {
  const current = typeof req.body.currentPassword === "string" ? req.body.currentPassword : "";
  const next = typeof req.body.newPassword === "string" ? req.body.newPassword : "";
  if (next.length < 8 || next.length > 128) {
    return res.status(400).json({ message: "New password must be 8-128 characters" });
  }
  if (next === current) {
    return res.status(400).json({ message: "Choose a password different from the current one" });
  }
  const admin = await Admin.findById(req.user.id).select("+password");
  if (!admin || !(await verifyPassword(current, admin.password))) {
    return res.status(401).json({ message: "Current password is incorrect" });
  }
  admin.password = await hashPassword(next);
  admin.passwordChangedAt = new Date();
  await admin.save();
  const token = signToken({ id: String(admin._id), role: admin.role, type: "admin", name: admin.fullName });
  res.json({ message: "Password updated", token });
};
