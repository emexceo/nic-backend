const express = require("express");
const router = express.Router();
const { loginStudent, changePassword } = require("../controllers/student");
const authenticate = require("../config/auth");
const { loginLimiter } = require("../config/limiters");

router.post("/login", loginLimiter, loginStudent);
router.post("/change-password", authenticate, changePassword);

module.exports = router;
