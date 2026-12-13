import bcrypt from "bcryptjs";

const COST = 10; // The same for every account, or the time taken would tell them apart
const MIN_LENGTH = 8;
const MAX_BYTES = 72; // bcrypt ignores everything after this

// The passwords that are tried first in every attack, without the digits and signs around them
const COMMON = new Set(
  ("password passwort passw0rd p@ssword p@ssw0rd qwerty qwertyui qwertyuiop asdfghjk asdfghjkl zxcvbnm " +
    "iloveyou welcome admin administrator letmein monkey dragon sunshine princess football baseball " +
    "superman batman master shadow michael trustno changeme secret abc abcd abcdef abcdefgh q1w2e3r4 " +
    "1q2w3e4r 1qaz2wsx nexaai").split(" ")
);

// Returns what is wrong with a new password, or null if it is fine
export const passwordProblem = (password, { email = "", name = "" } = {}) => {
  if (typeof password !== "string" || password.length < MIN_LENGTH) {
    return `Password must be at least ${MIN_LENGTH} characters long`;
  }
  if (Buffer.byteLength(password) > MAX_BYTES) {
    return "Password is too long. Use at most 72 characters";
  }

  const lower = password.toLowerCase();
  const core = lower.replace(/^[\d\W_]+|[\d\W_]+$/g, "");
  const isSequence = (text) => "01234567890123456789".includes(text) || "98765432109876543210".includes(text);
  const isCommon =
    COMMON.has(lower) || COMMON.has(core) || isSequence(lower) || new Set(lower).size < 4;
  if (isCommon) return "This password is easy to guess. Please choose another one";

  const own = [email, email.split("@")[0], name, name.replace(/\s+/g, "")].map((s) => s.trim().toLowerCase());
  if (own.some((s) => s && (s === lower || s === core))) {
    return "Your password can't be your name or email address";
  }
  return null;
};

export const hashPassword = (password) => bcrypt.hash(password, COST);

// Compared against when there is no account, so that a wrong email takes as long as a wrong password
const NO_ACCOUNT_HASH = bcrypt.hashSync("no such account", COST);

export const checkPassword = async (password, user) => {
  const isMatch = await bcrypt.compare(password, user?.password || NO_ACCOUNT_HASH);
  return Boolean(user?.password) && isMatch;
};
