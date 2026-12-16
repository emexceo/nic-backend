const crypto = require("crypto");
const NursingApplicant = require("../model/Applicant");
const Student = require("../model/Student");
const {
  generateVerificationToken,
  generateStudentId,
  generateTempPassword,
} = require("../config/generateToken");
const { sendEmail } = require("../config/email");
const { CLIENT_URL, API_PUBLIC_URL } = require("../config/env");
const { hashPassword } = require("../utils/password");
const { escapeHtml, str, normEmail, isEmail, friendlyDbError } = require("../utils/helpers");

// Link target for the verification email: configured public URL, else the host
// the request came in on.
const apiBase = (req) => API_PUBLIC_URL || `${req.protocol}://${req.get("host")}`;

const verificationEmail = (applicant, verifyUrl) => ({
  to: applicant.email,
  subject: "Verify Your Application – Nic Maurice Nursing Academy",
  html: `
  <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
    <p>Dear ${escapeHtml(applicant.firstName)},</p>
    <p>Thank you for applying to the <strong>Nic Maurice Nursing Academy</strong>.</p>
    <p>To complete your application, please verify your email address:</p>
    <p style="margin: 24px 0;">
      <a href="${escapeHtml(verifyUrl)}"
         style="background-color:#007BFF;color:#fff;padding:12px 20px;text-decoration:none;border-radius:6px;display:inline-block;">
        Verify Email
      </a>
    </p>
    <p style="font-size: 14px; color: #666;">This link expires in 24 hours.</p>
    <p>If you did not start this application you can ignore this email.</p>
    <p>Best regards,<br/>Admissions Team</p>
  </div>`,
});

const REQUIRED = [
  ["firstName", "first name"],
  ["lastName", "last name"],
  ["gender", "gender"],
  ["dateOfBirth", "date of birth"],
  ["email", "email"],
  ["phoneNumber", "phone number"],
  ["address", "address"],
  ["highestQualification", "highest qualification"],
  ["institutionAttended", "institution attended"],
  ["graduationYear", "graduation year"],
  ["programAppliedFor", "program"],
  ["intakeYear", "intake year"],
];

// Apply to academy
exports.apply = async (req, res) => {
  try {
    const b = req.body || {};
    const data = {
      firstName: str(b.firstName, 80),
      lastName: str(b.lastName, 80),
      gender: /^(male|female)$/i.test(str(b.gender, 20)) ? str(b.gender, 20).toLowerCase() : str(b.gender, 20) ? "other" : "",
      dateOfBirth: b.dateOfBirth,
      email: normEmail(b.email),
      phoneNumber: str(b.phoneNumber, 30),
      address: [b.address, b.city, b.state, b.country].map((x) => str(x, 120)).filter(Boolean).join(", "),
      highestQualification: str(b.highestQualification, 120),
      institutionAttended: str(b.institutionAttended, 160),
      graduationYear: Number(b.graduationYear),
      programAppliedFor: str(b.programAppliedFor, 120),
      intakeYear: Number(b.intakeYear),
    };

    const missing = REQUIRED.filter(([k]) => {
      const v = data[k];
      return v === undefined || v === null || v === "" || (typeof v === "number" && Number.isNaN(v));
    }).map(([, label]) => label);
    if (missing.length) {
      return res.status(400).json({ message: `Please provide your ${missing.join(", ")}.` });
    }
    if (!isEmail(data.email)) {
      return res.status(400).json({ message: "Enter a valid email address." });
    }
    if (!["male", "female", "other"].includes(data.gender)) {
      return res.status(400).json({ message: "Select a valid gender." });
    }
    if (Number.isNaN(new Date(data.dateOfBirth).getTime())) {
      return res.status(400).json({ message: "Enter a valid date of birth." });
    }

    if (await NursingApplicant.exists({ email: data.email })) {
      return res.status(409).json({ message: "An application with this email already exists." });
    }

    const { token, hashedToken } = generateVerificationToken();
    const applicant = await NursingApplicant.create({
      ...data,
      emailVerificationToken: hashedToken,
      emailVerificationExpires: Date.now() + 24 * 60 * 60 * 1000,
    });

    const verifyUrl = `${apiBase(req)}/applicant/verify-email/${token}`;
    try {
      await sendEmail(verificationEmail(applicant, verifyUrl));
    } catch (err) {
      // The application is saved; the applicant can ask for another link.
      console.error("Verification email failed:", err.message);
      return res.status(201).json({
        message: "Application submitted, but we could not send the verification email. Use 'resend verification email' or contact admissions.",
        applicantId: applicant._id,
        emailSent: false,
      });
    }

    res.status(201).json({
      message: "Application submitted. Please check your email to verify.",
      applicantId: applicant._id,
      emailSent: true,
    });
  } catch (error) {
    const known = friendlyDbError(error);
    if (known) return res.status(known.status).json({ message: known.message });
    throw error;
  }
};

