const Staff = require("../model/Staff");
const Course = require("../model/Courses");
const { generatePassword } = require("../config/generateToken");
const { sendEmail } = require("../config/email");
const { signToken } = require("../config/auth");
const { CLIENT_URL } = require("../config/env");
const { verifyPassword, hashPassword } = require("../utils/password");
const { serializeCourses, serializeStaff } = require("../utils/serializers");
const {
  escapeHtml,
  isObjectId,
  str,
  normEmail,
  isEmail,
  friendlyDbError,
} = require("../utils/helpers");

const STATUSES = ["active", "on-leave", "probation", "terminated"];
const TYPES = ["teaching", "non-teaching"];

// Only these fields may be written from the HR forms
const buildStaffFields = (b) => {
  const f = {};
  if (b.firstName !== undefined) f.firstName = str(b.firstName, 80);
  if (b.lastName !== undefined) f.lastName = str(b.lastName, 80);
  if (b.email !== undefined) f.email = normEmail(b.email);
  if (b.phoneNumber !== undefined) f.phoneNumber = str(b.phoneNumber, 30);
  if (b.position !== undefined) f.position = str(b.position, 80) || "Staff";
  if (b.department !== undefined) f.department = str(b.department, 80);
  if (b.employeeType !== undefined) f.employeeType = str(b.employeeType, 20).toLowerCase();
  if (b.specialization !== undefined) f.specialization = str(b.specialization, 120);
  // the HR form calls it "highestDegree"; the schema calls it "degree"
  const degree = b.highestDegree !== undefined ? b.highestDegree : b.degree;
  if (degree !== undefined) f.degree = str(degree, 120);
  if (b.hireDate) {
    const d = new Date(b.hireDate);
    if (!Number.isNaN(d.getTime())) f.hireDate = d;
  }
  if (b.emergencyContact && typeof b.emergencyContact === "object") {
    f.emergencyContact = {
      name: str(b.emergencyContact.name, 120),
      relationship: str(b.emergencyContact.relationship, 60),
      phone: str(b.emergencyContact.phone, 30),
    };
  }
  return f;
};

const publicTeacher = (s) => ({
  id: s._id,
  firstName: s.firstName,
  lastName: s.lastName,
  email: s.email,
  department: s.department,
  position: s.position,
});

/* --------------------------------- login --------------------------------- */
exports.loginTeacher = async (req, res) => {
  const email = normEmail(req.body.email);
  const password = typeof req.body.password === "string" ? req.body.password : "";

  if (!email || !password) {
    return res.status(400).json({ message: "Email and password are required" });
  }

  const staff = await Staff.findOne({ email }).select("+password");
  const ok = await verifyPassword(password, staff && staff.password);
  if (!staff || !ok) {
    return res.status(401).json({ message: "Invalid email or password" });
  }
  if (staff.status === "terminated" || staff.isActive === false) {
    return res
      .status(403)
      .json({ message: "This account is no longer active. Contact HR." });
  }

  staff.lastLogin = new Date();
  await staff.save();

  const token = signToken({
    id: String(staff._id),
    role: "teacher",
    name: `${staff.firstName} ${staff.lastName}`.trim(),
  });

  res.status(200).json({
    message: "Login successful",
    token,
    teacher: publicTeacher(staff),
  });
};

exports.changePassword = async (req, res) => {
  const current = typeof req.body.currentPassword === "string" ? req.body.currentPassword : "";
  const next = typeof req.body.newPassword === "string" ? req.body.newPassword : "";
  if (next.length < 8 || next.length > 128) {
    return res.status(400).json({ message: "New password must be 8-128 characters" });
  }
  const staff = await Staff.findById(req.user.id).select("+password");
  if (!staff || !(await verifyPassword(current, staff.password))) {
    return res.status(401).json({ message: "Current password is incorrect" });
  }
  if (next === current) {
    return res.status(400).json({ message: "Choose a password different from the current one" });
  }
  staff.password = await hashPassword(next);
  staff.passwordChangedAt = new Date();
  await staff.save();
  const token = signToken({ id: String(staff._id), role: "teacher", name: req.user.name });
  res.json({ message: "Password updated", token });
};

// Courses the signed-in lecturer teaches (drives the teacher dashboard + live classes)
exports.getMyCourses = async (req, res) => {
  const courses = await Course.find({ lecturer: req.user.id })
    .sort({ code: 1 })
    .lean();
  res.json({ success: true, courses: await serializeCourses(courses) });
};

