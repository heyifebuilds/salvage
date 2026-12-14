#!/bin/sh
# Write scan/SHA256SUMS for the downloads on heyife.io/scan. Usage: sh checksums.sh /path/to/heyife-site
set -eu
site="${1:?give the heyife site folder}"
cd "$site/scan"
files=$(ls *.mcpb 2>/dev/null || true)
[ -n "$files" ] || { echo "No .mcpb in $site/scan" >&2; exit 1; }
shasum -a 256 $files > SHA256SUMS
cat SHA256SUMS
for f in $files; do
  size=$(wc -c < "$f" | tr -d ' ')
  echo "$f: $size bytes, SHA-256 $(grep "  $f\$" SHA256SUMS | cut -d' ' -f1)"
done
