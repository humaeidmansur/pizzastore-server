import { v2 as cloudinary } from "cloudinary";

const REQUIRED_ENV_VARS = [
  "CLOUDINARY_CLOUD_NAME",
  "CLOUDINARY_API_KEY",
  "CLOUDINARY_API_SECRET",
];

let configured = false;

/** Reports only variable names that are missing; never returns values. */
export function getCloudinaryConfigStatus() {
  const missing = REQUIRED_ENV_VARS.filter((name) => !process.env[name]);
  return { configured: missing.length === 0, missing };
}

/**
 * Returns a configured Cloudinary SDK instance, or null when credentials are
 * missing. Configuration is created lazily so dotenv can load first and so
 * credentials are never exposed to the client bundle.
 */
export function getCloudinary() {
  const status = getCloudinaryConfigStatus();
  if (!status.configured) return null;

  if (!configured) {
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
      api_key: process.env.CLOUDINARY_API_KEY,
      api_secret: process.env.CLOUDINARY_API_SECRET,
      secure: true,
    });
    configured = true;
  }

  return cloudinary;
}
