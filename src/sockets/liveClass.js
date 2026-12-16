const crypto = require("crypto");
const { verifyToken, sessionProblem } = require("../config/auth");
const Course = require("../model/Courses");
const Enrollment = require("../model/Entollment");
const { isObjectId } = require("../utils/helpers");

/**
 * Live class signalling server.
 *
 * Topology: the teacher is the only publisher. Every student opens ONE
 * receive-only RTCPeerConnection to the teacher (the teacher creates the
 * offer). This server only authorises users and relays SDP / ICE messages,
 * so media never touches the server.
 *
 * Sessions are kept in memory, so run a single server instance (or add the
 * socket.io redis adapter + shared store before scaling horizontally).
 */

const { LIVE_MAX_STUDENTS: MAX_STUDENTS } = require("../config/env");
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_CHAT_LEN = 1000;
const TEACHER_GRACE_MS = 20 * 1000;

const sessions = new Map();
global.activeLiveSessions = sessions; // read by REST helpers / serializers

const roomOf = (id) => `session:${id}`;
const courseRoom = (id) => `course:${id}`;

const publicSession = (s) => ({
  sessionId: s.sessionId,
  courseId: s.courseId,
  courseCode: s.courseCode,
  courseName: s.courseName,
  teacherName: s.teacherName,
  startTime: s.startTime,
  isActive: s.isActive,
  participantCount: s.students.size,
  media: s.media,
});

const findActiveSessionForCourse = (courseId) => {
  for (const s of sessions.values()) {
    if (s.isActive && s.courseId === String(courseId)) return s;
  }
  return null;
};

const ack = (cb, payload) => {
  if (typeof cb === "function") cb(payload);
};

