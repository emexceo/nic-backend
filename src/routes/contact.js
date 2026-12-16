const express = require("express");
const router = express.Router();
const authenticate = require("../config/auth");
const { requireRole } = require("../config/auth");
const { contactLimiter } = require("../config/limiters");
const { wrap, isObjectId } = require("../utils/helpers");
const c = require("../controllers/contact");

router.post("/", contactLimiter, wrap(c.submit));
router.get("/", authenticate, requireRole("AdmissionOfficer"), wrap(c.list));
router.put(
  "/:id/handled",
  authenticate,
  requireRole("AdmissionOfficer"),
  (req, res, next) => (isObjectId(req.params.id) ? next() : res.status(400).json({ message: "Invalid id" })),
  wrap(c.markHandled),
);

module.exports = router;
