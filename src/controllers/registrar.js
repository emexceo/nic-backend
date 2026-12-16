const Course = require("../model/Courses");
const Enrollment = require("../model/Entollment");
const Student = require("../model/Student");
const Staff = require("../model/Staff");
const { enrollOne } = require("./courses");
const { generateTempPassword } = require("../config/generateToken");
const { sendEmail } = require("../config/email");
const { CLIENT_URL } = require("../config/env");
const { hashPassword } = require("../utils/password");
const {
  serializeCourses,
  hydrateEnrollments,
  fullName,
  isAttending,
} = require("../utils/serializers");
const {
  escapeHtml,
  isObjectId,
  str,
  normEmail,
  isEmail,
  friendlyDbError,
} = require("../utils/helpers");

const serializeStudent = (s) => ({
  _id: s._id,
  id: s._id,
  studentId: s.studentId,
  firstName: s.firstName || "",
  lastName: s.lastName || "",
  email: s.email || "",
  department: s.department || s.program || "Nursing",
  program: s.program,
  level: String(s.level || "100"),
  status: s.status || "active",
  enrollmentDate: s.createdAt,
  createdAt: s.createdAt,
});

const intIn = (v, min, max) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};

const releaseSeat = (courseId) =>
  Course.updateOne({ _id: courseId, enrolledCount: { $gt: 0 } }, { $inc: { enrolledCount: -1 } });

/* -------------------------------- dashboard ------------------------------- */
const getDashboardStats = async (req, res) => {
  // Every pending request is always included (so none is ever hidden), plus
  // the newest decided ones.
  const [students, courses, pendingEnrollments, recentEnrollments] = await Promise.all([
    Student.find().sort({ createdAt: -1 }).lean(),
    Course.find().sort({ createdAt: -1 }).lean(),
    Enrollment.find({ status: "pending" }).sort({ createdAt: -1 }).lean(),
    Enrollment.find({ status: { $ne: "pending" } }).sort({ createdAt: -1 }).limit(2000).lean(),
  ]);
  const enrollments = [...pendingEnrollments, ...recentEnrollments];

  const [courseRows, enrollmentRows] = await Promise.all([
    serializeCourses(courses),
    hydrateEnrollments(enrollments, { withStudents: true }),
  ]);

  res.status(200).json({
    success: true,
    data: {
      students: students.map(serializeStudent),
      courses: courseRows.map((c) => ({ ...c, status: "active" })),
      enrollments: enrollmentRows,
    },
  });
};

// Teaching staff the registrar can assign to a course
const getLecturers = async (req, res) => {
  const staff = await Staff.find({
    employeeType: "teaching",
    status: { $ne: "terminated" },
  })
    .select("firstName lastName email department")
    .sort({ firstName: 1 })
    .lean();
  res.json({
    success: true,
    lecturers: staff.map((s) => ({
      id: String(s._id),
      name: fullName(s),
      email: s.email,
      department: s.department,
    })),
  });
};

/* --------------------------------- courses -------------------------------- */
const courseFieldsFrom = (b) => {
  const f = {};
  if (b.name !== undefined || b.title !== undefined) f.title = str(b.name ?? b.title, 160);
  if (b.code !== undefined) f.code = str(b.code, 20).toUpperCase();
  if (b.department !== undefined) f.department = str(b.department, 80);
  if (b.level !== undefined) f.level = intIn(b.level, 100, 900);
  if (b.semester !== undefined) f.semester = str(b.semester, 10);
  if (b.capacity !== undefined) f.capacity = intIn(b.capacity, 1, 10000);
  if (b.credits !== undefined || b.units !== undefined) f.units = intIn(b.credits ?? b.units, 1, 20);
  if (b.lecturer !== undefined) f.lecturer = String(b.lecturer || "");
  return f;
};

const validateCourseFields = async (f, { partial }) => {
  const required = ["title", "code", "department", "level", "semester", "capacity", "units", "lecturer"];
  if (!partial) {
    const missing = required.filter((k) => f[k] === undefined || f[k] === null || f[k] === "");
    if (missing.length) return `Please provide: ${missing.join(", ")}`;
  }
  for (const k of ["level", "capacity", "units"]) {
    if (k in f && f[k] === null) return `${k === "units" ? "credits" : k} is not a valid number`;
  }
  if ("title" in f && !f.title) return "Course name is required";
  if ("code" in f && !f.code) return "Course code is required";
  if ("lecturer" in f) {
    if (!isObjectId(f.lecturer)) return "Select a lecturer from the list";
    if (!(await Staff.exists({ _id: f.lecturer }))) return "Lecturer is not a staff member";
  }
  return null;
};

