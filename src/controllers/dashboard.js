const Staff = require("../model/Staff");
const Course = require("../model/Courses");
const Enrollment = require("../model/Entollment");
const Student = require("../model/Student");
const {
  Assignment, Submission, Attendance, OfficeHour, Announcement,
} = require("../model/Academics");
const { fullName } = require("../utils/serializers");

const ATTENDING = ["approved", "enrolled"];
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const DAY_MS = 24 * 60 * 60 * 1000;

// Day name for "today". The browser may send its own (the lecturer's time
// zone), otherwise the server's.
const dayName = (q) =>
  DAYS.includes(q) ? q : DAYS[(new Date().getDay() + 6) % 7];

/**
 * Everything the lecturer dashboard shows, in one round trip.
 * GET /staff/me/dashboard?day=Monday
 */
exports.teacherDashboard = async (req, res) => {
  const me = String(req.user.id);
  const [staff, courses] = await Promise.all([
    Staff.findById(me)
      .select("firstName lastName email department position specialization degree employeeType lastLogin")
      .lean(),
    Course.find({ lecturer: me }).sort({ code: 1 }).lean(),
  ]);
  const courseIds = courses.map((c) => String(c._id));
  const today = dayName(req.query.day);
  const monthAgo = new Date(Date.now() - 30 * DAY_MS);

  const [
    studentIds, newEnrollments, ungradedEnrollments, assignments,
    sessions, officeHours, announcements, pendingRequests,
  ] = await Promise.all([
    Enrollment.distinct("student", { course: { $in: courseIds }, status: { $in: ATTENDING } }),
    Enrollment.countDocuments({ course: { $in: courseIds }, status: { $in: ATTENDING }, createdAt: { $gte: monthAgo } }),
    Enrollment.countDocuments({ course: { $in: courseIds }, status: { $in: ATTENDING }, grade: "In Progress" }),
    Assignment.find({ course: { $in: courseIds } }).sort({ dueDate: 1 }).lean(),
    Attendance.find({ course: { $in: courseIds } }).select("course records").lean(),
    OfficeHour.find({ lecturer: me }).lean(),
    Announcement.find({
      $or: [{ audience: "teachers" }, { authorId: me }, { audience: "course", course: { $in: courseIds } }],
    })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean(),
    Enrollment.countDocuments({ course: { $in: courseIds }, status: "pending" }),
  ]);

  /* ---- assignments: submissions waiting for a grade, upcoming deadlines ---- */
  const aIds = assignments.map((a) => a._id);
  const counts = aIds.length
    ? await Submission.aggregate([
        { $match: { assignment: { $in: aIds } } },
        {
          $group: {
            _id: "$assignment",
            submitted: { $sum: 1 },
            graded: { $sum: { $cond: [{ $ifNull: ["$gradedAt", false] }, 1, 0] } },
          },
        },
      ])
    : [];
  const byA = new Map(counts.map((c) => [String(c._id), c]));
  const codeOf = new Map(courses.map((c) => [String(c._id), c.code]));
  const withCounts = assignments.map((a) => {
    const c = byA.get(String(a._id));
    return {
      _id: a._id,
      title: a.title,
      courseId: String(a.course),
      courseCode: codeOf.get(String(a.course)) || "",
      dueDate: a.dueDate,
      submitted: c ? c.submitted : 0,
      graded: c ? c.graded : 0,
    };
  });
  const pendingGrading = withCounts.filter((a) => a.submitted > a.graded);
  const pendingSubmissions = pendingGrading.reduce((n, a) => n + (a.submitted - a.graded), 0);
  const now = Date.now();
  const upcoming = withCounts.filter((a) => new Date(a.dueDate).getTime() > now).slice(0, 5);

  /* ------------------------ attendance concerns (< 75%) ------------------------ */
  const totals = new Map(); // `${courseId}|${studentId}` -> {attended, total, absent}
  for (const s of sessions) {
    for (const r of s.records) {
      const key = `${s.course}|${r.student}`;
      const t = totals.get(key) || { attended: 0, total: 0, absent: 0 };
      t.total += 1;
      if (r.status === "present" || r.status === "late") t.attended += 1;
      if (r.status === "absent") t.absent += 1;
      totals.set(key, t);
    }
  }
  const flagged = [];
  for (const [key, t] of totals) {
    const rate = Math.round((t.attended / t.total) * 100);
    if (rate < 75) {
      const [courseId, studentId] = key.split("|");
      flagged.push({ courseId, courseCode: codeOf.get(courseId) || "", studentId, absent: t.absent, rate });
    }
  }
  flagged.sort((a, b) => a.rate - b.rate);
  const flaggedTop = flagged.slice(0, 8);
  const names = flaggedTop.length
    ? await Student.find({ studentId: { $in: flaggedTop.map((f) => f.studentId) } })
        .select("studentId firstName lastName")
        .lean()
    : [];
  const nameOf = new Map(names.map((s) => [s.studentId, fullName(s)]));
  const alerts = flaggedTop.map((f) => ({ ...f, name: nameOf.get(f.studentId) || f.studentId }));

  /* ------------------------------ today's timetable ---------------------------- */
  const todayItems = [
    ...courses.flatMap((c) =>
      (c.schedule || [])
        .filter((s) => s.day === today)
        .map((s) => ({
          kind: "class", start: s.start, end: s.end, room: s.room || "", type: s.type || "Lecture",
          courseId: String(c._id), code: c.code, title: c.title,
        })),
    ),
    ...officeHours
      .filter((h) => h.day === today)
      .map((h) => ({
        kind: "office-hours", start: h.start, end: h.end, room: h.location || "",
        booked: h.bookings.length, capacity: h.capacity,
      })),
  ].sort((a, b) => String(a.start).localeCompare(String(b.start)));

  /* ------------------------------- announcements ------------------------------- */
  const unread = announcements.filter(
    (a) => a.authorId !== me && !(a.readBy || []).includes(me),
  );

  res.json({
    success: true,
    teacher: staff && {
      id: String(staff._id),
      name: fullName(staff),
      firstName: staff.firstName,
      lastName: staff.lastName,
      email: staff.email,
      department: staff.department || "",
      position: staff.position || "",
      specialization: staff.specialization || "",
      degree: staff.degree || "",
      lastLogin: staff.lastLogin || null,
    },
    stats: {
      totalStudents: studentIds.length,
      newEnrollments30d: newEnrollments,
      activeCourses: courses.length,
      pendingSubmissions,
      assignmentsToGrade: pendingGrading.length,
      ungradedStudents: ungradedEnrollments,
      pendingEnrollmentRequests: pendingRequests,
      unreadAnnouncements: unread.length,
      attendanceConcerns: flagged.length,
      officeHourBookings: officeHours.reduce((n, h) => n + h.bookings.length, 0),
    },
    day: today,
    today: todayItems,
    pendingGrading: pendingGrading.slice(0, 6),
    upcomingDeadlines: upcoming,
    alerts,
    announcements: announcements.slice(0, 5).map((a) => ({
      _id: a._id,
      title: a.title,
      body: a.body,
      priority: a.priority,
      authorName: a.authorName,
      mine: a.authorId === me,
      read: a.authorId === me || (a.readBy || []).includes(me),
      createdAt: a.createdAt,
    })),
  });
};
