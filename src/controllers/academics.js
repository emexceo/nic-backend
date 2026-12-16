const Course = require("../model/Courses");
const Enrollment = require("../model/Entollment");
const Student = require("../model/Student");
const Staff = require("../model/Staff");
const {
  Material, Assignment, Submission, Attendance, OfficeHour, Announcement, Post, Fee,
} = require("../model/Academics");
const { hydrateEnrollments, fullName } = require("../utils/serializers");
const { isObjectId, str } = require("../utils/helpers");

const ATTENDING = ["approved", "enrolled"];
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const GRADES = ["A", "A-", "B+", "B", "B-", "C+", "C", "D", "F", "In Progress"];
const POINTS = { A: 4, "A-": 3.7, "B+": 3.3, B: 3, "B-": 2.7, "C+": 2.3, C: 2, D: 1, F: 0 };
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const fail = (status, message) => Object.assign(new Error(message), { status, expose: true });
const isStudent = (req) => req.user.role === "student";
const isTeacher = (req) => req.user.role === "teacher";

const requireId = (v, what = "id") => {
  if (!isObjectId(String(v || ""))) throw fail(400, `Invalid ${what}`);
  return String(v);
};
const cleanUrl = (v) => {
  const u = str(v, 1000);
  if (!/^https?:\/\/[^\s]+$/i.test(u)) throw fail(400, "Enter a valid link starting with http:// or https://");
  return u;
};
const userName = (req) => req.user.name || req.user.studentId || "User";

/* ------------------------------ access helpers ----------------------------- */
// Ids (strings) of the courses this user takes (student) or teaches (teacher).
const myCourseIds = async (req) => {
  if (isStudent(req)) {
    const rows = await Enrollment.find({ student: req.user.studentId, status: { $in: ATTENDING } })
      .select("course")
      .lean();
    return rows.map((r) => String(r.course)).filter(isObjectId);
  }
  if (isTeacher(req)) {
    const rows = await Course.find({ lecturer: req.user.id }).select("_id").lean();
    return rows.map((r) => String(r._id));
  }
  return [];
};

// Loads a course the user may access; 403 otherwise.
const accessCourse = async (req, courseId) => {
  requireId(courseId, "course");
  const ids = await myCourseIds(req);
  if (!ids.includes(String(courseId))) throw fail(403, "You are not part of this course");
  const course = await Course.findById(courseId).lean();
  if (!course) throw fail(404, "Course not found");
  return course;
};

// Loads a course the signed-in teacher teaches.
const ownCourse = async (req, courseId) => {
  requireId(courseId, "course");
  const course = await Course.findOne({ _id: courseId, lecturer: req.user.id }).lean();
  if (!course) throw fail(403, "You do not teach this course");
  return course;
};

const courseLabels = async (ids) => {
  const rows = await Course.find({ _id: { $in: ids } }).select("code title").lean();
  return new Map(rows.map((c) => [String(c._id), { code: c.code, title: c.title }]));
};

/* -------------------------------- materials -------------------------------- */
exports.listMaterials = async (req, res) => {
  const ids = await myCourseIds(req);
  const filter = { course: { $in: ids } };
  if (req.query.courseId) {
    requireId(req.query.courseId, "course");
    if (!ids.includes(String(req.query.courseId))) throw fail(403, "You are not part of this course");
    filter.course = req.query.courseId;
  }
  const rows = await Material.find(filter).sort({ createdAt: -1 }).limit(200).lean();
  const labels = await courseLabels([...new Set(rows.map((r) => String(r.course)))]);
  res.json({
    success: true,
    materials: rows.map((m) => ({ ...m, courseCode: labels.get(String(m.course))?.code || "" })),
  });
};

exports.addMaterial = async (req, res) => {
  const course = await ownCourse(req, req.body.courseId);
  const title = str(req.body.title, 160);
  if (!title) throw fail(400, "Title is required");
  const type = ["PDF", "Video", "Slides", "Link", "Document"].includes(req.body.type) ? req.body.type : "Link";
  const doc = await Material.create({
    course: course._id,
    title,
    type,
    url: cleanUrl(req.body.url),
    note: str(req.body.note, 500),
    uploadedBy: req.user.id,
  });
  res.status(201).json({ success: true, material: doc });
};

