const crypto = require("crypto");
const Admin = require("../model/Admin");

exports.generateVerificationToken = () => {
  const token = crypto.randomBytes(32).toString("hex");
  const hashedToken = crypto.createHash("sha256").update(token).digest("hex");
  return { token, hashedToken };
};

// Student IDs are unique-indexed; callers retry on the (rare) collision.
exports.generateStudentId = (intakeYear) => {
  const year = Number(intakeYear) || new Date().getFullYear();
  return `PKQ-${year}-${crypto.randomInt(1000, 10000)}`;
};

const ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

// Cryptographically random, easy to read out (no 0/O/1/l/I)
exports.generateTempPassword = (length = 10) =>
  Array.from({ length }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join("");

exports.generatePassword = () => exports.generateTempPassword(10);

exports.generateAdminId = async () => {
  for (let i = 0; i < 10; i++) {
    const adminId = "ADM" + crypto.randomInt(100000, 1000000);
    if (!(await Admin.exists({ adminId }))) return adminId;
  }
  throw new Error("Could not allocate a unique admin id");
};
