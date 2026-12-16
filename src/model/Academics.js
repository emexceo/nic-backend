const mongoose = require("mongoose");
const { Schema } = mongoose;

const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

/** Course material a lecturer shares (a link: Drive, YouTube, PDF URL...). */
const Material = mongoose.model(
  "Material",
  new Schema(
    {
      course: ref("Course", { required: true, index: true }),
      title: { type: String, required: true, trim: true, maxlength: 160 },
      type: { type: String, enum: ["PDF", "Video", "Slides", "Link", "Document"], default: "Link" },
      url: { type: String, required: true, trim: true, maxlength: 1000 },
      note: { type: String, trim: true, maxlength: 500 },
      uploadedBy: ref("Staff", { required: true }),
    },
    { timestamps: true },
  ),
);

const Assignment = mongoose.model(
  "Assignment",
  new Schema(
    {
      course: ref("Course", { required: true, index: true }),
      title: { type: String, required: true, trim: true, maxlength: 160 },
      description: { type: String, trim: true, maxlength: 4000 },
      dueDate: { type: Date, required: true },
      points: { type: Number, default: 100, min: 1, max: 1000 },
      createdBy: ref("Staff", { required: true }),
    },
    { timestamps: true },
  ),
);

const submissionSchema = new Schema(
  {
    assignment: ref("Assignment", { required: true, index: true }),
    student: { type: String, required: true, index: true }, // studentId
    text: { type: String, trim: true, maxlength: 8000 },
    link: { type: String, trim: true, maxlength: 1000 },
    score: { type: Number, min: 0 },
    feedback: { type: String, trim: true, maxlength: 2000 },
    gradedAt: Date,
  },
  { timestamps: true },
);
submissionSchema.index({ assignment: 1, student: 1 }, { unique: true });
const Submission = mongoose.model("Submission", submissionSchema);

const attendanceSchema = new Schema(
  {
    course: ref("Course", { required: true }),
    date: { type: String, required: true }, // YYYY-MM-DD
    records: [
      {
        _id: false,
        student: { type: String, required: true },
        status: { type: String, enum: ["present", "absent", "late", "excused"], required: true },
      },
    ],
    takenBy: ref("Staff"),
  },
  { timestamps: true },
);
attendanceSchema.index({ course: 1, date: 1 }, { unique: true });
const Attendance = mongoose.model("Attendance", attendanceSchema);

const OfficeHour = mongoose.model(
  "OfficeHour",
  new Schema(
    {
      lecturer: ref("Staff", { required: true, index: true }),
      day: { type: String, enum: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"], required: true },
      start: { type: String, required: true }, // HH:MM
      end: { type: String, required: true },
      location: { type: String, trim: true, maxlength: 80, default: "Office" },
      capacity: { type: Number, default: 6, min: 1, max: 50 },
      bookings: [
        {
          student: { type: String, required: true },
          studentName: String,
          topic: { type: String, trim: true, maxlength: 200 },
          createdAt: { type: Date, default: Date.now },
        },
      ],
    },
    { timestamps: true },
  ),
);

const Announcement = mongoose.model(
  "Announcement",
  new Schema(
    {
      title: { type: String, required: true, trim: true, maxlength: 160 },
      body: { type: String, required: true, trim: true, maxlength: 4000 },
      audience: { type: String, enum: ["teachers", "course"], required: true },
      course: ref("Course", { index: true }),
      priority: { type: String, enum: ["low", "medium", "high"], default: "medium" },
      authorId: { type: String, required: true },
      authorName: String,
      authorRole: String,
      readBy: [String],
    },
    { timestamps: true },
  ),
);

const Post = mongoose.model(
  "Post",
  new Schema(
    {
      course: ref("Course", { required: true, index: true }),
      title: { type: String, required: true, trim: true, maxlength: 160 },
      body: { type: String, required: true, trim: true, maxlength: 4000 },
      authorId: { type: String, required: true },
      authorName: String,
      authorRole: { type: String, enum: ["student", "teacher"] },
      replies: [
        {
          authorId: String,
          authorName: String,
          authorRole: String,
          body: { type: String, maxlength: 2000 },
          createdAt: { type: Date, default: Date.now },
        },
      ],
      lastActivity: { type: Date, default: Date.now },
    },
    { timestamps: true },
  ),
);

/** A charge on a student's account; `paid` is what the bursary has recorded. */
const Fee = mongoose.model(
  "Fee",
  new Schema(
    {
      student: { type: String, required: true, index: true }, // studentId
      item: { type: String, required: true, trim: true, maxlength: 120 },
      amount: { type: Number, required: true, min: 0 },
      paid: { type: Number, default: 0, min: 0 },
      dueDate: Date,
      payments: [{ _id: false, amount: Number, note: String, at: { type: Date, default: Date.now }, by: String }],
    },
    { timestamps: true },
  ),
);

module.exports = { Material, Assignment, Submission, Attendance, OfficeHour, Announcement, Post, Fee };
