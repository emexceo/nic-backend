const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const isObjectId = (v) => typeof v === "string" && /^[a-f\d]{24}$/i.test(v);

// Wraps an async express handler so rejected promises become 500 responses
// instead of unhandled rejections.
const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

// Strips keys that allow Mongo operator injection ($gt, $ne, dotted paths)
const sanitize = (obj) => {
  if (Array.isArray(obj)) return obj.map(sanitize);
  if (obj && typeof obj === "object") {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (k.startsWith("$") || k.includes(".")) continue;
      out[k] = sanitize(v);
    }
    return out;
  }
  return obj;
};

const str = (v, max = 200) =>
  typeof v === "string" ? v.trim().slice(0, max) : "";

const pick = (obj, keys) => {
  const out = {};
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
  return out;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const normEmail = (v) => str(v, 254).toLowerCase();
const isEmail = (v) => EMAIL_RE.test(v) && v.length <= 254;

// Turns Mongoose validation / duplicate-key errors into a readable 4xx message.
// Returns null for anything else so the caller can fall through to a 500.
const friendlyDbError = (err) => {
  if (!err) return null;
  if (err.code === 11000) {
    const field = Object.keys(err.keyPattern || err.keyValue || {})[0] || "value";
    return { status: 409, message: `That ${field} is already in use.` };
  }
  if (err.name === "ValidationError") {
    const first = Object.values(err.errors || {})[0];
    return { status: 400, message: first ? first.message : "Invalid data" };
  }
  if (err.name === "CastError") {
    return { status: 400, message: `Invalid ${err.path || "value"}` };
  }
  return null;
};

module.exports = {
  escapeHtml,
  escapeRegex,
  isObjectId,
  wrap,
  sanitize,
  str,
  pick,
  normEmail,
  isEmail,
  friendlyDbError,
};