exports.deleteMaterial = async (req, res) => {
  requireId(req.params.id);
  const m = await Material.findById(req.params.id);
  if (!m) throw fail(404, "Material not found");
  await ownCourse(req, m.course);
  await m.deleteOne();
  res.json({ success: true });
};

/* -------------------------------- schedule --------------------------------- */
exports.getSchedule = async (req, res) => {
  const ids = await myCourseIds(req);
  const courses = await Course.find({ _id: { $in: ids } }).select("code title schedule").lean();
  const slots = [];
  for (const c of courses)
    for (const s of c.schedule || [])
      slots.push({ courseId: c._id, code: c.code, title: c.title, ...s });
  const order = (s) => DAYS.indexOf(s.day) * 10000 + Number(String(s.start || "0").replace(":", ""));
  slots.sort((a, b) => order(a) - order(b));
  res.json({ success: true, slots });
};

exports.setSchedule = async (req, res) => {
  const course = await ownCourse(req, req.params.courseId);
  const input = Array.isArray(req.body.schedule) ? req.body.schedule.slice(0, 14) : [];
  const schedule = input.map((s) => {
    if (!DAYS.includes(s.day)) throw fail(400, "Pick a valid day");
    if (!TIME_RE.test(s.start) || !TIME_RE.test(s.end)) throw fail(400, "Times must look like 09:00");
    if (s.end <= s.start) throw fail(400, "End time must be after start time");
    return {
      day: s.day,
      start: s.start,
      end: s.end,
      room: str(s.room, 60),
      type: ["Lecture", "Lab", "Clinical", "Tutorial"].includes(s.type) ? s.type : "Lecture",
    };
  });
  await Course.updateOne({ _id: course._id }, { $set: { schedule } });
  res.json({ success: true, schedule });
};

/* ---------------------------------- grades --------------------------------- */
// Student: own results + GPA (units-weighted, 4.0 scale) from graded courses.
exports.getMyGrades = async (req, res) => {
  const rows = await Enrollment.find({ student: req.user.studentId, status: { $in: ATTENDING } }).lean();
  const items = await hydrateEnrollments(rows);
  let pts = 0;
  let units = 0;
  for (const e of items) {
    if (POINTS[e.grade] !== undefined) {
      const u = e.units || 1;
      pts += POINTS[e.grade] * u;
      units += u;
    }
  }
  res.json({
    success: true,
    gpa: units ? Number((pts / units).toFixed(2)) : null,
    gradedCourses: items.filter((e) => POINTS[e.grade] !== undefined).length,
    courses: items.map((e) => ({
      enrollmentId: e._id, courseId: e.courseId, code: e.code, name: e.name,
      units: e.units, grade: e.grade, progress: e.progress,
    })),
  });
};

