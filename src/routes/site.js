const express = require("express");
const router = express.Router();
const authenticate = require("../config/auth");
const { requireRole } = require("../config/auth");
const { wrap } = require("../utils/helpers");
const c = require("../controllers/site");

router.get("/", wrap(c.getSite));
router.put("/:key", authenticate, requireRole("SuperAdmin"), wrap(c.updateSite));

module.exports = router;
