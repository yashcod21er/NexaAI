import mongoose from "mongoose";
import User from "../models/user.js";
import { isDbConfigured } from "../config/db.js";

// Accounts in MongoDB, with a copy of the ones used since the last restart in memory,
// so people stay signed in while the database is unreachable.
const memUsers = new Map(); // userId -> plain user, or null once the account is deleted

const isDbConnected = () => mongoose.connection.readyState === 1;

const toPlain = (user) => (typeof user.toObject === "function" ? user.toObject() : user);

const versionOf = (user) => user.tokenVersion || 0;

// Requests overlap: one that read the account earlier must not bring back a deleted account
// or a signed-out session
const remember = (user) => {
  const known = memUsers.get(user.userId);
  if (known === null || (known && versionOf(known) > versionOf(user))) return;
  memUsers.set(user.userId, user);
};

// The account matching { userId } or { email }; null if it does not exist;
// undefined if the database is needed to tell and cannot be asked
export const findUser = async (filter) => {
  let asked = false;
  if (isDbConnected()) {
    try {
      const user = await User.findOne(filter);
      if (user) {
        const plain = toPlain(user);
        remember(plain);
        return plain;
      }
      asked = true;
    } catch (err) {
      console.warn("DB user lookup failed, using memory:", err.message);
    }
  }
  if (filter.userId) {
    const user = memUsers.get(filter.userId);
    // A copy of a database account that the database no longer has is out of date
    if (user?._id && asked) {
      memUsers.set(filter.userId, null);
      return null;
    }
    if (user !== undefined) return user;
    return asked ? null : undefined;
  }
  for (const user of memUsers.values()) {
    if (user?.email === filter.email && !(user._id && asked)) return user;
  }
  return asked || !isDbConfigured() ? null : undefined;
};

// Throws an error with code 11000 if the email was taken in the meantime
export const createUser = async (data) => {
  let user = data;
  if (isDbConnected()) {
    try {
      user = toPlain(await User.create(data));
    } catch (err) {
      if (err.code === 11000) throw err;
      console.warn("DB user create failed, saving in memory:", err.message);
    }
  }
  if (!user._id && [...memUsers.values()].some((other) => other?.email === user.email)) {
    throw Object.assign(new Error("The email is taken"), { code: 11000 });
  }
  memUsers.set(user.userId, user);
  return user;
};

export class StorageUnavailableError extends Error {}

// A change to a database account must reach the database: kept in memory only,
// a new password would silently turn back into the old one
export const isWritable = (user) => !user._id || isDbConnected();

const assertWritable = (user) => {
  if (!isWritable(user)) throw new StorageUnavailableError("The database is unreachable");
};

// Returns null, changing nothing, if the account was deleted or its sessions were signed out
// since `user` was read: two changes at once must not both succeed
export const updateUser = async (user, changes) => {
  assertWritable(user);
  const version = versionOf(user);
  if (user._id) {
    // Accounts from before tokenVersion existed have none
    const filter = { userId: user.userId, tokenVersion: version || { $in: [0, null] } };
    const { matchedCount } = await User.updateOne(filter, { $set: changes });
    if (matchedCount === 0) return null;
  } else {
    const current = memUsers.get(user.userId);
    if (!current || versionOf(current) !== version) return null;
  }
  const updated = { ...user, ...changes };
  remember(updated);
  return updated;
};

export const deleteUser = async (user) => {
  assertWritable(user);
  if (user._id) await User.deleteOne({ userId: user.userId });
  memUsers.set(user.userId, null);
};