/* ------------------------------ HR: staff CRUD ---------------------------- */
exports.createStaff = async (req, res) => {
  try {
    const fields = buildStaffFields(req.body);

    if (!fields.firstName || !fields.lastName || !fields.email) {
      return res.status(400).json({
        success: false,
        message: "First name, last name and email are required",
      });
    }
    if (!isEmail(fields.email)) {
      return res.status(400).json({ success: false, message: "Enter a valid email address" });
    }
    if (fields.employeeType && !TYPES.includes(fields.employeeType)) {
      return res.status(400).json({ success: false, message: "Employee type must be teaching or non-teaching" });
    }
    if (await Staff.exists({ email: fields.email })) {
      return res
        .status(409)
        .json({ success: false, message: "Staff with this email already exists" });
    }

    // Teaching staff (lecturers) get a portal login; everyone else does not.
    const needsLogin = fields.employeeType === "teaching";
    const plainPassword = needsLogin ? generatePassword() : null;
    if (needsLogin) fields.password = await hashPassword(plainPassword);

    const staff = await Staff.create(fields);

    // The account stands even if the mail server is down: HR is shown the
    // temporary password once so they can hand it over.
    let emailSent = true;
    if (needsLogin) {
      try {
        await sendEmail({
          to: fields.email,
          subject: "Lecturer Account – Nic Maurice Nursing Academy",
          html: `
            <p>Dear ${escapeHtml(fields.firstName)},</p>
            <p>Your lecturer account has been created.</p>
            <p><strong>Login details</strong></p>
            <ul>
              <li><strong>Email:</strong> ${escapeHtml(fields.email)}</li>
              <li><strong>Temporary password:</strong> ${escapeHtml(plainPassword)}</li>
            </ul>
            <p><a href="${escapeHtml(CLIENT_URL)}/academy/teacher/login">Sign in to the faculty portal</a></p>
            <p>Please change your password after your first login.</p>
          `,
        });
      } catch (err) {
        emailSent = false;
        console.error("Lecturer welcome email failed:", err.message);
      }
    }

    return res.status(201).json({
      success: true,
      message: emailSent
        ? "Staff created successfully"
        : "Staff created, but the login email could not be sent. Give them the temporary password shown here.",
      emailSent,
      ...(emailSent ? {} : { temporaryPassword: plainPassword }),
      data: serializeStaff(staff),
    });
  } catch (error) {
    const known = friendlyDbError(error);
    if (known) return res.status(known.status).json({ success: false, message: known.message });
    throw error;
  }
};

exports.getAllStaff = async (req, res) => {
  const staff = await Staff.find().sort({ createdAt: -1 }).lean();
  res.status(200).json({
    success: true,
    count: staff.length,
    data: staff.map(serializeStaff),
  });
};

exports.updateStaff = async (req, res) => {
  if (!isObjectId(req.params.id)) {
    return res.status(400).json({ success: false, message: "Invalid staff id" });
  }
  try {
    const fields = buildStaffFields(req.body);
    if (fields.email !== undefined && !isEmail(fields.email)) {
      return res.status(400).json({ success: false, message: "Enter a valid email address" });
    }
    if (fields.employeeType && !TYPES.includes(fields.employeeType)) {
      return res.status(400).json({ success: false, message: "Employee type must be teaching or non-teaching" });
    }
    if (req.body.status !== undefined) {
      if (!STATUSES.includes(req.body.status)) {
        return res.status(400).json({ success: false, message: "Invalid status" });
      }
      fields.status = req.body.status;
      fields.isActive = req.body.status !== "terminated";
    }

    const staff = await Staff.findByIdAndUpdate(
      req.params.id,
      { $set: fields },
      { new: true, runValidators: true },
    ).lean();
    if (!staff) {
      return res.status(404).json({ success: false, message: "Staff not found" });
    }
    res.status(200).json({
      success: true,
      message: "Staff updated successfully",
      data: serializeStaff(staff),
    });
  } catch (error) {
    const known = friendlyDbError(error);
    if (known) return res.status(known.status).json({ success: false, message: known.message });
    throw error;
  }
};

// HR: active / on-leave / probation / terminated
exports.updateStaffStatus = async (req, res) => {
  if (!isObjectId(req.params.id)) {
    return res.status(400).json({ success: false, message: "Invalid staff id" });
  }
  const status = str(req.body.status, 20);
  if (!STATUSES.includes(status)) {
    return res.status(400).json({
      success: false,
      message: `Status must be one of: ${STATUSES.join(", ")}`,
    });
  }
  const update = {
    status,
    isActive: status !== "terminated",
    terminationReason: status === "terminated" ? str(req.body.reason, 500) : undefined,
  };
  const staff = await Staff.findByIdAndUpdate(
    req.params.id,
    update.terminationReason === undefined
      ? { $set: { status, isActive: update.isActive }, $unset: { terminationReason: "" } }
      : { $set: update },
    { new: true, runValidators: true },
  ).lean();
  if (!staff) {
    return res.status(404).json({ success: false, message: "Staff not found" });
  }

  // A terminated lecturer must not keep a live class running
  if (status === "terminated") {
    const live = global.activeLiveSessions;
    const endSession = require("../sockets/liveClass").endSessionById;
    if (live && endSession) {
      for (const s of Array.from(live.values())) {
        if (s.teacherId === String(staff._id)) endSession(s.sessionId, "This class was ended by the administration.");
      }
    }
  }

  res.json({ success: true, message: `Status updated to ${status}`, data: serializeStaff(staff) });
};

