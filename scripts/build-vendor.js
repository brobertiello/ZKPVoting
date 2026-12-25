// Installs the browser libraries and fonts that the web app serves as static files.
const fs = require("node:fs");
const path = require("node:path");
const esbuild = require("esbuild");

const root = path.join(__dirname, "..");
const vendor = path.join(root, "app/static/vendor");

fs.mkdirSync(vendor, { recursive: true });

for (const source of ["snarkjs/build/snarkjs.min.js", "ethers/dist/ethers.umd.min.js"]) {
  fs.copyFileSync(
    path.join(root, "node_modules", source),
    path.join(vendor, path.basename(source))
  );
}

esbuild.buildSync({
  entryPoints: [path.join(__dirname, "poseidon-entry.js")],
  outfile: path.join(vendor, "poseidon.min.js"),
  bundle: true,
  minify: true,
  format: "iife",
  target: "es2020",
});

// Self-hosted typefaces, so the interface looks the same offline.
const fonts = path.join(root, "app/static/fonts");
fs.mkdirSync(fonts, { recursive: true });
for (const source of [
  "@fontsource-variable/public-sans/files/public-sans-latin-wght-normal.woff2",
  "@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2",
  "@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2",
]) {
  fs.copyFileSync(path.join(root, "node_modules", source), path.join(fonts, path.basename(source)));
}

for (const file of fs.readdirSync(vendor)) {
  const { size } = fs.statSync(path.join(vendor, file));
  console.log(`${file}  ${(size / 1024).toFixed(0)} KiB`);
}
