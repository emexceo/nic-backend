const express = require("express");
const router = express.Router();
const {
  loginTeacher,
  changePassword,
  getMyCourses,
  createStaff,
  getAllStaff,
  updateStaff,
  updateStaffStatus,
} = require("../controllers/teacher");
const { teacherDashboard } = require("../controllers/dashboard");
const authenticate = require("../config/auth");
const { requireRole } = require("../config/auth");
const { loginLimiter } = require("../config/limiters");

const hr = requireRole("HROfficer");

router.post("/login", loginLimiter, loginTeacher);

// signed-in lecturer
router.get("/me/courses", authenticate, requireRole("teacher"), getMyCourses);
router.get("/me/dashboard", authenticate, requireRole("teacher"), teacherDashboard);
router.post("/change-password", authenticate, requireRole("teacher"), changePassword);

// HR officer (SuperAdmin is always allowed)
router.get("/", authenticate, hr, getAllStaff);
router.post("/", authenticate, hr, createStaff);
router.put("/:id", authenticate, hr, updateStaff);
router.put("/:id/status", authenticate, hr, updateStaffStatus);

module.exports = router;
