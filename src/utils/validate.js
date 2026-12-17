import { ApiError } from "./ApiError.js";

export function requireFields(obj, fields) {
  for (const field of fields) {
    const value = obj?.[field];
    if (value === undefined || value === null || String(value).trim() === "") {
      throw new ApiError(400, `${field} is required`);
    }
  }
}

export function isValidObjectId(id) {
  return typeof id === "string" && /^[a-fA-F0-9]{24}$/.test(id);
}

export function toNumber(value, fieldName) {
  const num = Number(value);
  if (!Number.isFinite(num)) throw new ApiError(400, `${fieldName} must be a valid number`);
  return num;
}

export function pick(obj, keys) {
  const out = {};
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
  return out;
}