// Teacher: roster of a course with grade/progress
exports.getRoster = async (req, res) => {
  const course = await ownCourse(req, req.params.courseId);
  const rows = await Enrollment.find({ course: String(course._id), status: { $in: ATTENDING } }).lean();
  const students = await Student.find({ studentId: { $in: rows.map((r) => r.student) } })
    .select("studentId firstName lastName")
    .lean();
  const names = new Map(students.map((s) => [s.studentId, fullName(s)]));
  res.json({
    success: true,
    roster: rows
      .map((r) => ({
        enrollmentId: r._id, studentId: r.student, name: names.get(r.student) || r.student,
        grade: r.grade, progress: r.progress,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  });
};

exports.setGrade = async (req, res) => {
  requireId(req.params.id, "enrollment");
  const e = await Enrollment.findById(req.params.id);
  if (!e || !ATTENDING.includes(e.status)) throw fail(404, "Enrollment not found");
  await ownCourse(req, e.course);
  const update = {};
  if (req.body.grade !== undefined) {
    if (!GRADES.includes(req.body.grade)) throw fail(400, "Pick a valid grade");
    update.grade = req.body.grade;
  }
  if (req.body.progress !== undefined) {
    const p = Number(req.body.progress);
    if (!Number.isFinite(p) || p < 0 || p > 100) throw fail(400, "Progress must be between 0 and 100");
    update.progress = Math.round(p);
  }
  if (!Object.keys(update).length) throw fail(400, "Nothing to update");
  Object.assign(e, update);
  await e.save();
  res.json({ success: true, grade: e.grade, progress: e.progress });
};

/* ------------------------------- assignments ------------------------------- */
exports.listAssignments = async (req, res) => {
  const ids = await myCourseIds(req);
  const rows = await Assignment.find({ course: { $in: ids } }).sort({ dueDate: 1 }).limit(200).lean();
  const labels = await courseLabels([...new Set(rows.map((r) => String(r.course)))]);
  const aIds = rows.map((r) => r._id);
  const base = (a) => ({ ...a, courseCode: labels.get(String(a.course))?.code || "" });

  if (isStudent(req)) {
    const subs = await Submission.find({ assignment: { $in: aIds }, student: req.user.studentId }).lean();
    const byA = new Map(subs.map((s) => [String(s.assignment), s]));
    return res.json({
      success: true,
      assignments: rows.map((a) => ({ ...base(a), submission: byA.get(String(a._id)) || null })),
    });
  }
  const counts = await Submission.aggregate([
    { $match: { assignment: { $in: aIds } } },
    { $group: { _id: "$assignment", submitted: { $sum: 1 }, graded: { $sum: { $cond: [{ $ifNull: ["$gradedAt", false] }, 1, 0] } } } },
  ]);
  const byA = new Map(counts.map((c) => [String(c._id), c]));
  res.json({
    success: true,
    assignments: rows.map((a) => ({
      ...base(a),
      submitted: byA.get(String(a._id))?.submitted || 0,
      graded: byA.get(String(a._id))?.graded || 0,
    })),
  });
};

exports.createAssignment = async (req, res) => {
  const course = await ownCourse(req, req.body.courseId);
  const title = str(req.body.title, 160);
  const due = new Date(req.body.dueDate);
  if (!title) throw fail(400, "Title is required");
  if (Number.isNaN(due.getTime())) throw fail(400, "Enter a valid due date");
  const points = Number(req.body.points) || 100;
  if (points < 1 || points > 1000) throw fail(400, "Points must be between 1 and 1000");
  const doc = await Assignment.create({
    course: course._id, title, description: str(req.body.description, 4000),
    dueDate: due, points, createdBy: req.user.id,
  });
  res.status(201).json({ success: true, assignment: doc });
};

exports.deleteAssignment = async (req, res) => {
  requireId(req.params.id);
  const a = await Assignment.findById(req.params.id);
  if (!a) throw fail(404, "Assignment not found");
  await ownCourse(req, a.course);
  await Submission.deleteMany({ assignment: a._id });
  await a.deleteOne();
  res.json({ success: true });
};

exports.submitAssignment = async (req, res) => {
  requireId(req.params.id);
  const a = await Assignment.findById(req.params.id).lean();
  if (!a) throw fail(404, "Assignment not found");
  const ids = await myCourseIds(req);
  if (!ids.includes(String(a.course))) throw fail(403, "You are not enrolled in this course");
  const text = str(req.body.text, 8000);
  const link = req.body.link ? cleanUrl(req.body.link) : "";
  if (!text && !link) throw fail(400, "Write an answer or add a link");

  const existing = await Submission.findOne({ assignment: a._id, student: req.user.studentId });
  if (existing && existing.gradedAt) throw fail(409, "This submission has already been graded");
  if (new Date(a.dueDate) < new Date() && !existing) throw fail(400, "The deadline for this assignment has passed");

  const sub = await Submission.findOneAndUpdate(
    { assignment: a._id, student: req.user.studentId },
    { $set: { text, link } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
  res.status(existing ? 200 : 201).json({ success: true, submission: sub });
};

exports.listSubmissions = async (req, res) => {
  requireId(req.params.id);
  const a = await Assignment.findById(req.params.id).lean();
  if (!a) throw fail(404, "Assignment not found");
  await ownCourse(req, a.course);
  const subs = await Submission.find({ assignment: a._id }).sort({ createdAt: 1 }).lean();
  const students = await Student.find({ studentId: { $in: subs.map((s) => s.student) } })
    .select("studentId firstName lastName")
    .lean();
  const names = new Map(students.map((s) => [s.studentId, fullName(s)]));
  res.json({
    success: true,
    assignment: a,
    submissions: subs.map((s) => ({ ...s, studentName: names.get(s.student) || s.student })),
  });
};

exports.gradeSubmission = async (req, res) => {
  requireId(req.params.id);
  const sub = await Submission.findById(req.params.id);
  if (!sub) throw fail(404, "Submission not found");
  const a = await Assignment.findById(sub.assignment).lean();
  await ownCourse(req, a.course);
  const score = Number(req.body.score);
  if (!Number.isFinite(score) || score < 0 || score > a.points) {
    throw fail(400, `Score must be between 0 and ${a.points}`);
  }
  sub.score = score;
  sub.feedback = str(req.body.feedback, 2000);
  sub.gradedAt = new Date();
  await sub.save();
  res.json({ success: true, submission: sub });
};

/* ------------------------------- attendance -------------------------------- */
exports.getAttendance = async (req, res) => {
  const course = await ownCourse(req, req.params.courseId);
  const date = str(req.query.date, 10);
  if (!DATE_RE.test(date)) throw fail(400, "Date must be YYYY-MM-DD");
  const doc = await Attendance.findOne({ course: course._id, date }).lean();
  res.json({ success: true, date, taken: !!doc, records: doc ? doc.records : [] });
};

exports.saveAttendance = async (req, res) => {
  const course = await ownCourse(req, req.params.courseId);
  const date = str(req.body.date, 10);
  if (!DATE_RE.test(date) || Number.isNaN(Date.parse(date))) throw fail(400, "Date must be YYYY-MM-DD");
  const rows = await Enrollment.find({ course: String(course._id), status: { $in: ATTENDING } })
    .select("student")
    .lean();
  const enrolled = new Set(rows.map((r) => r.student));
  const records = (Array.isArray(req.body.records) ? req.body.records : [])
    .filter((r) => r && enrolled.has(r.student) && ["present", "absent", "late", "excused"].includes(r.status))
    .map((r) => ({ student: r.student, status: r.status }));
  if (!records.length) throw fail(400, "No valid attendance records");
  await Attendance.findOneAndUpdate(
    { course: course._id, date },
    { $set: { records, takenBy: req.user.id } },
    { upsert: true, setDefaultsOnInsert: true },
  );
  res.json({ success: true, saved: records.length });
};

// Per-student totals over all sessions of a course (teacher) or my own (student)
const summarise = (sessions, studentIds) => {
  const out = new Map(studentIds.map((id) => [id, { present: 0, late: 0, absent: 0, excused: 0 }]));
  for (const s of sessions)
    for (const r of s.records) if (out.has(r.student)) out.get(r.student)[r.status]++;
  return out;
};
const rate = (t) => {
  const total = t.present + t.late + t.absent + t.excused;
  return total ? Math.round(((t.present + t.late) / total) * 100) : null;
};

exports.attendanceSummary = async (req, res) => {
  const course = await ownCourse(req, req.params.courseId);
  const sessions = await Attendance.find({ course: course._id }).lean();
  const rows = await Enrollment.find({ course: String(course._id), status: { $in: ATTENDING } }).select("student").lean();
  const ids = rows.map((r) => r.student);
  const students = await Student.find({ studentId: { $in: ids } }).select("studentId firstName lastName").lean();
  const names = new Map(students.map((s) => [s.studentId, fullName(s)]));
  const totals = summarise(sessions, ids);
  res.json({
    success: true,
    sessions: sessions.length,
    students: ids
      .map((id) => ({ studentId: id, name: names.get(id) || id, ...totals.get(id), rate: rate(totals.get(id)) }))
      .sort((a, b) => (a.rate ?? 101) - (b.rate ?? 101)),
  });
};

exports.myAttendance = async (req, res) => {
  const ids = await myCourseIds(req);
  const sessions = await Attendance.find({ course: { $in: ids }, "records.student": req.user.studentId }).lean();
  const labels = await courseLabels(ids);
  const per = new Map(ids.map((id) => [id, { present: 0, late: 0, absent: 0, excused: 0 }]));
  for (const s of sessions) {
    const r = s.records.find((x) => x.student === req.user.studentId);
    if (r) per.get(String(s.course))[r.status]++;
  }
  res.json({
    success: true,
    courses: ids.map((id) => ({ courseId: id, ...labels.get(id), ...per.get(id), rate: rate(per.get(id)) })),
  });
};

/* ------------------------------- office hours ------------------------------ */
const hourView = (h, studentId) => ({
  _id: h._id, lecturer: h.lecturer, day: h.day, start: h.start, end: h.end,
  location: h.location, capacity: h.capacity, booked: h.bookings.length,
  mine: studentId ? h.bookings.find((b) => b.student === studentId) || null : undefined,
  bookings: studentId ? undefined : h.bookings,
});

exports.listOfficeHours = async (req, res) => {
  if (isTeacher(req)) {
    const rows = await OfficeHour.find({ lecturer: req.user.id }).lean();
    const order = (h) => DAYS.indexOf(h.day) * 10000 + Number(h.start.replace(":", ""));
    return res.json({ success: true, hours: rows.sort((a, b) => order(a) - order(b)).map((h) => hourView(h)) });
  }
  const ids = await myCourseIds(req);
  const courses = await Course.find({ _id: { $in: ids } }).select("lecturer").lean();
  const lecturers = [...new Set(courses.map((c) => String(c.lecturer)))];
  const [rows, staff] = await Promise.all([
    OfficeHour.find({ lecturer: { $in: lecturers } }).lean(),
    Staff.find({ _id: { $in: lecturers } }).select("firstName lastName").lean(),
  ]);
  const names = new Map(staff.map((s) => [String(s._id), fullName(s)]));
  res.json({
    success: true,
    hours: rows.map((h) => ({ ...hourView(h, req.user.studentId), lecturerName: names.get(String(h.lecturer)) || "" })),
  });
};

exports.createOfficeHour = async (req, res) => {
  const { day, start, end } = req.body;
  if (!DAYS.includes(day) || day === "Sunday") throw fail(400, "Pick a valid day");
  if (!TIME_RE.test(start) || !TIME_RE.test(end) || end <= start) throw fail(400, "Enter a valid time range");
  const capacity = Math.min(50, Math.max(1, Number(req.body.capacity) || 6));
  const doc = await OfficeHour.create({
    lecturer: req.user.id, day, start, end, capacity, location: str(req.body.location, 80) || "Office",
  });
  res.status(201).json({ success: true, hour: hourView(doc.toObject()) });
};

exports.deleteOfficeHour = async (req, res) => {
  requireId(req.params.id);
  const r = await OfficeHour.deleteOne({ _id: req.params.id, lecturer: req.user.id });
  if (!r.deletedCount) throw fail(404, "Slot not found");
  res.json({ success: true });
};

exports.bookOfficeHour = async (req, res) => {
  requireId(req.params.id);
  const slot = await OfficeHour.findById(req.params.id).lean();
  if (!slot) throw fail(404, "Slot not found");
  const ids = await myCourseIds(req);
  const taught = await Course.exists({ _id: { $in: ids }, lecturer: slot.lecturer });
  if (!taught) throw fail(403, "You can only book your own lecturers");
  // atomic: not already booked, and not full
  const updated = await OfficeHour.findOneAndUpdate(
    {
      _id: slot._id,
      "bookings.student": { $ne: req.user.studentId },
      $expr: { $lt: [{ $size: "$bookings" }, "$capacity"] },
    },
    { $push: { bookings: { student: req.user.studentId, studentName: userName(req), topic: str(req.body.topic, 200) } } },
    { new: true },
  );
  if (!updated) throw fail(409, "That slot is full or you already booked it");
  res.status(201).json({ success: true });
};

exports.cancelBooking = async (req, res) => {
  requireId(req.params.id);
  const filter = { _id: req.params.id };
  const student = isStudent(req) ? req.user.studentId : str(req.body.student || req.query.student, 40);
  if (isTeacher(req)) filter.lecturer = req.user.id;
  const r = await OfficeHour.updateOne(filter, { $pull: { bookings: { student } } });
  if (!r.modifiedCount) throw fail(404, "Booking not found");
  res.json({ success: true });
};

/* ------------------------------- announcements ----------------------------- */
exports.listAnnouncements = async (req, res) => {
  const me = isStudent(req) ? req.user.studentId : String(req.user.id);
  const ids = await myCourseIds(req);
  const filter = isTeacher(req)
    ? { $or: [{ audience: "teachers" }, { authorId: me }, { audience: "course", course: { $in: ids } }] }
    : { audience: "course", course: { $in: ids } };
  const rows = await Announcement.find(filter).sort({ createdAt: -1 }).limit(60).lean();
  const labels = await courseLabels([...new Set(rows.filter((r) => r.course).map((r) => String(r.course)))]);
  res.json({
    success: true,
    announcements: rows.map((a) => ({
      _id: a._id, title: a.title, body: a.body, audience: a.audience, priority: a.priority,
      from: a.authorName || a.authorRole, courseCode: a.course ? labels.get(String(a.course))?.code : "",
      createdAt: a.createdAt, read: a.readBy.includes(me), mine: a.authorId === me,
    })),
  });
};

exports.createAnnouncement = async (req, res) => {
  const title = str(req.body.title, 160);
  const body = str(req.body.body, 4000);
  if (!title || !body) throw fail(400, "Title and message are required");
  const priority = ["low", "medium", "high"].includes(req.body.priority) ? req.body.priority : "medium";
  let audience = "teachers";
  let course;
  if (isTeacher(req)) {
    // lecturers can only write to their own course
    course = (await ownCourse(req, req.body.courseId))._id;
    audience = "course";
  } else if (req.body.audience === "course") {
    requireId(req.body.courseId, "course");
    if (!(await Course.exists({ _id: req.body.courseId }))) throw fail(404, "Course not found");
    audience = "course";
    course = req.body.courseId;
  }
  const doc = await Announcement.create({
    title, body, audience, course, priority,
    authorId: String(req.user.id), authorName: userName(req), authorRole: req.user.role,
  });
  res.status(201).json({ success: true, announcement: doc });
};

exports.markAnnouncementRead = async (req, res) => {
  requireId(req.params.id);
  const me = isStudent(req) ? req.user.studentId : String(req.user.id);
  await Announcement.updateOne({ _id: req.params.id }, { $addToSet: { readBy: me } });
  res.json({ success: true });
};

exports.deleteAnnouncement = async (req, res) => {
  requireId(req.params.id);
  const filter = { _id: req.params.id };
  if (isTeacher(req)) filter.authorId = String(req.user.id);
  const r = await Announcement.deleteOne(filter);
  if (!r.deletedCount) throw fail(404, "Announcement not found");
  res.json({ success: true });
};

/* --------------------------------- community ------------------------------- */
exports.listPosts = async (req, res) => {
  const ids = await myCourseIds(req);
  let match = ids;
  if (req.query.courseId) {
    await accessCourse(req, req.query.courseId);
    match = [String(req.query.courseId)];
  }
  const rows = await Post.find({ course: { $in: match } }).sort({ lastActivity: -1 }).limit(50).lean();
  const labels = await courseLabels([...new Set(rows.map((r) => String(r.course)))]);
  res.json({
    success: true,
    posts: rows.map((p) => ({ ...p, courseCode: labels.get(String(p.course))?.code || "" })),
  });
};

exports.createPost = async (req, res) => {
  const course = await accessCourse(req, req.body.courseId);
  const title = str(req.body.title, 160);
  const body = str(req.body.body, 4000);
  if (!title || !body) throw fail(400, "Title and message are required");
  const doc = await Post.create({
    course: course._id, title, body,
    authorId: isStudent(req) ? req.user.studentId : String(req.user.id),
    authorName: userName(req), authorRole: req.user.role,
  });
  res.status(201).json({ success: true, post: doc });
};

exports.replyToPost = async (req, res) => {
  requireId(req.params.id);
  const post = await Post.findById(req.params.id).select("course").lean();
  if (!post) throw fail(404, "Discussion not found");
  await accessCourse(req, post.course);
  const body = str(req.body.body, 2000);
  if (!body) throw fail(400, "Write a reply first");
  const updated = await Post.findByIdAndUpdate(
    req.params.id,
    {
      $push: { replies: { authorId: isStudent(req) ? req.user.studentId : String(req.user.id), authorName: userName(req), authorRole: req.user.role, body } },
      $set: { lastActivity: new Date() },
    },
    { new: true },
  ).lean();
  res.status(201).json({ success: true, post: updated });
};

exports.deletePost = async (req, res) => {
  requireId(req.params.id);
  const post = await Post.findById(req.params.id);
  if (!post) throw fail(404, "Discussion not found");
  const me = isStudent(req) ? req.user.studentId : String(req.user.id);
  const mayModerate = isTeacher(req) && (await Course.exists({ _id: post.course, lecturer: req.user.id }));
  if (post.authorId !== me && !mayModerate) throw fail(403, "You can only delete your own discussions");
  await post.deleteOne();
  res.json({ success: true });
};

/* ------------------------------------ fees --------------------------------- */
const feeView = (f) => ({
  _id: f._id, item: f.item, amount: f.amount, paid: f.paid, balance: Math.max(0, f.amount - f.paid),
  dueDate: f.dueDate, payments: f.payments || [],
});
const feeTotals = (fees) => ({
  total: fees.reduce((s, f) => s + f.amount, 0),
  paid: fees.reduce((s, f) => s + f.paid, 0),
  balance: fees.reduce((s, f) => s + Math.max(0, f.amount - f.paid), 0),
  nextDue: fees.filter((f) => f.amount > f.paid && f.dueDate).map((f) => f.dueDate).sort((a, b) => a - b)[0] || null,
});

exports.getFees = async (req, res) => {
  const studentId = isStudent(req) ? req.user.studentId : str(req.query.studentId, 40);
  if (!studentId) throw fail(400, "studentId is required");
  const fees = await Fee.find({ student: studentId }).sort({ createdAt: 1 }).lean();
  res.json({ success: true, studentId, fees: fees.map(feeView), ...feeTotals(fees) });
};

exports.addFee = async (req, res) => {
  const studentId = str(req.body.studentId, 40);
  if (!(await Student.exists({ studentId }))) throw fail(404, "Student not found");
  const item = str(req.body.item, 120);
  const amount = Number(req.body.amount);
  if (!item) throw fail(400, "Describe the charge");
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9) throw fail(400, "Enter a valid amount");
  const dueDate = req.body.dueDate ? new Date(req.body.dueDate) : undefined;
  if (dueDate && Number.isNaN(dueDate.getTime())) throw fail(400, "Enter a valid due date");
  const fee = await Fee.create({ student: studentId, item, amount, dueDate });
  res.status(201).json({ success: true, fee: feeView(fee.toObject()) });
};

exports.recordPayment = async (req, res) => {
  requireId(req.params.id);
  const amount = Number(req.body.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw fail(400, "Enter a valid amount");
  // atomic cap: never record more than what is still owed
  const fee = await Fee.findOneAndUpdate(
    { _id: req.params.id, $expr: { $lte: [{ $add: ["$paid", amount] }, "$amount"] } },
    { $inc: { paid: amount }, $push: { payments: { amount, note: str(req.body.note, 120), by: userName(req) } } },
    { new: true },
  ).lean();
  if (!fee) throw fail(400, "That payment is more than the outstanding balance");
  res.json({ success: true, fee: feeView(fee) });
};

exports.deleteFee = async (req, res) => {
  requireId(req.params.id);
  const r = await Fee.deleteOne({ _id: req.params.id, paid: 0 });
  if (!r.deletedCount) throw fail(409, "Charges that already have payments cannot be deleted");
  res.json({ success: true });
};

