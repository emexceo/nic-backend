const express = require("express");
const router = express.Router();
const a = require("../controllers/academics");
const authenticate = require("../config/auth");
const { requireRole } = require("../config/auth");
const { wrap } = require("../utils/helpers");

const student = requireRole("student");
const teacher = requireRole("teacher");
const member = requireRole("student", "teacher");
const bursar = requireRole("RegistrarOfficer"); // SuperAdmin passes automatically
const announcer = requireRole("teacher", "RegistrarOfficer", "HROfficer");

router.use(authenticate);

// Materials
router.get("/materials", member, wrap(a.listMaterials));
router.post("/materials", teacher, wrap(a.addMaterial));
router.delete("/materials/:id", teacher, wrap(a.deleteMaterial));

// Schedule
router.get("/schedule", member, wrap(a.getSchedule));
router.put("/courses/:courseId/schedule", teacher, wrap(a.setSchedule));

// Grades
router.get("/grades", student, wrap(a.getMyGrades));
router.get("/courses/:courseId/roster", teacher, wrap(a.getRoster));
router.put("/enrollments/:id/grade", teacher, wrap(a.setGrade));

// Assignments
router.get("/assignments", member, wrap(a.listAssignments));
router.post("/assignments", teacher, wrap(a.createAssignment));
router.delete("/assignments/:id", teacher, wrap(a.deleteAssignment));
router.post("/assignments/:id/submit", student, wrap(a.submitAssignment));
router.get("/assignments/:id/submissions", teacher, wrap(a.listSubmissions));
router.put("/submissions/:id/grade", teacher, wrap(a.gradeSubmission));

// Attendance
router.get("/courses/:courseId/attendance", teacher, wrap(a.getAttendance));
router.post("/courses/:courseId/attendance", teacher, wrap(a.saveAttendance));
router.get("/courses/:courseId/attendance/summary", teacher, wrap(a.attendanceSummary));
router.get("/my-attendance", student, wrap(a.myAttendance));

// Office hours
router.get("/office-hours", member, wrap(a.listOfficeHours));
router.post("/office-hours", teacher, wrap(a.createOfficeHour));
router.delete("/office-hours/:id", teacher, wrap(a.deleteOfficeHour));
router.post("/office-hours/:id/book", student, wrap(a.bookOfficeHour));
router.delete("/office-hours/:id/book", member, wrap(a.cancelBooking));

// Announcements / communications
router.get("/announcements", member, wrap(a.listAnnouncements));
router.post("/announcements", announcer, wrap(a.createAnnouncement));
router.post("/announcements/:id/read", member, wrap(a.markAnnouncementRead));
router.delete("/announcements/:id", announcer, wrap(a.deleteAnnouncement));

// Community
router.get("/posts", member, wrap(a.listPosts));
router.post("/posts", member, wrap(a.createPost));
router.post("/posts/:id/replies", member, wrap(a.replyToPost));
router.delete("/posts/:id", member, wrap(a.deletePost));

// Fees (students read their own; registrar manages)
router.get("/fees", requireRole("student", "RegistrarOfficer"), wrap(a.getFees));
router.post("/fees", bursar, wrap(a.addFee));
router.post("/fees/:id/payments", bursar, wrap(a.recordPayment));
router.delete("/fees/:id", bursar, wrap(a.deleteFee));

module.exports = router;
