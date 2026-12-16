#!/usr/bin/env bash
# 사내 배포 묶음 만들기: dist 빌드 → deploy/intranet + web/site → 출력 폴더(기본 ../intranet)
#   bash tools/intranet-bundle.sh [출력 폴더]
# 출력 폴더가 git 작업 트리(intranet 브랜치)이면 .git 은 남기고 나머지를 새로 채운다.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${1:-../intranet}"
node build.mjs >/dev/null
mkdir -p "$OUT"
find "$OUT" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
cp -r deploy/intranet/. "$OUT"/
rm -rf "$OUT/web/site" "$OUT/web/__pycache__" "$OUT/web/config/db.env" "$OUT/deploy.conf" "$OUT/values.yaml"
mkdir -p "$OUT/web/site"
cp -r dist/. "$OUT/web/site/"
rm -f "$OUT/web/site/app.js.map"
node -e "process.stdout.write(require('./package.json').version)" > "$OUT/VERSION"
echo "묶음 생성: $OUT (버전 $(cat "$OUT/VERSION"))"
