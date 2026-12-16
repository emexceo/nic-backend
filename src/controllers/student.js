const Student = require("../model/Student");
const { signToken } = require("../config/auth");
const { verifyPassword, hashPassword } = require("../utils/password");
const { str } = require("../utils/helpers");

// Student Login
exports.loginStudent = async (req, res) => {
  const studentId = str(req.body.studentId, 40);
  const password = typeof req.body.password === "string" ? req.body.password : "";

  if (!studentId || !password) {
    return res
      .status(400)
      .json({ message: "Student ID and password are required" });
  }

  const student = await Student.findOne({ studentId }).select("+password");
  const ok = await verifyPassword(password, student && student.password);
  if (!student || !ok) {
    return res.status(401).json({ message: "Invalid student ID or password" });
  }
  if (student.status === "inactive") {
    return res.status(403).json({ message: "This account has been deactivated. Contact the registrar." });
  }

  const name = `${student.firstName || ""} ${student.lastName || ""}`.trim();
  const token = signToken({
    id: String(student._id),
    role: "student",
    studentId: student.studentId,
    name: name || student.studentId,
  });

  res.status(200).json({
    message: "Login successful",
    token,
    student: {
      id: student._id,
      studentId: student.studentId,
      firstName: student.firstName,
      lastName: student.lastName,
      email: student.email,
      program: student.program,
      mustChangePassword: student.mustChangePassword,
    },
  });
};

// Student changes their own password (required after first login with a temp one)
exports.changePassword = async (req, res) => {
  const current = typeof req.body.currentPassword === "string" ? req.body.currentPassword : "";
  const next = typeof req.body.newPassword === "string" ? req.body.newPassword : "";

  if (req.user.role !== "student") {
    return res.status(403).json({ message: "Students only" });
  }
  if (next.length < 8 || next.length > 128) {
    return res.status(400).json({ message: "New password must be 8-128 characters" });
  }

  const student = await Student.findById(req.user.id).select("+password");
  if (!student || !(await verifyPassword(current, student.password))) {
    return res.status(401).json({ message: "Current password is incorrect" });
  }

  if (next === current) {
    return res.status(400).json({ message: "Choose a password different from the current one" });
  }
  student.password = await hashPassword(next);
  student.mustChangePassword = false;
  student.passwordChangedAt = new Date();
  await student.save();
  // Older sessions are now rejected; hand back a fresh token for this one.
  const name = `${student.firstName || ""} ${student.lastName || ""}`.trim();
  const token = signToken({ id: String(student._id), role: "student", studentId: student.studentId, name: name || student.studentId });
  res.json({ message: "Password updated", token });
};