module.exports = (io) => {
  /* ------------------------------ auth ------------------------------ */
  io.use(async (socket, next) => {
    const token = socket.handshake.auth && socket.handshake.auth.token;
    if (!token) return next(new Error("Authentication required"));
    let u;
    try {
      u = verifyToken(token);
    } catch (err) {
      return next(new Error("Invalid or expired token"));
    }
    if (u.role !== "teacher" && u.role !== "student") {
      return next(new Error("Only teachers and students can join live classes"));
    }
    try {
      // suspended accounts and tokens from before a password change are refused
      if (await sessionProblem(u)) return next(new Error("Invalid or expired token"));
    } catch (err) {
      return next(new Error("Could not verify your session"));
    }
    socket.data.user = {
      id: u.id,
      role: u.role,
      name: u.name || (u.role === "teacher" ? "Teacher" : "Student"),
      studentId: u.studentId,
    };
    next();
  });

  const endSession = (session, message, reason = "ended") => {
    if (!session || !session.isActive) return;
    session.isActive = false;
    clearTimeout(session.graceTimer);
    io.to(roomOf(session.sessionId)).emit("session:ended", {
      sessionId: session.sessionId,
      reason,
      message,
    });
    io.in(roomOf(session.sessionId)).socketsLeave(roomOf(session.sessionId));
    io.to(courseRoom(session.courseId)).emit("course:session-ended", {
      courseId: session.courseId,
      sessionId: session.sessionId,
    });
    sessions.delete(session.sessionId);
    console.log(`Live session ${session.sessionId} (${session.courseCode}) ended: ${reason}`);
  };

  // A user is "in" a session if they are its teacher or one of its students.
  const isParticipant = (session, socket) =>
    session.teacherSocketId === socket.id || session.students.has(socket.id);

  io.on("connection", (socket) => {
    const user = socket.data.user;

    // Students listen for "class started" announcements of their own courses only.
    // Runs AFTER all handlers below are registered (see end of this callback) so
    // that events sent right after connecting are never dropped.
    const joinCourseRooms = async () => {
      if (user.role !== "student" || !user.studentId) return;
      try {
        const rows = await Enrollment.find({
          student: user.studentId,
          status: { $in: ["approved", "enrolled"] },
        })
          .select("course")
          .lean();
        rows.forEach((r) => socket.join(courseRoom(r.course)));
        // a class may already be running when the student connects
        rows.forEach((r) => {
          const live = findActiveSessionForCourse(r.course);
          if (live) socket.emit("session:started", publicSession(live));
        });
      } catch (err) {
        console.error("Failed to join course rooms:", err.message);
      }
    };

    /* ------------------------- teacher: start ------------------------- */
    socket.on("teacher:start-session", async (data, cb) => {
      try {
        if (user.role !== "teacher") {
          return ack(cb, { ok: false, error: "Only teachers can start a class" });
        }
        const courseId = data && String(data.courseId || "");
        if (!isObjectId(courseId)) {
          return ack(cb, { ok: false, error: "Invalid course" });
        }
        const course = await Course.findOne({ _id: courseId, lecturer: user.id }).lean();
        if (!course) {
          return ack(cb, { ok: false, error: "You are not the lecturer of this course" });
        }

        // one live class per course: replace a stale one (e.g. after a page refresh)
        const previous = findActiveSessionForCourse(courseId);
        if (previous) {
          if (previous.teacherId !== user.id) {
            return ack(cb, { ok: false, error: "A class is already live for this course" });
          }
          endSession(previous, "The teacher restarted the class", "restarted");
        }

        const sessionId = crypto.randomUUID();
        const session = {
          sessionId,
          courseId: String(course._id),
          courseCode: course.code,
          courseName: course.title,
          teacherId: user.id,
          teacherName: user.name,
          teacherSocketId: socket.id,
          students: new Map(),
          startTime: new Date(),
          isActive: true,
          chatHistory: [],
          media: { video: true, audio: true, screen: false },
          graceTimer: null,
        };
        sessions.set(sessionId, session);
        socket.join(roomOf(sessionId));
        socket.data.sessionId = sessionId;

        io.to(courseRoom(session.courseId)).emit("session:started", publicSession(session));
        ack(cb, { ok: true, session: publicSession(session) });
        console.log(`Live session ${sessionId} started for ${course.code}`);
      } catch (err) {
        console.error("start-session error:", err);
        ack(cb, { ok: false, error: "Failed to start session" });
      }
    });

    /* --------------------- teacher: resume after drop ------------------ */
    socket.on("teacher:resume-session", (data, cb) => {
      const session = sessions.get(data && data.sessionId);
      if (
        user.role !== "teacher" ||
        !session ||
        !session.isActive ||
        session.teacherId !== user.id
      ) {
        return ack(cb, { ok: false, error: "Session is no longer available" });
      }
      clearTimeout(session.graceTimer);
      session.graceTimer = null;
      session.teacherSocketId = socket.id;
      socket.join(roomOf(session.sessionId));
      socket.data.sessionId = session.sessionId;

      io.to(roomOf(session.sessionId)).emit("session:teacher-resumed", {
        sessionId: session.sessionId,
      });
      // The teacher must send fresh offers to everyone who is still connected
      const students = Array.from(session.students.values()).map((s) => ({
        socketId: s.socketId,
        studentId: s.studentId,
        studentName: s.studentName,
      }));
      ack(cb, {
        ok: true,
        session: publicSession(session),
        students,
        chatHistory: session.chatHistory,
      });
    });

    /* ------------------------- student: join -------------------------- */
    socket.on("student:join-session", async (data, cb) => {
      try {
        if (user.role !== "student") {
          return ack(cb, { ok: false, error: "Only students can join as a student" });
        }
        const session = sessions.get(data && data.sessionId);
        if (!session || !session.isActive) {
          return ack(cb, { ok: false, error: "This live class is not running" });
        }

        const enrolled = await Enrollment.exists({
          student: user.studentId,
          course: session.courseId,
          status: { $in: ["approved", "enrolled"] },
        });
        if (!enrolled) {
          return ack(cb, { ok: false, error: "You are not enrolled in this course" });
        }
        if (session.students.size >= MAX_STUDENTS && !session.students.has(socket.id)) {
          return ack(cb, { ok: false, error: "This class is full" });
        }
        if (session.teacherSocketId === null) {
          return ack(cb, { ok: false, error: "The teacher is reconnecting, try again shortly" });
        }

        // same student in a second tab/device: drop the older connection
        for (const [sid, st] of session.students) {
          if (st.studentId === user.studentId && sid !== socket.id) {
            session.students.delete(sid);
            io.to(sid).emit("session:ended", {
              sessionId: session.sessionId,
              reason: "duplicate",
              message: "You joined this class from another window",
            });
            io.sockets.sockets.get(sid)?.leave(roomOf(session.sessionId));
            io.to(session.teacherSocketId).emit("teacher:student-left", {
              socketId: sid,
              studentId: st.studentId,
              studentName: st.studentName,
              totalStudents: session.students.size,
              silent: true,
            });
          }
        }

        const student = {
          socketId: socket.id,
          studentId: user.studentId,
          studentName: user.name,
          joinedAt: new Date(),
        };
        session.students.set(socket.id, student);
        socket.join(roomOf(session.sessionId));
        socket.data.sessionId = session.sessionId;

        io.to(session.teacherSocketId).emit("teacher:student-joined", {
          socketId: socket.id,
          studentId: student.studentId,
          studentName: student.studentName,
          totalStudents: session.students.size,
        });
        io.to(roomOf(session.sessionId)).emit("session:participants-updated", {
          count: session.students.size,
        });

        ack(cb, {
          ok: true,
          session: publicSession(session),
          teacherSocketId: session.teacherSocketId,
          chatHistory: session.chatHistory,
        });
      } catch (err) {
        console.error("join-session error:", err);
        ack(cb, { ok: false, error: "Failed to join session" });
      }
    });

    // Student asks the teacher to rebuild the connection (ICE failed, tab woke up...)
    socket.on("student:resync", (data) => {
      const session = sessions.get(data && data.sessionId);
      const st = session && session.students.get(socket.id);
      if (!session || !st || !session.teacherSocketId) return;
      io.to(session.teacherSocketId).emit("teacher:student-joined", {
        socketId: socket.id,
        studentId: st.studentId,
        studentName: st.studentName,
        totalStudents: session.students.size,
        resync: true,
      });
    });

    /* ----------------------- WebRTC signalling relay ------------------- */
    // Only teacher <-> student pairs of the same session may exchange signals.
    const relay = (event, field) => {
      socket.on(event, (data) => {
        const session = sessions.get(data && data.sessionId);
        if (!session || !session.isActive || !isParticipant(session, socket)) return;
        const target = data.targetSocketId;
        if (typeof target !== "string") return;

        const senderIsTeacher = session.teacherSocketId === socket.id;
        const targetIsTeacher = session.teacherSocketId === target;
        const targetIsStudent = session.students.has(target);
        if (senderIsTeacher ? !targetIsStudent : !targetIsTeacher) return;

        io.to(target).emit(event, { from: socket.id, [field]: data[field] });
      });
    };
    relay("webrtc:offer", "offer");
    relay("webrtc:answer", "answer");
    relay("webrtc:ice-candidate", "candidate");

    /* ------------------------ teacher media state ---------------------- */
    socket.on("teacher:media-state", (data) => {
      const session = sessions.get(data && data.sessionId);
      if (!session || !session.isActive || session.teacherSocketId !== socket.id) return;
      if (typeof data.video === "boolean") session.media.video = data.video;
      if (typeof data.audio === "boolean") session.media.audio = data.audio;
      io.to(roomOf(session.sessionId)).emit("teacher:video-status", { enabled: session.media.video });
      io.to(roomOf(session.sessionId)).emit("teacher:audio-status", { enabled: session.media.audio });
    });

    socket.on("teacher:screen-share", (data) => {
      const session = sessions.get(data && data.sessionId);
      if (!session || !session.isActive || session.teacherSocketId !== socket.id) return;
      session.media.screen = !!data.sharing;
      io.to(roomOf(session.sessionId)).emit("teacher:screen-share-status", {
        sharing: session.media.screen,
      });
    });

    /* ------------------------------ chat ------------------------------- */
    const allowChat = () => {
      const now = Date.now();
      const recent = (socket.data.chatTimes || []).filter((t) => now - t < 5000);
      if (recent.length >= 8) return false;
      recent.push(now);
      socket.data.chatTimes = recent;
      return true;
    };

    const pushChat = (session, msg) => {
      session.chatHistory.push(msg.type === "file" ? { ...msg, fileData: undefined, expired: true } : msg);
      if (session.chatHistory.length > 200) session.chatHistory.shift();
      io.to(roomOf(session.sessionId)).emit("chat:new-message", msg);
    };

    socket.on("chat:message", (data) => {
      const session = sessions.get(data && data.sessionId);
      if (!session || !session.isActive || !isParticipant(session, socket)) return;
      const text = typeof data.message === "string" ? data.message.trim().slice(0, MAX_CHAT_LEN) : "";
      if (!text || !allowChat()) return;
      pushChat(session, {
        id: crypto.randomUUID(),
        sender: user.name,
        senderId: user.id,
        message: text,
        timestamp: new Date().toISOString(),
        isTeacher: session.teacherSocketId === socket.id,
        type: "text",
      });
    });

    // Teacher shares a small file with the class
    socket.on("chat:file", (data, cb) => {
      const session = sessions.get(data && data.sessionId);
      if (!session || !session.isActive || session.teacherSocketId !== socket.id) {
        return ack(cb, { ok: false, error: "Not allowed" });
      }
      const buf = data.data;
      const size = buf && (buf.byteLength ?? buf.length);
      if (!size || size > MAX_FILE_BYTES) {
        return ack(cb, { ok: false, error: "Files must be 2 MB or smaller" });
      }
      const fileName = String(data.fileName || "file").replace(/[^\w.\- ()]/g, "_").slice(0, 100);
      pushChat(session, {
        id: crypto.randomUUID(),
        sender: user.name,
        senderId: user.id,
        message: `Shared file: ${fileName}`,
        fileName,
        mimeType: String(data.mimeType || "application/octet-stream").slice(0, 100),
        fileData: buf,
        timestamp: new Date().toISOString(),
        isTeacher: true,
        type: "file",
      });
      ack(cb, { ok: true });
    });

    /* ------------------------------ leave ------------------------------ */
    const studentLeft = (session, silent) => {
      const st = session.students.get(socket.id);
      if (!st) return;
      session.students.delete(socket.id);
      socket.leave(roomOf(session.sessionId));
      if (session.teacherSocketId) {
        io.to(session.teacherSocketId).emit("teacher:student-left", {
          socketId: socket.id,
          studentId: st.studentId,
          studentName: st.studentName,
          totalStudents: session.students.size,
          silent: !!silent,
        });
      }
      io.to(roomOf(session.sessionId)).emit("session:participants-updated", {
        count: session.students.size,
      });
    };

    socket.on("student:leave-session", (data) => {
      const session = sessions.get(data && data.sessionId);
      if (session && session.isActive) studentLeft(session);
    });

    socket.on("teacher:end-session", (data, cb) => {
      const session = sessions.get(data && data.sessionId);
      if (!session || session.teacherId !== user.id) {
        return ack(cb, { ok: false });
      }
      endSession(session, "The live class has ended", "ended");
      ack(cb, { ok: true });
    });

    socket.on("disconnect", () => {
      for (const session of sessions.values()) {
        if (!session.isActive) continue;
        if (session.teacherSocketId === socket.id) {
          // give the teacher a short window to reconnect (flaky network)
          session.teacherSocketId = null;
          io.to(roomOf(session.sessionId)).emit("session:teacher-disconnected", {
            sessionId: session.sessionId,
            graceSeconds: TEACHER_GRACE_MS / 1000,
          });
          session.graceTimer = setTimeout(
            () => endSession(session, "The teacher disconnected. Class ended.", "teacher-disconnected"),
            TEACHER_GRACE_MS,
          );
        } else if (session.students.has(socket.id)) {
          studentLeft(session);
        }
      }
    });

    joinCourseRooms();
  });

  // lets REST controllers (course deleted, lecturer terminated) end a class
  module.exports.endSessionById = (sessionId, message) =>
    endSession(sessions.get(sessionId), message || "The live class has ended", "ended");

  return { sessions, endSession };
};

module.exports.sessions = sessions;
module.exports.findActiveSessionForCourse = findActiveSessionForCourse;
module.exports.publicSession = publicSession;
