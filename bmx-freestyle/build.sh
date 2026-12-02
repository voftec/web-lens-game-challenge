#!/usr/bin/env bash
# Build the BMX Freestyle Web Lens: bundle + minify into dist/, zip with index.html at the root.
set -euo pipefail
cd "$(dirname "$0")"
rm -rf dist && mkdir -p dist
npx -y esbuild@0.25.12 src/main.js --bundle --minify --format=esm --target=es2020 \
  --alias:three=./vendor/three.module.js --outfile=dist/bundle.js --log-level=warning
cp src/index.html dist/
cp -R public/. dist/
rm -f bmx-freestyle.zip
(cd dist && zip -qr ../bmx-freestyle.zip . -x '.DS_Store')
ls -la dist bmx-freestyle.zip