const addCourse = async (req, res) => {
  try {
    const f = courseFieldsFrom(req.body);
    const problem = await validateCourseFields(f, { partial: false });
    if (problem) return res.status(400).json({ success: false, message: problem });

    if (await Course.exists({ code: f.code })) {
      return res.status(409).json({ success: false, message: "Course already exists" });
    }
    const course = await Course.create({ ...f, enrolledCount: 0, createdBy: req.user.id });
    return res.status(201).json({
      success: true,
      message: "Course added successfully",
      course: (await serializeCourses([course.toObject()]))[0],
    });
  } catch (err) {
    const known = friendlyDbError(err);
    if (known) return res.status(known.status).json({ success: false, message: known.message });
    throw err;
  }
};

const updateCourse = async (req, res) => {
  if (!isObjectId(req.params.id)) {
    return res.status(400).json({ success: false, message: "Invalid course id" });
  }
  try {
    const f = courseFieldsFrom(req.body);
    const problem = await validateCourseFields(f, { partial: true });
    if (problem) return res.status(400).json({ success: false, message: problem });

    const current = await Course.findById(req.params.id).lean();
    if (!current) return res.status(404).json({ success: false, message: "Course not found" });
    if (f.capacity !== undefined && f.capacity < current.enrolledCount) {
      return res.status(400).json({
        success: false,
        message: `Capacity cannot be lower than the ${current.enrolledCount} students already enrolled`,
      });
    }
    if (f.code && f.code !== current.code && (await Course.exists({ code: f.code }))) {
      return res.status(409).json({ success: false, message: "Another course already uses that code" });
    }

    const course = await Course.findByIdAndUpdate(req.params.id, { $set: f }, { new: true, runValidators: true }).lean();

    // keep the denormalised copy on enrollments in step with the course
    const synced = {};
    if (f.title) synced.name = f.title;
    if (f.code) synced.code = f.code;
    if (f.lecturer) synced.lecturer = f.lecturer;
    if (Object.keys(synced).length) {
      await Enrollment.updateMany({ course: String(course._id) }, { $set: synced });
    }

    return res.status(200).json({
      success: true,
      message: "Course updated successfully",
      course: (await serializeCourses([course]))[0],
    });
  } catch (err) {
    const known = friendlyDbError(err);
    if (known) return res.status(known.status).json({ success: false, message: known.message });
    throw err;
  }
};

const deleteCourse = async (req, res) => {
  if (!isObjectId(req.params.id)) {
    return res.status(400).json({ success: false, message: "Invalid course id" });
  }
  const course = await Course.findByIdAndDelete(req.params.id);
  if (!course) return res.status(404).json({ success: false, message: "Course not found" });

  // no orphaned registrations, and no live class left running for a deleted course
  await Enrollment.deleteMany({ course: String(course._id) });
  const endSession = require("../sockets/liveClass").endSessionById;
  if (endSession && global.activeLiveSessions) {
    for (const s of Array.from(global.activeLiveSessions.values())) {
      if (s.courseId === String(course._id)) endSession(s.sessionId, "This course was removed.");
    }
  }
  return res.status(200).json({ success: true, message: "Course deleted successfully" });
};

/* --------------------------------- students ------------------------------- */
const addStudent = async (req, res) => {
  try {
    const firstName = str(req.body.firstName, 80);
    const lastName = str(req.body.lastName, 80);
    const email = normEmail(req.body.email);
    const studentId = str(req.body.studentId, 40).toUpperCase();
    const department = str(req.body.department, 80) || "Nursing";
    const level = String(intIn(req.body.level, 100, 900) ?? "100");

    if (!firstName || !lastName || !email || !studentId) {
      return res.status(400).json({ success: false, message: "First name, last name, email and student ID are required" });
    }
    if (!isEmail(email)) return res.status(400).json({ success: false, message: "Enter a valid email address" });
    if (await Student.exists({ $or: [{ studentId }, { email }] })) {
      return res.status(409).json({ success: false, message: "A student with that ID or email already exists" });
    }

    const tempPassword = generateTempPassword();
    const student = await Student.create({
      studentId, firstName, lastName, email, department, level,
      program: department,
      password: await hashPassword(tempPassword),
      mustChangePassword: true,
    });

    let emailSent = true;
    try {
      await sendEmail({
        to: email,
        subject: "Student Account – Nic Maurice Nursing Academy",
        html: `
          <p>Dear ${escapeHtml(firstName)},</p>
          <p>A student account has been created for you.</p>
          <ul>
            <li><strong>Student ID:</strong> ${escapeHtml(studentId)}</li>
            <li><strong>Temporary password:</strong> ${escapeHtml(tempPassword)}</li>
          </ul>
          <p><a href="${escapeHtml(CLIENT_URL)}/academy/login">Sign in to the student portal</a> and change your password.</p>
        `,
      });
    } catch (err) {
      emailSent = false;
      console.error("Student welcome email failed:", err.message);
    }

    res.status(201).json({
      success: true,
      message: emailSent ? "Student added and login details emailed" : "Student added, but the email could not be sent",
      emailSent,
      // only revealed to the registrar, once, when the email did not go out
      ...(emailSent ? {} : { tempPassword }),
      student: serializeStudent(student.toObject()),
    });
  } catch (err) {
    const known = friendlyDbError(err);
    if (known) return res.status(known.status).json({ success: false, message: known.message });
    throw err;
  }
};

