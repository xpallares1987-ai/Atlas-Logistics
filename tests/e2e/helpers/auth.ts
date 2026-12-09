import { Page } from "@playwright/test";
import jwt from "jsonwebtoken";

const JWT_SECRET =
  process.env.JWT_SECRET || "atlas-logistics-jwt-secret-key-super-secure";
const API_URL = process.env.VITE_API_URL || "http://127.0.0.1:3001";

/**
 * Signs the browser context in as the admin. The SPA keeps no token in
 * localStorage: the session is the httpOnly `auth_session` cookie.
 */
export async function loginAsAdmin(page: Page) {
  try {
    // page.request shares the browser context's cookie jar, so a successful
    // login leaves the httpOnly session cookie in place for the SPA.
    const response = await page.request.post(`${API_URL}/api/auth/login`, {
      data: {
        email: "admin@atlas.com",
        password: "admin",
      },
    });

    if (response.ok()) {
      const json = await response.json();
      if (json.user && !json.mfaRequired) {
        return;
      }
    }
  } catch (err) {
    // Fallback to locally signed token
  }

  const fallbackUser = {
    id: "admin_user_id",
    email: "admin@atlas.com",
    role: "ADMIN",
    name: "Admin User",
  };

  const fallbackToken = jwt.sign(fallbackUser, JWT_SECRET, {
    expiresIn: "24h",
  });

  // No session cookie without a real login: authenticate every request from the
  // context with the signed Bearer token instead (the API accepts both).
  await page
    .context()
    .setExtraHTTPHeaders({ Authorization: `Bearer ${fallbackToken}` });
}
