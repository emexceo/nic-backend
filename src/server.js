const env = require("./config/env"); // loads .env and validates it first
const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const compression = require("compression");
const http = require("http");
const { Server } = require("socket.io");
const mongoose = require("mongoose");

const connectDB = require("./model/connect");
const { createSuperAdmin } = require("./controllers/admin");
const { ensureSiteContent } = require("./controllers/site");
const { apiLimiter } = require("./config/limiters");
const { sanitize, friendlyDbError } = require("./utils/helpers");
const registerLiveClass = require("./sockets/liveClass");

const app = express();
const httpServer = http.createServer(app);

// Railway / Render / Vercel sit behind a proxy: needed for correct client IPs
// (rate limiting) and for req.protocol in generated links.
app.set("trust proxy", 1);
app.disable("x-powered-by");

/* --------------------------------- CORS ---------------------------------- */
// CLIENT_ORIGIN is a comma separated allow-list. Localhost is also accepted
// outside production so `npm run dev` just works.
const DEV_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173", "https://nicmauricecolleges.com"];
const allowedOrigins = [...env.CLIENT_ORIGINS, ...(env.isProd ? [] : DEV_ORIGINS)];

if (!env.CLIENT_ORIGINS.length) {
  console.warn(
    "CLIENT_ORIGIN is not set: accepting requests from any origin. Set it to your frontend URL in production.",
  );
}

const originAllowed = (origin) =>
  !origin || // same-origin / curl / server-to-server
  !env.CLIENT_ORIGINS.length ||
  allowedOrigins.includes(origin.replace(/\/+$/, ""));

const corsOptions = {
  origin: (origin, cb) => cb(null, originAllowed(origin)),
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  maxAge: 86400,
};

/* ------------------------------- Socket.IO -------------------------------- */
const io = new Server(httpServer, {
  cors: { origin: (origin, cb) => cb(null, originAllowed(origin)) },
  // teacher can share files up to 2 MB in chat; the default 1 MB limit would
  // silently disconnect the socket
  maxHttpBufferSize: 3 * 1024 * 1024,
  pingInterval: 20000,
  pingTimeout: 25000,
});
registerLiveClass(io);

/* ------------------------------ HTTP middleware --------------------------- */
app.use(helmet());
app.use(cors({
  origin: "*",
    credentials: false,
}));
app.use(compression());
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: false, limit: "100kb" }));
// strip $-operators / dotted keys from bodies (NoSQL injection)
app.use((req, res, next) => {
  if (req.body && typeof req.body === "object") req.body = sanitize(req.body);
  next();
});

app.get("/health", (req, res) =>
  res.json({
    status: "ok",
    db: mongoose.connection.readyState === 1 ? "up" : "down",
    uptime: Math.round(process.uptime()),
  }),
);

app.use(apiLimiter);

/* --------------------------------- Routes -------------------------------- */
app.use("/admin", require("./routes/admin"));
app.use("/applicant", require("./routes/applicant"));
app.use("/student", require("./routes/student"));
app.use("/staff", require("./routes/teacher"));
app.use("/registrar", require("./routes/registrar"));
app.use("/api/live", require("./routes/liveClassRoutes"));
app.use("/academics", require("./routes/academics"));
app.use("/site", require("./routes/site"));
app.use("/contact", require("./routes/contact"));

app.use((req, res) => res.status(404).json({ message: "Not found" }));

// Express 5 forwards rejected promises from async handlers here
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err && err.type === "entity.too.large") {
    return res.status(413).json({ message: "Request is too large" });
  }
  if (err instanceof SyntaxError && err.status === 400) {
    return res.status(400).json({ message: "Malformed JSON" });
  }
  if (err && err.expose && err.status) {
    return res.status(err.status).json({ message: err.message });
  }
  const known = friendlyDbError(err);
  if (known) return res.status(known.status).json({ message: known.message });

  console.error(`${req.method} ${req.originalUrl}:`, err);
  res.status(500).json({ message: "Something went wrong on our side. Please try again." });
});

/* --------------------------------- Startup -------------------------------- */
const start = async () => {
  await connectDB();
  await createSuperAdmin();
  await ensureSiteContent();
  httpServer.listen(env.PORT, () => {
    console.log(`API + live class signalling listening on ${env.PORT}`);
  });
};

const shutdown = (signal) => {
  console.log(`${signal} received, shutting down`);
  io.close();
  httpServer.close(async () => {
    await mongoose.connection.close().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("unhandledRejection", (err) => console.error("Unhandled rejection:", err));

start();