const updateStudent = async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid student id" });
  try {
    const f = {};
    if (req.body.firstName !== undefined) f.firstName = str(req.body.firstName, 80);
    if (req.body.lastName !== undefined) f.lastName = str(req.body.lastName, 80);
    if (req.body.email !== undefined) {
      f.email = normEmail(req.body.email);
      if (!isEmail(f.email)) return res.status(400).json({ success: false, message: "Enter a valid email address" });
    }
    if (req.body.department !== undefined) { f.department = str(req.body.department, 80); f.program = f.department; }
    if (req.body.level !== undefined) {
      const lv = intIn(req.body.level, 100, 900);
      if (lv === null) return res.status(400).json({ success: false, message: "Invalid level" });
      f.level = String(lv);
    }
    if (req.body.status !== undefined) {
      if (!["active", "inactive"].includes(req.body.status)) return res.status(400).json({ success: false, message: "Invalid status" });
      f.status = req.body.status;
    }
    // studentId is the key enrollments point at, so it is deliberately immutable
    const student = await Student.findByIdAndUpdate(req.params.id, { $set: f }, { new: true, runValidators: true }).lean();
    if (!student) return res.status(404).json({ success: false, message: "Student not found" });
    res.json({ success: true, message: "Student updated successfully", student: serializeStudent(student) });
  } catch (err) {
    const known = friendlyDbError(err);
    if (known) return res.status(known.status).json({ success: false, message: known.message });
    throw err;
  }
};

const deleteStudent = async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid student id" });
  const student = await Student.findByIdAndDelete(req.params.id);
  if (!student) return res.status(404).json({ success: false, message: "Student not found" });

  const rows = await Enrollment.find({ student: student.studentId }).lean();
  await Promise.all(rows.filter((r) => isAttending(r.status)).map((r) => releaseSeat(r.course)));
  await Enrollment.deleteMany({ student: student.studentId });
  res.json({ success: true, message: "Student deleted successfully" });
};

/* ------------------------------- registrations ---------------------------- */
// Registrar registers a student for a course. Created as approved because the
// registrar is the approving authority.
const addRegistration = async (req, res) => {
  const studentId = str(req.body.studentId, 40);
  if (!studentId || !(await Student.exists({ studentId }))) {
    return res.status(404).json({ success: false, message: "Student not found" });
  }
  let courseId = str(req.body.courseId, 40);
  if (!courseId && req.body.courseCode) {
    const c = await Course.findOne({ code: str(req.body.courseCode, 20).toUpperCase() }).select("_id").lean();
    courseId = c ? String(c._id) : "";
  }
  try {
    await enrollOne({ studentId, courseId, status: "approved" });
    res.status(201).json({ success: true, message: "Registration created" });
  } catch (err) {
    if (err && err.status) return res.status(err.status).json({ success: false, message: err.message });
    throw err;
  }
};

const setRegistrationStatus = async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid registration id" });
  const status = str(req.body.status, 20);
  if (!["approved", "rejected"].includes(status)) {
    return res.status(400).json({ success: false, message: "Status must be approved or rejected" });
  }
  const row = await Enrollment.findById(req.params.id);
  if (!row) return res.status(404).json({ success: false, message: "Registration not found" });

  const was = isAttending(row.status);
  const will = status === "approved";
  if (will && !was) {
    const ok = await Course.findOneAndUpdate(
      { _id: row.course, $expr: { $lt: ["$enrolledCount", "$capacity"] } },
      { $inc: { enrolledCount: 1 } },
    );
    if (!ok) return res.status(409).json({ success: false, message: "The course is full" });
  } else if (!will && was) {
    await releaseSeat(row.course);
  }
  row.status = status;
  await row.save();
  res.json({ success: true, message: `Registration ${status}` });
};

module.exports = {
  addCourse, updateCourse, deleteCourse, getDashboardStats, getLecturers,
  addStudent, updateStudent, deleteStudent, addRegistration, setRegistrationStatus,
};