// New verification link for an applicant who never received / lost the first one
exports.resendVerification = async (req, res) => {
  const email = normEmail(req.body.email);
  const generic = { message: "If that application exists and is unverified, a new link has been sent." };
  if (!isEmail(email)) return res.status(400).json({ message: "Enter a valid email address." });

  const applicant = await NursingApplicant.findOne({ email });
  if (!applicant || applicant.emailVerified) return res.json(generic);

  const { token, hashedToken } = generateVerificationToken();
  applicant.emailVerificationToken = hashedToken;
  applicant.emailVerificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await applicant.save();
  try {
    await sendEmail(verificationEmail(applicant, `${apiBase(req)}/applicant/verify-email/${token}`));
  } catch (err) {
    console.error("Resend verification failed:", err.message);
    return res.status(502).json({ message: "Could not send the email right now. Try again later." });
  }
  res.json(generic);
};

const page = (title, body, color) => `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="font-family: Arial, sans-serif; text-align: center; padding: 50px;">
  <h1 style="color:${color};">${escapeHtml(title)}</h1>
  <p style="font-size:18px;color:#333;">${escapeHtml(body)}</p>
  <p style="color:#666;margin-top:30px;">You may close this window.</p>
</body></html>`;

exports.verifyEmail = async (req, res) => {
  const hashedToken = crypto.createHash("sha256").update(String(req.params.token)).digest("hex");

  const applicant = await NursingApplicant.findOne({
    emailVerificationToken: hashedToken,
    emailVerificationExpires: { $gt: new Date() },
  });
  if (!applicant) {
    return res.status(400).send(page("Link invalid or expired", "Request a new verification email from the application page.", "#d32f2f"));
  }

  // Verified applicants stay "Pending" until an admissions officer reviews them
  applicant.emailVerified = true;
  applicant.emailVerificationToken = undefined;
  applicant.emailVerificationExpires = undefined;
  await applicant.save();

  res.status(200).send(page("✓ Email verified", "Thank you. Our admissions team will review your application shortly.", "#4caf50"));
};

const decorate = (a) => ({ ...a, id: a._id });

exports.GetApplicant = async (req, res) => {
  const applicants = await NursingApplicant.find().sort({ createdAt: -1 }).lean();
  res.status(200).json({
    success: true,
    count: applicants.length,
    data: applicants.map(decorate),
  });
};

// Pending (verified) -> Under Review
exports.reviewAdmission = async (req, res) => {
  const { applicantId } = req.params;
  const applicant = await NursingApplicant.findById(applicantId);
  if (!applicant) return res.status(404).json({ message: "Applicant not found" });

  if (!applicant.emailVerified) {
    return res.status(400).json({ message: "Applicant email not verified" });
  }
  if (applicant.applicationStatus !== "Pending") {
    return res.status(409).json({ message: "Only pending applications can be moved to review" });
  }

  applicant.applicationStatus = "Under Review";
  applicant.reviewedBy = req.user.id;
  applicant.reviewedAt = new Date();
  await applicant.save();

  sendEmail({
    to: applicant.email,
    subject: "Application Under Review – Nic Maurice Nursing Academy",
    html: `<p>Dear ${escapeHtml(applicant.firstName)},</p>
           <p>Your application is now under review. We will be in touch with an update.</p>`,
  }).catch((err) => console.error("Review email failed:", err.message));

  res.status(200).json({ message: "Application moved to review" });
};

