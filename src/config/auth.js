const jwt = require("jsonwebtoken");
const {
  JWT_SECRET,
  ADMIN_TOKEN_TTL,
  USER_TOKEN_TTL,
} = require("./env");

const ADMIN_ROLES = [
  "SuperAdmin",
  "AdmissionOfficer",
  "HROfficer",
  "RegistrarOfficer",
];

/** Signs a session token. Admin tokens live shorter than student/teacher ones. */
const signToken = (payload) =>
  jwt.sign(payload, JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: payload.type === "admin" ? ADMIN_TOKEN_TTL : USER_TOKEN_TTL,
  });

const verifyToken = (token) =>
  jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] });

// Looks the token's owner up so that suspended / deactivated accounts and
// tokens issued before a password change stop working immediately, and so
// role changes take effect without waiting for the token to expire.
// (Models are required lazily: they need the database, auth.js must not.)
const loadAccount = async (u) => {
  if (u.type === "admin") {
    return require("../model/Admin").findById(u.id).select("status role passwordChangedAt").lean();
  }
  if (u.role === "teacher") {
    return require("../model/Staff").findById(u.id).select("status isActive passwordChangedAt").lean();
  }
  if (u.role === "student") {
    return require("../model/Student").findOne({ studentId: u.studentId }).select("status passwordChangedAt").lean();
  }
  return null;
};

const blocked = (u, acct) =>
  u.type === "admin"
    ? acct.status !== "Active"
    : u.role === "teacher"
      ? acct.status === "terminated" || acct.isActive === false
      : acct.status === "inactive";

/**
 * Checks a verified token against the database. Returns null when the session
 * is fine, otherwise { status, message }. Used by HTTP routes and live-class sockets.
 */
const sessionProblem = async (user) => {
  const acct = await loadAccount(user);
  if (!acct) return { status: 401, message: "Invalid token" };
  if (blocked(user, acct)) return { status: 403, message: "This account is no longer active." };
  if (acct.passwordChangedAt && user.iat * 1000 < new Date(acct.passwordChangedAt).getTime() - 1000) {
    return { status: 401, message: "Your password was changed. Please sign in again." };
  }
  if (user.type === "admin") user.dbRole = acct.role;
  return null;
};

/** Express middleware: requires a valid `Authorization: Bearer <jwt>` header. */
const authenticate = async (req, res, next) => {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Access denied. Please sign in." });
  }
  let user;
  try {
    user = verifyToken(header.slice(7));
  } catch (err) {
    const expired = err && err.name === "TokenExpiredError";
    return res.status(401).json({
      message: expired
        ? "Your session has expired. Please sign in again."
        : "Invalid token",
    });
  }
  try {
    const problem = await sessionProblem(user);
    if (problem) return res.status(problem.status).json({ message: problem.message });
    if (user.type === "admin") user.role = user.dbRole; // DB is the source of truth
    delete user.dbRole;
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
};

/**
 * Express middleware factory: only lets the listed roles through.
 * SuperAdmin is always allowed on admin-only routes.
 */
const requireRole =
  (...roles) =>
  (req, res, next) => {
    const role = req.user && req.user.role;
    const allowed =
      roles.includes(role) ||
      (role === "SuperAdmin" && roles.some((r) => ADMIN_ROLES.includes(r)));
    if (!allowed) {
      return res
        .status(403)
        .json({ message: "You do not have permission to do this." });
    }
    next();
  };

module.exports = authenticate;
module.exports.authenticate = authenticate;
module.exports.requireRole = requireRole;
module.exports.signToken = signToken;
module.exports.verifyToken = verifyToken;
module.exports.sessionProblem = sessionProblem;
module.exports.ADMIN_ROLES = ADMIN_ROLES;
