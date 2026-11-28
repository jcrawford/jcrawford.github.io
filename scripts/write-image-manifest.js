#!/usr/bin/env node
/**
 * Regenerates src/data/image-variants.json from the variants that actually
 * exist on disk under static/images.
 *
 * OptimizedImage reads this manifest to build <picture> srcsets. Any featured
 * image missing from the manifest degrades to a bare <img>, which breaks the
 * homepage featured cards and article grids.
 *
 * The full optimize-images.js run also writes this manifest, but it reprocesses
 * every image. This script only rebuilds the manifest, so it is fast enough to
 * run in CI before `gatsby build`.
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const STATIC_DIR = path.join(ROOT, 'static', 'images');
const STATIC_ROOT = path.join(ROOT, 'static');
const MANIFEST_PATH = path.join(ROOT, 'src', 'data', 'image-variants.json');

// Matches generated variants such as featured_768w.webp or step-1_760w.jpg
const VARIANT_RE = /_\d+w\.(jpg|jpeg|png|webp)$/i;

function isVariantFile(file) {
  return VARIANT_RE.test(path.basename(file));
}

function buildManifest() {
  if (!fs.existsSync(STATIC_DIR)) {
    throw new Error(`Static image directory not found: ${STATIC_DIR}`);
  }

  const files = execSync(
    `find "${STATIC_DIR}" -type f \\( -name "*.png" -o -name "*.jpg" -o -name "*.jpeg" -o -name "*.webp" \\)`,
    { maxBuffer: 50 * 1024 * 1024 }
  )
    .toString()
    .split('\n')
    .filter(Boolean);

  const manifest = [];

  for (const file of files) {
    if (isVariantFile(file)) continue;

    const publicPath =
      '/' + path.relative(STATIC_ROOT, file).replace(/\\/g, '/');
    const dir = path.dirname(file);
    const baseName = path.basename(file, path.extname(file));
    const escaped = baseName.replace(/([.*+?^${}()|[\]\\])/g, '\\$1');
    const regex = new RegExp(`^${escaped}_(\\d+)w\\.(jpg|jpeg|png|webp)$`);
    const widths = new Set();

    for (const entry of fs.readdirSync(dir)) {
      const match = entry.match(regex);
      if (match) widths.add(Number(match[1]));
    }

    if (widths.size > 0) {
      manifest.push({
        src: publicPath,
        widths: Array.from(widths).sort((a, b) => a - b),
      });
    }
  }

  manifest.sort((a, b) => a.src.localeCompare(b.src));
  return manifest;
}

function main() {
  const manifest = buildManifest();
  fs.mkdirSync(path.dirname(MANIFEST_PATH), { recursive: true });
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n');
  console.log(
    `[write-image-manifest] wrote ${manifest.length} entries to ${path.relative(
      ROOT,
      MANIFEST_PATH
    )}`
  );

  // Report a few high-signal entries so a bad run is obvious in CI logs.
  for (const needle of ['the-bee-sting/featured.jpg', 'hydropeters/featured.jpg']) {
    const hit = manifest.find((e) => e.src.endsWith(needle));
    console.log(
      `[write-image-manifest] ${needle}: ${
        hit ? hit.widths.join(',') : 'MISSING'
      }`
    );
  }
}

if (require.main === module) {
  main();
}

module.exports = { buildManifest, main };
