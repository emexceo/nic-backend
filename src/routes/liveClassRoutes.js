const express = require("express");
const router = express.Router();
const authenticate = require("../config/auth");
const { requireRole } = require("../config/auth");
const { TURN_URLS, TURN_USERNAME, TURN_CREDENTIAL } = require("../config/env");
const Enrollment = require("../model/Entollment");
const Course = require("../model/Courses");
const { isObjectId } = require("../utils/helpers");
const live = require("../sockets/liveClass");

// All endpoints here are for teachers and students only
router.use(authenticate, requireRole("teacher", "student"));

// Sessions live in memory, owned by the socket layer (single instance).
const sessions = () => live.sessions;

// Which courses may this user see live status for?
const allowedCourseIds = async (user) => {
  if (user.role === "teacher") {
    const rows = await Course.find({ lecturer: user.id }).select("_id").lean();
    return new Set(rows.map((c) => String(c._id)));
  }
  const rows = await Enrollment.find({
    student: user.studentId,
    status: { $in: ["approved", "enrolled"] },
  })
    .select("course")
    .lean();
  return new Set(rows.map((r) => String(r.course)));
};

// STUN + optional TURN. TURN credentials stay in server config.
router.get("/ice-config", (req, res) => {
  const iceServers = [
    { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
  ];
  if (TURN_URLS.length && TURN_USERNAME && TURN_CREDENTIAL) {
    iceServers.push({ urls: TURN_URLS, username: TURN_USERNAME, credential: TURN_CREDENTIAL });
  }
  res.set("Cache-Control", "no-store");
  res.json({ iceServers });
});

// Live classes the user is allowed to see
router.get("/active", async (req, res) => {
  const allowed = await allowedCourseIds(req.user);
  const list = Array.from(sessions().values())
    .filter((s) => s.isActive && allowed.has(s.courseId))
    .map(live.publicSession);
  res.json({ sessions: list });
});

// Is this course live right now? (students: only for courses they are enrolled in)
router.get("/course/:courseId/active", async (req, res) => {
  const { courseId } = req.params;
  if (!isObjectId(courseId)) return res.status(400).json({ message: "Invalid course" });

  const allowed = await allowedCourseIds(req.user);
  if (!allowed.has(courseId)) {
    return res.status(403).json({ message: "You are not enrolled in this course" });
  }

  const s = live.findActiveSessionForCourse(courseId);
  if (!s) return res.json({ isLive: false });
  res.json({ isLive: true, ...live.publicSession(s) });
});

module.exports = router;
