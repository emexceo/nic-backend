const express = require("express");
const router = express.Router();
const {
  getDashboardStats,
  getLecturers,
  addCourse,
  updateCourse,
  deleteCourse,
  addStudent,
  updateStudent,
  deleteStudent,
  addRegistration,
  setRegistrationStatus,
} = require("../controllers/registrar");
const {
  fetchCourses,
  enrollStudent,
  getStudentEnrolledCourses,
} = require("../controllers/courses");
const authenticate = require("../config/auth");
const { requireRole } = require("../config/auth");

const registrar = requireRole("RegistrarOfficer");
const anyMember = requireRole("student", "teacher", "RegistrarOfficer");

router.use(authenticate);

// catalogue: students (to register), lecturers and the registrar
router.get("/courses", anyMember, fetchCourses);

// student self-service (own data only; enforced in the controller)
router.post("/course/enroll", requireRole("student", "RegistrarOfficer"), enrollStudent);
router.get("/student/:id", requireRole("student", "RegistrarOfficer"), getStudentEnrolledCourses);

// registrar console
router.get("/", registrar, getDashboardStats);
router.get("/lecturers", registrar, getLecturers);
router.post("/course", registrar, addCourse);
router.put("/course/:id", registrar, updateCourse);
router.delete("/course/:id", registrar, deleteCourse);
router.post("/student", registrar, addStudent);
router.put("/student/:id", registrar, updateStudent);
router.delete("/student/:id", registrar, deleteStudent);
router.post("/registration", registrar, addRegistration);
router.put("/registration/:id/status", registrar, setRegistrationStatus);

module.exports = router;
