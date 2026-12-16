const bcrypt = require("bcrypt");

const ROUNDS = 10;
// Compared against when the account doesn't exist so response time doesn't
// reveal which user ids are valid.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", ROUNDS);

const hashPassword = (plain) => bcrypt.hash(plain, ROUNDS);

const verifyPassword = async (plain, hash) => {
  const ok = await bcrypt.compare(String(plain), hash || DUMMY_HASH);
  return Boolean(hash) && ok;
};

module.exports = { hashPassword, verifyPassword };
