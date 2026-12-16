process.env.JWT_SECRET = "t".repeat(32);
process.env.MONGO_URI = "mongodb://127.0.0.1:1/none";
process.env.NODE_ENV = "test";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const express = require("express");
const { Server } = require("socket.io");
const { io: connect } = require("socket.io-client");

const Staff = require("../src/model/Staff");
const Student = require("../src/model/Student");
const Course = require("../src/model/Courses");
const Enrollment = require("../src/model/Entollment");
const { signToken } = require("../src/config/auth");

// In-memory stand-ins for the database
const TEACHER_ID = "a".repeat(24);
const COURSE_ID = "b".repeat(24);
const chain = (v) => ({ select: () => ({ lean: async () => v }), lean: async () => v });
Staff.findById = () => chain({ status: "active", isActive: true });
Student.findOne = () => chain({ status: "active" });
Course.findOne = ({ _id, lecturer }) =>
  chain(_id === COURSE_ID && lecturer === TEACHER_ID ? { _id: COURSE_ID, code: "NUR101", title: "Nursing" } : null);
Enrollment.find = () => chain([{ course: COURSE_ID }]);
Enrollment.exists = async () => true;

let httpServer, url, live;
test.before(
  () =>
    new Promise((resolve) => {
      const app = express();
      httpServer = http.createServer(app);
      const io = new Server(httpServer);
      live = require("../src/sockets/liveClass");
      live(io);
      app.use("/api/live", require("../src/routes/liveClassRoutes"));
      httpServer.listen(0, () => {
        url = `http://127.0.0.1:${httpServer.address().port}`;
        resolve();
      });
    }),
);
test.after(() => {
  for (const s of live.sessions.values()) clearTimeout(s.graceTimer);
  httpServer.closeAllConnections?.();
  httpServer.close();
});

const teacherToken = () => signToken({ id: TEACHER_ID, role: "teacher", name: "Ada Lovelace" });
const studentToken = () => signToken({ id: "c".repeat(24), role: "student", studentId: "S1", name: "Stu Dent" });

const open = (token) =>
  new Promise((resolve, reject) => {
    const s = connect(url, { auth: { token }, transports: ["websocket"], reconnection: false });
    s.on("connect", () => resolve(s));
    s.on("connect_error", reject);
  });
const ask = (s, ev, payload) => new Promise((r) => s.emit(ev, payload, r));

test("teacher socket connects and can start a live class", async () => {
  const t = await open(teacherToken());
  const res = await ask(t, "teacher:start-session", { courseId: COURSE_ID });
  assert.equal(res.ok, true, res.error);
  assert.equal(res.session.courseCode, "NUR101");
  t.close();
});

test("student can join a running class", async () => {
  const t = await open(teacherToken());
  const started = await ask(t, "teacher:start-session", { courseId: COURSE_ID });
  const s = await open(studentToken());
  const joined = await ask(s, "student:join-session", { sessionId: started.session.sessionId });
  assert.equal(joined.ok, true, joined.error);
  s.close();
  t.close();
});

test("a teacher cannot start a course they do not teach", async () => {
  const t = await open(teacherToken());
  const res = await ask(t, "teacher:start-session", { courseId: "d".repeat(24) });
  assert.equal(res.ok, false);
  t.close();
});

test("sockets without a valid token are refused", async () => {
  await assert.rejects(open("not-a-token"), /Invalid or expired token/);
  await assert.rejects(open(undefined), /Authentication required/);
});