// Under Review -> Accepted (creates the student account)
exports.confirmAdmission = async (req, res) => {
  const { applicantId } = req.params;

  // Claim the application atomically so a double click cannot create two students.
  const applicant = await NursingApplicant.findOneAndUpdate(
    { _id: applicantId, applicationStatus: "Under Review", emailVerified: true },
    { $set: { applicationStatus: "Accepted", admittedAt: new Date(), reviewedBy: req.user.id } },
    { new: true },
  );

  if (!applicant) {
    const existing = await NursingApplicant.findById(applicantId).lean();
    if (!existing) return res.status(404).json({ message: "Applicant not found" });
    if (!existing.emailVerified) return res.status(400).json({ message: "Applicant email not verified" });
    if (existing.applicationStatus === "Accepted") return res.status(409).json({ message: "Applicant already admitted" });
    return res.status(409).json({ message: "Review the applicant before admission" });
  }

  const revert = () =>
    NursingApplicant.updateOne(
      { _id: applicant._id },
      { $set: { applicationStatus: "Under Review" }, $unset: { admittedAt: "", studentId: "" } },
    );

  if (await Student.exists({ email: applicant.email })) {
    await revert();
    return res.status(409).json({ message: "A student account with this email already exists" });
  }

  const tempPassword = generateTempPassword();
  const hashedPassword = await hashPassword(tempPassword);

  // student IDs are random; retry on the rare collision
  let student = null;
  let studentId;
  for (let attempt = 0; attempt < 5 && !student; attempt++) {
    studentId = generateStudentId(applicant.intakeYear);
    try {
      student = await Student.create({
        studentId,
        firstName: applicant.firstName,
        lastName: applicant.lastName,
        email: applicant.email,
        password: hashedPassword,
        program: applicant.programAppliedFor,
        department: "Nursing",
        mustChangePassword: true,
      });
    } catch (err) {
      if (!(err && err.code === 11000 && err.keyPattern && err.keyPattern.studentId)) {
        await revert();
        throw err;
      }
    }
  }
  if (!student) {
    await revert();
    return res.status(500).json({ message: "Could not allocate a student ID. Please try again." });
  }

  await NursingApplicant.updateOne({ _id: applicant._id }, { $set: { studentId } });

  // The admission stands even if the mail server is down: the officer is shown
  // the credentials once so they can pass them on, and can also resend later.
  let emailSent = true;
  try {
    await sendEmail(admissionEmail(applicant, studentId, tempPassword));
  } catch (err) {
    emailSent = false;
    console.error("Admission email failed:", err.message);
  }

  res.status(200).json({
    message: emailSent
      ? "Admission confirmed. Login details were emailed to the student."
      : "Admission confirmed and the student account was created, but the email could not be sent. Give the student the login details shown here.",
    studentId,
    emailSent,
    ...(emailSent ? {} : { tempPassword }),
  });
};

const admissionEmail = (applicant, studentId, tempPassword) => ({
  to: applicant.email,
  subject: "Admission Accepted – Nic Maurice Nursing Academy",
  html: `
    <p>Dear ${escapeHtml(applicant.firstName)},</p>
    <p>Congratulations! You have been <strong>offered admission</strong> to the
    <strong>${escapeHtml(applicant.programAppliedFor)}</strong> program.</p>
    <p><strong>Your student details</strong></p>
    <ul>
      <li><strong>Student ID:</strong> ${escapeHtml(studentId)}</li>
      <li><strong>Temporary password:</strong> ${escapeHtml(tempPassword)}</li>
    </ul>
    <p>Please sign in and change your password.</p>
    <p><a href="${escapeHtml(CLIENT_URL)}/academy/login">Login to the Student Portal</a></p>
    <p>Welcome to Nic Maurice Nursing Academy.</p>`,
});

// Accepted applicant lost / never got the email: issue a fresh temporary password
exports.resendCredentials = async (req, res) => {
  const applicant = await NursingApplicant.findById(req.params.applicantId).lean();
  if (!applicant) return res.status(404).json({ message: "Applicant not found" });
  if (applicant.applicationStatus !== "Accepted" || !applicant.studentId) {
    return res.status(409).json({ message: "Only admitted applicants have login details" });
  }
  const student = await Student.findOne({ studentId: applicant.studentId });
  if (!student) return res.status(404).json({ message: "Student account not found" });

  const tempPassword = generateTempPassword();
  student.password = await hashPassword(tempPassword);
  student.mustChangePassword = true;
  student.passwordChangedAt = new Date();
  await student.save();

  try {
    await sendEmail(admissionEmail(applicant, applicant.studentId, tempPassword));
  } catch (err) {
    console.error("Credentials email failed:", err.message);
    return res.status(200).json({
      message: "A new temporary password was set, but the email could not be sent. Give it to the student directly.",
      emailSent: false,
      studentId: applicant.studentId,
      tempPassword,
    });
  }
  res.json({ message: "New login details were emailed to the student.", emailSent: true, studentId: applicant.studentId });
};

