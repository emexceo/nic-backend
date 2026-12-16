const Staff = require("../model/Staff");
const Student = require("../model/Student");

const fullName = (p) =>
  p ? `${p.firstName || ""} ${p.lastName || ""}`.trim() : "";

// Loads {staffId -> "First Last"} for the given ids in a single query
const lecturerNames = async (ids) => {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  if (!unique.length) return new Map();
  const staff = await Staff.find({ _id: { $in: unique } })
    .select("firstName lastName")
    .lean();
  return new Map(staff.map((s) => [String(s._id), fullName(s)]));
};

// Course as the UI expects it. The UI historically used name/credits/enrolled
// while the schema uses title/units/enrolledCount, so both are exposed.
const serializeCourse = (c, names = new Map()) => {
  const lecturerId = c.lecturer ? String(c.lecturer) : "";
  return {
    _id: c._id,
    id: c._id,
    code: c.code,
    title: c.title,
    name: c.title,
    department: c.department,
    level: String(c.level),
    semester: c.semester,
    capacity: c.capacity,
    units: c.units,
    credits: c.units,
    enrolledCount: c.enrolledCount || 0,
    enrolled: c.enrolledCount || 0,
    schedule: c.schedule || [],
    lecturer: lecturerId,
    lecturerId,
    lecturerName: names.get(lecturerId) || "",
    createdAt: c.createdAt,
  };
};

const serializeCourses = async (courses) => {
  const names = await lecturerNames(courses.map((c) => c.lecturer));
  return courses.map((c) => serializeCourse(c, names));
};

const isAttending = (status) => status === "approved" || status === "enrolled";

// Enrollment row combined with its course. `liveSessions` maps courseId -> bool
const serializeEnrollment = ({
  enrollment: e,
  course,
  student,
  names = new Map(),
  liveCourseIds = new Set(),
}) => {
  const courseId = String(e.course);
  const lecturerId = course && course.lecturer ? String(course.lecturer) : "";
  return {
    _id: e._id,
    id: e._id,
    courseId,
    studentId: e.student,
    student: student ? fullName(student) || e.student : e.student,
    code: course ? course.code : e.code,
    courseCode: course ? course.code : e.code,
    name: course ? course.title : e.name,
    courseName: course ? course.title : e.name,
    title: course ? course.title : e.name,
    lecturer: names.get(lecturerId) || e.lecturer || "",
    lecturerId,
    department: course ? course.department : undefined,
    semester: course ? course.semester : undefined,
    level: course ? String(course.level) : undefined,
    units: course ? course.units : undefined,
    status: e.status === "enrolled" ? "approved" : e.status,
    task: e.task || 0,
    live: liveCourseIds.has(courseId),
    grade: e.grade,
    progress: e.progress,
    registrationDate: e.createdAt,
    createdAt: e.createdAt,
  };
};

// Hydrates enrollments with course/student/lecturer data using 3 queries total
const hydrateEnrollments = async (enrollments, { withStudents = false } = {}) => {
  const Course = require("../model/Courses");
  const courseIds = [...new Set(enrollments.map((e) => String(e.course)))].filter(
    (id) => /^[a-f\d]{24}$/i.test(id),
  );
  const courses = courseIds.length
    ? await Course.find({ _id: { $in: courseIds } }).lean()
    : [];
  const courseMap = new Map(courses.map((c) => [String(c._id), c]));
  const names = await lecturerNames(courses.map((c) => c.lecturer));

  let studentMap = new Map();
  if (withStudents && enrollments.length) {
    const ids = [...new Set(enrollments.map((e) => e.student))];
    const students = await Student.find({ studentId: { $in: ids } })
      .select("studentId firstName lastName")
      .lean();
    studentMap = new Map(students.map((s) => [s.studentId, s]));
  }

  const liveCourseIds = new Set(
    Array.from((global.activeLiveSessions || new Map()).values())
      .filter((s) => s.isActive)
      .map((s) => String(s.courseId)),
  );

  return enrollments.map((e) =>
    serializeEnrollment({
      enrollment: e,
      course: courseMap.get(String(e.course)),
      student: studentMap.get(e.student),
      names,
      liveCourseIds,
    }),
  );
};

const serializeStaff = (s) => {
  const o = typeof s.toObject === "function" ? s.toObject() : { ...s };
  delete o.password;
  delete o.__v;
  o.id = o._id;
  o.highestDegree = o.degree; // the HR forms call this field "highestDegree"
  return o;
};

module.exports = {
  fullName,
  lecturerNames,
  serializeCourse,
  serializeCourses,
  serializeEnrollment,
  hydrateEnrollments,
  serializeStaff,
  isAttending,
};
