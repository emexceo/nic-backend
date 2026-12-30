require("dotenv").config();

const missing = ["JWT_SECRET", "MONGO_URI"].filter((k) => !process.env[k]);
if (missing.length) {
  console.error(
    `Missing required environment variables: ${missing.join(", ")}. ` +
      "Copy .env.example to .env and fill them in.",
  );
  process.exit(1);
}

if (process.env.JWT_SECRET.length < 24) {
  console.error("JWT_SECRET must be at least 24 characters long.");
  process.exit(1);
}

const list = (v) =>
  (v || "")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);

const isProd = process.env.NODE_ENV === "production";

// Ignore template values such as "https://your-api.up.railway.app" that were
// copied from .env.example and never replaced; they would put dead links in
// verification emails.
const realUrl = (v) => {
  const u = (v || "").trim().replace(/\/+$/, "");
  return !u || /your-|example\.(com|org)|changeme|<.*>/i.test(u) ? "" : u;
};

module.exports = {
  isProd,
  PORT: Number(process.env.PORT) || 4000,
  MONGO_URI: process.env.MONGO_URI,
  JWT_SECRET: process.env.JWT_SECRET,
  // Staff/admin sessions are shorter-lived than student sessions.
  ADMIN_TOKEN_TTL: process.env.ADMIN_TOKEN_TTL || "12h",
  USER_TOKEN_TTL: process.env.USER_TOKEN_TTL || "7d",
  // Comma separated list of allowed browser origins, e.g. https://app.example.com
  CLIENT_ORIGINS: list(process.env.CLIENT_ORIGIN) || "*",
  CLIENT_URL: list(process.env.CLIENT_ORIGIN)[0] || "http://localhost:5173",
  API_PUBLIC_URL: realUrl(process.env.API_PUBLIC_URL),
  EMAIL_USER: process.env.EMAIL_USER,
  EMAIL_PASS: process.env.EMAIL_PASS,
  // Optional TURN relay so video works behind strict NATs / corporate firewalls.
  TURN_URLS: list(process.env.TURN_URLS),
  TURN_USERNAME: process.env.TURN_USERNAME,
  TURN_CREDENTIAL: process.env.TURN_CREDENTIAL,
  LIVE_MAX_STUDENTS: Number(process.env.LIVE_MAX_STUDENTS) || 60,
};
