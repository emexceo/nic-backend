const express = require("express");
const router = express.Router();
const {
  apply,
  verifyEmail,
  resendVerification,
  GetApplicant,
  confirmAdmission,
  rejectApplicant,
  reviewAdmission,
  getStats,
  markVerified,
  resendCredentials,
} = require("../controllers/applicant");
const authenticate = require("../config/auth");
const { requireRole } = require("../config/auth");
const { applyLimiter } = require("../config/limiters");

const officer = requireRole("AdmissionOfficer");

// public
router.post("/apply", applyLimiter, apply);
router.post("/resend-verification", applyLimiter, resendVerification);
router.get("/verify-email/:token", verifyEmail);

// admissions officer
router.get("/", authenticate, officer, GetApplicant);
router.get("/stats", authenticate, officer, getStats);
router.post("/verify/:applicantId", authenticate, officer, markVerified);
router.post("/resend-credentials/:applicantId", authenticate, officer, resendCredentials);
router.post("/review-admission/:applicantId", authenticate, officer, reviewAdmission);
router.post("/confirm-admission/:applicantId", authenticate, officer, confirmAdmission);
router.put("/reject-admission/:applicantId", authenticate, officer, rejectApplicant);

module.exports = router;
