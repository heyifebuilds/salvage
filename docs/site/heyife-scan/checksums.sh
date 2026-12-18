#!/bin/sh
# Write salvage/SHA256SUMS.txt for the downloads on heyife.io/salvage. Usage: sh checksums.sh /path/to/heyife-site
set -eu
site="${1:?give the heyife site folder}"
cd "$site/salvage"
files=$(ls *.mcpb 2>/dev/null || true)
[ -n "$files" ] || { echo "No .mcpb in $site/salvage" >&2; exit 1; }
shasum -a 256 $files > SHA256SUMS.txt
cat SHA256SUMS.txt
for f in $files; do
  size=$(wc -c < "$f" | tr -d ' ')
  echo "$f: $size bytes, SHA-256 $(grep "  $f\$" SHA256SUMS.txt | cut -d' ' -f1)"
done
