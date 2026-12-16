#!/usr/bin/env bash
# TILT CHECK 사내 배포 (AIC CLI)
#   ./deploy.sh          배포 (처음 한 번은 프로젝트·도메인을 물어 deploy.conf 에 저장)
#   ./deploy.sh --db     DB 접속 정보를 입력(또는 변경)한 뒤 배포
#   ./deploy.sh --dry    values.yaml 만 만들고 배포는 하지 않음
set -euo pipefail
cd "$(dirname "$0")"

DB=0; DRY=0
for a in "$@"; do
  case "$a" in
    --db) DB=1 ;;
    --dry) DRY=1 ;;
    *) echo "알 수 없는 옵션: $a"; exit 1 ;;
  esac
done

if [ ! -f deploy.conf ]; then
  echo "처음 배포 설정 (플랫폼 화면의 값을 그대로 입력)"
  read -rp "  프로젝트 ID (예: 왼쪽 위 프로젝트 이름): " PROJECT
  read -rp "  클러스터 (도메인 신청 목록의 '클러스터' 값): " CLUSTER
  read -rp "  도메인 (도메인 신청 목록의 FQDN 전체): " HOST
  printf 'PROJECT=%q\nCLUSTER=%q\nHOST=%q\n' "$PROJECT" "$CLUSTER" "$HOST" > deploy.conf
  echo "  → deploy.conf 에 저장했습니다. 바꾸려면 이 파일을 지우고 다시 실행하세요."
fi
# shellcheck disable=SC1091
. ./deploy.conf
APP="${HOST%%.*}"

if [ "$DB" = 1 ]; then
  echo "DB 접속 정보 (데이터베이스 상세 화면의 값)"
  read -rp "  호스트: " PGHOST
  read -rp "  포트 [5432]: " PGPORT; PGPORT="${PGPORT:-5432}"
  read -rp "  DB 이름 [tiltcheck]: " PGDATABASE; PGDATABASE="${PGDATABASE:-tiltcheck}"
  read -rp "  사용자명 [tiltcheck]: " PGUSER; PGUSER="${PGUSER:-tiltcheck}"
  read -rsp "  비밀번호 (화면에 안 보임): " PGPASSWORD; echo
  read -rp "  SSL [prefer] (prefer / require / disable): " PGSSLMODE; PGSSLMODE="${PGSSLMODE:-prefer}"
  umask 077
  cat > web/config/db.env <<CONF
PGHOST=$PGHOST
PGPORT=$PGPORT
PGDATABASE=$PGDATABASE
PGUSER=$PGUSER
PGPASSWORD=$PGPASSWORD
PGSSLMODE=$PGSSLMODE
CONF
  echo "  → web/config/db.env 저장 (이 파일은 공유·업로드하지 마세요)"
fi
[ -f web/config/db.env ] && echo "DB 연결: 사용 (동기화 켜짐)" || echo "DB 연결: 없음 (앱 화면만, 동기화 꺼짐)"

VERSION="$(cat VERSION 2>/dev/null || echo dev)"
TAG="${VERSION}-$(date +%Y%m%d%H%M%S)"
sed -e "s|__PROJECT__|$PROJECT|g" -e "s|__APP__|$APP|g" -e "s|__TAG__|$TAG|g" -e "s|__HOST__|$HOST|g" \
  values.template.yaml > values.yaml
echo "values.yaml 생성: 앱 $APP, 주소 https://$HOST, 이미지 태그 $TAG"

[ "$DRY" = 1 ] && { echo "(--dry: 배포하지 않음)"; exit 0; }
command -v aic >/dev/null || { echo "aic 명령이 없습니다. AIC CLI를 설치하고 'aic auth login' 후 다시 실행하세요."; exit 1; }
aic config set-context --cluster "$CLUSTER" --project "$PROJECT"
aic app deploy values.yaml
echo
echo "배포 요청 완료. 몇 분 뒤 휴대폰에서 https://$HOST 를 열어 확인하세요."
