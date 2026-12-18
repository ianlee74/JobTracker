// Builds the app icon from the hound (src/renderer/public/hound.png) with Electron's own image
// code, so no image library is needed: build/icon.png (512) and build/icon.ico (16–256 px PNG
// entries). Run: npx electron scripts/make-icon.cjs
const { app, nativeImage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const out = path.join(root, "build");

function ico(pngs) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  const dir = Buffer.alloc(16 * pngs.length);
  let offset = 6 + dir.length;
  pngs.forEach(({ size, data }, i) => {
    const e = i * 16;
    dir.writeUInt8(size >= 256 ? 0 : size, e);
    dir.writeUInt8(size >= 256 ? 0 : size, e + 1);
    dir.writeUInt16LE(1, e + 4); // planes
    dir.writeUInt16LE(32, e + 6); // bits per pixel
    dir.writeUInt32LE(data.length, e + 8);
    dir.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([header, dir, ...pngs.map((p) => p.data)]);
}

app.whenReady().then(() => {
  try {
    const src = nativeImage.createFromPath(path.join(root, "src", "renderer", "public", "hound.png"));
    if (src.isEmpty()) throw new Error("hound.png did not load");
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, "icon.png"), src.resize({ width: 512, height: 512, quality: "best" }).toPNG());
    const sizes = [16, 24, 32, 48, 64, 128, 256];
    const pngs = sizes.map((size) => ({ size, data: src.resize({ width: size, height: size, quality: "best" }).toPNG() }));
    fs.writeFileSync(path.join(out, "icon.ico"), ico(pngs));
    console.log("Wrote build/icon.png and build/icon.ico");
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  }
  app.quit();
});
