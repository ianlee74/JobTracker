// Run by Electron: writes <home>/secrets.json as the app's window would, with the profile given.
// electron encrypt-secret.cjs <profile> <secrets.json> <name> <value>
const { app, safeStorage } = require("electron");
const fs = require("node:fs");
const [profile, file, name, value] = process.argv.slice(-4);
app.setPath("userData", profile);
app.whenReady().then(async () => {
  const secret = await safeStorage.encryptStringAsync(value);
  fs.writeFileSync(file, JSON.stringify({ [name]: secret.toString("base64") }));
  app.quit();
}).catch((err) => { console.error(err); app.exit(1); });
