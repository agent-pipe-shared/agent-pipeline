// SPDX-License-Identifier: SUL-1.0
// Moved verbatim from scripts/check-private-identifiers.mjs (candidate 33, slice C33-L3PB2); the script re-exports it so that every export name keeps its home.
import os from "node:os";

const categories = new Set(["home-path", "user-path", "email", "local-pattern"]);

function unique(values) {
  return [...new Set(values.filter((value) => typeof value === "string" && value.length >= 3))];
}

function variants(value) {
  const normalized = value.replaceAll("\\", "/").replace(/\/+$/u, "");
  if (normalized.length < 3) return [];
  const slash = normalized;
  const backslash = slash.replaceAll("/", "\\");
  const escaped = backslash.replaceAll("\\", "\\\\");
  const encoded = slash.split("/").map(encodeURIComponent).join("%2F");
  return unique([value, slash, backslash, escaped, encoded, encodeURIComponent(slash)]);
}

function escaped(value) { return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"); }

export function derivePatterns({ home = os.homedir(), username = os.userInfo().username,
  userProfile = process.env.USERPROFILE, email = null, localPatterns = [] } = {}) {
  const patterns = [];
  const push = (category, value, boundary = false) => {
    if (typeof value !== "string" || value.length < 3) return;
    for (const form of variants(value)) {
      patterns.push({ category, expression: boundary
        ? new RegExp(`(?:^|[^A-Za-z0-9._+-])${escaped(form)}(?=$|[^A-Za-z0-9_+-])`, "iu")
        : new RegExp(escaped(form), "iu") });
    }
  };
  for (const path of unique([home, userProfile])) push("home-path", path, true);
  // A bare user name is too ambiguous. Only concrete home-directory segments count.
  if (username?.length >= 3) {
    for (const prefix of ["/home/", "/Users/", "\\Users\\", "C:/Users/", "C:\\Users\\"]) {
      push("user-path", `${prefix}${username}/`, true);
      push("user-path", `${prefix}${username}\\`, true);
    }
  }
  if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) push("email", email, true);
  for (const entry of localPatterns) {
    if (!entry || !categories.has(entry.category) || typeof entry.value !== "string" || entry.value.length < 5) {
      throw new Error("private-identifier scan: invalid local pattern");
    }
    push(entry.category, entry.value, entry.category === "email");
  }
  return patterns;
}

export function inspectAddedLines(diff, patterns) {
  const counts = new Map();
  for (const line of diff.split("\n")) {
    if (!line.startsWith("+") || line.startsWith("+++ ")) continue;
    const matched = new Set();
    for (const pattern of patterns) {
      if (pattern.expression.test(line.slice(1))) {
        matched.add(pattern.category);
      }
    }
    if (matched.has("home-path")) matched.delete("user-path");
    for (const category of matched) counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  return counts;
}