// Officer confirms an applicant's email by other means (e.g. phone) when the
// verification email never arrives.
exports.markVerified = async (req, res) => {
  const applicant = await NursingApplicant.findOneAndUpdate(
    { _id: req.params.applicantId, applicationStatus: "Pending", emailVerified: false },
    { $set: { emailVerified: true }, $unset: { emailVerificationToken: "", emailVerificationExpires: "" } },
    { new: true },
  );
  if (!applicant) {
    const existing = await NursingApplicant.findById(req.params.applicantId).lean();
    if (!existing) return res.status(404).json({ message: "Applicant not found" });
    if (existing.emailVerified) return res.status(409).json({ message: "Email is already verified" });
    return res.status(409).json({ message: "Only pending applications can be verified" });
  }
  res.json({ message: "Applicant marked as verified" });
};

// Numbers for the admissions dashboard (computed in the database)
exports.getStats = async (req, res) => {
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [byStatus, unverified, last7, byProgram, byIntake] = await Promise.all([
    NursingApplicant.aggregate([{ $group: { _id: "$applicationStatus", n: { $sum: 1 } } }]),
    NursingApplicant.countDocuments({ emailVerified: false, applicationStatus: "Pending" }),
    NursingApplicant.countDocuments({ createdAt: { $gte: since } }),
    NursingApplicant.aggregate([
      { $group: { _id: "$programAppliedFor", total: { $sum: 1 }, accepted: { $sum: { $cond: [{ $eq: ["$applicationStatus", "Accepted"] }, 1, 0] } } } },
      { $sort: { total: -1 } },
      { $limit: 8 },
    ]),
    NursingApplicant.aggregate([{ $group: { _id: "$intakeYear", n: { $sum: 1 } } }, { $sort: { _id: -1 } }, { $limit: 5 }]),
  ]);
  const count = (s) => (byStatus.find((x) => x._id === s) || {}).n || 0;
  const total = byStatus.reduce((a, b) => a + b.n, 0);
  const decided = count("Accepted") + count("Rejected");
  res.json({
    success: true,
    stats: {
      total,
      pending: count("Pending"),
      awaitingVerification: unverified,
      readyForReview: count("Pending") - unverified,
      underReview: count("Under Review"),
      accepted: count("Accepted"),
      rejected: count("Rejected"),
      last7Days: last7,
      acceptanceRate: decided ? Math.round((count("Accepted") / decided) * 100) : null,
      byProgram: byProgram.map((p) => ({ program: p._id, total: p.total, accepted: p.accepted })),
      byIntake: byIntake.map((p) => ({ year: p._id, total: p.n })),
    },
  });
};

// Under Review -> Rejected
exports.rejectApplicant = async (req, res) => {
  const { applicantId } = req.params;
  const reason = str(req.body.reason, 500);
  if (!reason) return res.status(400).json({ message: "Rejection reason is required" });

  // Pending applications can be rejected too (spam, ineligible, unverified)
  const applicant = await NursingApplicant.findOneAndUpdate(
    { _id: applicantId, applicationStatus: { $in: ["Pending", "Under Review"] } },
    { $set: { applicationStatus: "Rejected", rejectionReason: reason, reviewedBy: req.user.id, reviewedAt: new Date() } },
    { new: true },
  );
  if (!applicant) {
    const existing = await NursingApplicant.findById(applicantId).lean();
    if (!existing) return res.status(404).json({ message: "Applicant not found" });
    if (existing.applicationStatus === "Rejected") return res.status(409).json({ message: "Applicant already rejected" });
    return res.status(409).json({ message: "An admitted applicant cannot be rejected" });
  }

  sendEmail({
    to: applicant.email,
    subject: "Application Outcome – Nic Maurice Nursing Academy",
    html: `
      <p>Dear ${escapeHtml(applicant.firstName)},</p>
      <p>Thank you for your interest in the <strong>${escapeHtml(applicant.programAppliedFor)}</strong> program.</p>
      <p>After careful review, we regret to inform you that your application was <strong>not successful</strong> at this time.</p>
      <p><strong>Reason:</strong> ${escapeHtml(reason)}</p>
      <p>You may reapply in a future intake if eligible.</p>
      <p>— Admissions Office</p>`,
  }).catch((err) => console.error("Rejection email failed:", err.message));

  res.status(200).json({ message: "Applicant rejected and notified" });
};
