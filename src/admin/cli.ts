// src/admin/cli.ts
// Explicit root admin password reset. Uses ADMIN_PASSWORD (min. 12 chars) or
// generates a random password and prints it once.
import { resetAdminPassword } from "./admin.service.js";

(async () => {
  try {
    const { email, generatedPassword } = await resetAdminPassword();
    console.log(`✅ Root admin password set for ${email}.`);
    if (generatedPassword) {
      console.log(
        `Generated password (shown only once, store it now): ${generatedPassword}`,
      );
    }
  } catch (err) {
    console.error("❌ Admin password reset failed:", err);
    process.exit(1);
  }
})();
