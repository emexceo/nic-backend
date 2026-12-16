const express = require("express");
const router = express.Router();
const { createAdmin, loginAdmin, changePassword } = require("../controllers/admin");
const authenticate = require("../config/auth");
const { loginLimiter } = require("../config/limiters");

router.post("/login", loginLimiter, loginAdmin);
router.post("/create", authenticate, createAdmin);
router.post("/change-password", loginLimiter, authenticate, changePassword);

module.exports = router;
