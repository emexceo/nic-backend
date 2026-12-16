const Course = require("../model/Courses");
const Enrollment = require("../model/Entollment");
const Student = require("../model/Student");
const {
  serializeCourses,
  hydrateEnrollments,
  isAttending,
} = require("../utils/serializers");
const { isObjectId, str } = require("../utils/helpers");

// Anyone signed in can browse the catalogue
const fetchCourses = async (req, res) => {
  const courses = await Course.find().sort({ createdAt: -1 }).lean();
  res.status(200).json({ success: true, courses: await serializeCourses(courses) });
};

// Reserves a seat atomically (no over-booking when two students click at once),
// then records the enrollment. Throws {status, message} for expected failures.
const enrollOne = async ({ studentId, courseId, status = "approved" }) => {
  if (!isObjectId(courseId)) throw { status: 400, message: "Invalid course" };

  const course = await Course.findById(courseId).lean();
  if (!course) throw { status: 404, message: "Course not found" };

  const existing = await Enrollment.findOne({ student: studentId, course: courseId }).lean();
  if (existing && !["rejected", "dropped"].includes(existing.status)) {
    throw { status: 409, message: `Already registered for ${course.code}` };
  }

  const reserved = isAttending(status)
    ? await Course.findOneAndUpdate(
        { _id: courseId, $expr: { $lt: ["$enrolledCount", "$capacity"] } },
        { $inc: { enrolledCount: 1 } },
        { new: true },
      )
    : course;
  if (!reserved) throw { status: 409, message: `${course.code} is full` };

  try {
    const fields = {
      student: studentId,
      course: courseId,
      status,
      code: course.code,
      name: course.title,
      lecturer: String(course.lecturer),
      task: 0,
      live: false,
      grade: "In Progress",
      progress: 0,
    };
    // re-registering after a rejection/drop reuses the old row
    const doc = existing
      ? await Enrollment.findByIdAndUpdate(existing._id, { $set: fields }, { new: true })
      : await Enrollment.create(fields);
    return doc;
  } catch (err) {
    if (isAttending(status)) await Course.updateOne({ _id: courseId }, { $inc: { enrolledCount: -1 } });
    if (err && err.code === 11000) throw { status: 409, message: `Already registered for ${course.code}` };
    throw err;
  }
};

// Student registers for one or more courses (own account only).
// Registrar/admin roles may register on behalf of any studentId.
const enrollStudent = async (req, res) => {
  const isStudent = req.user.role === "student";
  const studentId = isStudent ? req.user.studentId : str(req.body.studentId, 40);
  if (!studentId) return res.status(400).json({ message: "studentId is required" });

  if (!isStudent && !(await Student.exists({ studentId }))) {
    return res.status(404).json({ message: "Student not found" });
  }

  let ids = Array.isArray(req.body.courseIds) ? req.body.courseIds : [req.body.courseId];
  ids = [...new Set(ids.filter(Boolean).map(String))].slice(0, 6);
  if (!ids.length) return res.status(400).json({ message: "Select at least one course" });

  const enrolled = [];
  const failed = [];
  for (const courseId of ids) {
    try {
      const doc = await enrollOne({ studentId, courseId, status: "approved" });
      enrolled.push(doc);
    } catch (err) {
      if (!err || !err.status) throw err;
      failed.push({ courseId, message: err.message });
    }
  }

  if (!enrolled.length) {
    return res.status(failed[0].message.includes("full") ? 409 : 400).json({
      success: false,
      message: failed.map((f) => f.message).join("; "),
      failed,
    });
  }
  res.status(200).json({
    success: true,
    message: failed.length
      ? `Registered for ${enrolled.length} course(s). ${failed.map((f) => f.message).join("; ")}`
      : `Registered for ${enrolled.length} course(s)`,
    enrolled: enrolled.length,
    failed,
  });
};

// A student's registered courses (students: own only; registrar/admin: any)
const getStudentEnrolledCourses = async (req, res) => {
  const wanted = str(req.params.id, 40);
  if (req.user.role === "student" && req.user.studentId !== wanted) {
    return res.status(403).json({ message: "You can only view your own courses" });
  }
  const rows = await Enrollment.find({
    student: wanted,
    status: { $in: ["pending", "approved", "enrolled"] },
  })
    .sort({ createdAt: -1 })
    .lean();
  res.status(200).json({ success: true, enrollments: await hydrateEnrollments(rows) });
};

module.exports = {
  fetchCourses,
  enrollStudent,
  getStudentEnrolledCourses,
  enrollOne,
};
