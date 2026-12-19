import { v2 as cloudinary } from "cloudinary";

let configured = false;

/**
 * Returns a configured Cloudinary SDK instance, or null when credentials are
 * missing. Configuration is created lazily so dotenv can load first and so
 * credentials are never exposed to the client bundle.
 */
export function getCloudinary() {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;

  if (!cloudName || !apiKey || !apiSecret) return null;

  if (!configured) {
    cloudinary.config({
      cloud_name: cloudName,
      api_key: apiKey,
      api_secret: apiSecret,
      secure: true,
    });
    configured = true;
  }

  return cloudinary;
}
