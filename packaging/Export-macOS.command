#!/bin/bash
cd "$(dirname "$0")" || exit 1
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
if node --input-type=module -e "process.exit(typeof import.meta.main === 'boolean' ? 0 : 1)" >/dev/null 2>&1; then
  node tools/export-coursekitg02-dataset.mjs --wizard
  result=$?
else
  echo "Nainstaluj Node.js 22.18 nebo aktuální LTS z https://nodejs.org/ a spusť export znovu."
  result=1
fi
read -r -p "Zavři okno stisknutím Enter. "
exit "$result"
