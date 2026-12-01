// src/admin/cli.ts
// Explicit root admin password reset. Uses ADMIN_PASSWORD (min. 12 chars) or,
// only in an interactive terminal, generates a random password and shows it once.
// Non-interactive runs (container logs, CI) never print a password.
import { resetAdminPassword } from "./admin.service.js";

(async () => {
  try {
    if (!process.env.ADMIN_PASSWORD && !process.stdout.isTTY) {
      console.error(
        "❌ ADMIN_PASSWORD is not set and stdout is not a terminal, so a generated " +
          "password would end up in logs. Set ADMIN_PASSWORD, or run this command " +
          "in an interactive terminal (e.g. `docker exec -it ...`). Nothing was changed.",
      );
      process.exit(1);
    }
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
