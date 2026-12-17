/**
 * Renders the CeCortex logo SVGs in docs/brand/logo/ into every image the web app and the
 * mobile apps use: the browser tab icon, the home-screen icons, the Android launcher icons and
 * splash screens, and the iOS app icon and splash. Run `python docs/brand/make_logo.py` first.
 *
 *   node docs/brand/export_logo.mjs
 *
 * Existing splash and icon files are overwritten at the size they already have, so the native
 * projects' references stay valid.
 */
import { copyFileSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
// sharp is installed with Next.js in the web app, so it is resolved from Next's real folder
// (pnpm links packages, and a dependency's own dependencies sit beside its real path).
const nextPackage = realpathSync(path.join(root, "apps/web/node_modules/next/package.json"));
const sharp = createRequire(nextPackage)("sharp");

const logoDir = path.join(here, "logo");
const svg = (name) => readFileSync(path.join(logoDir, name));

const webApp = path.join(root, "apps/web/src/app");
const webPublic = path.join(root, "apps/web/public/brand");
const androidRes = path.join(root, "apps/mobile/android/app/src/main/res");
const iosAssets = path.join(root, "apps/mobile/ios/App/App/Assets.xcassets");
const mobileWww = path.join(root, "apps/mobile/www");

const BLACK = { r: 0, g: 0, b: 0, alpha: 1 };

/** An SVG rendered to a square PNG. Rendered at 4x and scaled down, so edges are smooth at every size. */
async function png(svgBuffer, size, { flatten = false } = {}) {
  let image = sharp(svgBuffer, { density: Math.max(72, Math.ceil((size * 4 * 72) / 120)) }).resize(size, size);
  if (flatten) image = image.flatten({ background: BLACK });
  return image.png({ compressionLevel: 9 }).toBuffer();
}

/** A logo centred on a black canvas of the given size, for splash screens. */
async function splash(width, height) {
  const side = Math.round(Math.min(width, height) * 0.26);
  const logo = await png(svg("cecortex-logo.svg"), side);
  return sharp({ create: { width, height, channels: 3, background: BLACK } })
    .composite([{ input: logo, gravity: "centre" }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/** An .ico file holding PNG images, which every current browser and Windows accept. */
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, i) => {
    const entry = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, entry);
    header.writeUInt8(size >= 256 ? 0 : size, entry + 1);
    header.writeUInt8(0, entry + 2);
    header.writeUInt8(0, entry + 3);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(data.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((image) => image.data)]);
}

const write = (file, data) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, data);
  console.log(path.relative(root, file));
};

async function sizeOf(file) {
  const { width, height } = await sharp(file).metadata();
  return { width, height };
}

// ---- web: browser tab, home-screen icons, the logo file the pages show ----
const small = svg("cecortex-logo-small.svg");
write(
  path.join(webApp, "favicon.ico"),
  ico(await Promise.all([16, 32, 48].map(async (size) => ({ size, data: await png(small, size) })))),
);
copyFileSync(path.join(logoDir, "cecortex-logo-small.svg"), path.join(webApp, "icon.svg"));
console.log(path.relative(root, path.join(webApp, "icon.svg")));
write(path.join(webApp, "apple-icon.png"), await png(svg("cecortex-app-icon.svg"), 180, { flatten: true }));
write(path.join(webPublic, "cecortex-logo.svg"), svg("cecortex-logo.svg"));
write(path.join(webPublic, "icon-192.png"), await png(svg("cecortex-logo.svg"), 192));
write(path.join(webPublic, "icon-512.png"), await png(svg("cecortex-logo.svg"), 512));
write(path.join(webPublic, "icon-maskable-512.png"), await png(svg("cecortex-app-icon.svg"), 512, { flatten: true }));

// ---- the pages bundled inside the mobile app ----
write(path.join(mobileWww, "cecortex-logo.svg"), svg("cecortex-logo.svg"));

// ---- Android launcher icons ----
const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [density, factor] of Object.entries(densities)) {
  const dir = path.join(androidRes, `mipmap-${density}`);
  const legacy = Math.round(48 * factor);
  const adaptive = Math.round(108 * factor);
  // Launchers before Android 8 show these directly: the logo on a black circle or rounded square.
  write(path.join(dir, "ic_launcher.png"), await png(svg("cecortex-app-icon.svg"), legacy));
  write(path.join(dir, "ic_launcher_round.png"), await png(svg("cecortex-logo.svg"), legacy));
  write(path.join(dir, "ic_launcher_foreground.png"), await png(svg("cecortex-android-foreground.svg"), adaptive));
  write(path.join(dir, "ic_launcher_monochrome.png"), await png(svg("cecortex-android-monochrome.svg"), adaptive));
}

// ---- Android splash screens, at the sizes the project already has ----
for (const folder of readdirSync(androidRes)) {
  const file = path.join(androidRes, folder, "splash.png");
  if (!folder.startsWith("drawable") || !statSync(path.join(androidRes, folder)).isDirectory()) continue;
  try {
    statSync(file);
  } catch {
    continue;
  }
  const { width, height } = await sizeOf(file);
  write(file, await splash(width, height));
}

// ---- iOS ----
// App Store icons must not be transparent, so this one is flattened onto black.
write(
  path.join(iosAssets, "AppIcon.appiconset/AppIcon-512@2x.png"),
  await png(svg("cecortex-app-icon.svg"), 1024, { flatten: true }),
);
for (const name of readdirSync(path.join(iosAssets, "Splash.imageset")).filter((f) => f.endsWith(".png"))) {
  const file = path.join(iosAssets, "Splash.imageset", name);
  const { width, height } = await sizeOf(file);
  write(file, await splash(width, height));
}
