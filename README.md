# TILT CHECK 사내 배포 묶음

사내 플랫폼(AIC)에 TILT CHECK를 올리는 묶음입니다. 앱 화면과 동기화 서버가 컨테이너 하나로 함께 돌아갑니다.
빌드할 때 외부 패키지를 받지 않으므로 폐쇄망에서도 빌드됩니다(Python 기본 이미지만 필요).

| 파일 | 내용 |
|---|---|
| `deploy.sh` | 배포 스크립트 (values.yaml 생성 → `aic app deploy`) |
| `values.template.yaml` | AIC 배포 설정 틀 (deploy.sh가 값을 채움) |
| `web/Dockerfile` | 컨테이너 빌드 설정 (`python:3.12-slim`) |
| `web/server.py`, `web/pgmini.py` | 앱 화면 + 동기화 API + PostgreSQL 연결 (표준 라이브러리만 사용) |
| `web/site/` | 앱 화면 파일 (휴대폰이 내려받는 PWA) |
| `VERSION` | 앱 버전 |

## 처음 배포

워크스페이스 터미널에서:

```bash
cd ~/tilt-check-intranet
aic auth login                 # 처음 한 번
bash deploy.sh                 # 프로젝트 ID, 클러스터, 도메인(FQDN)을 물어 deploy.conf에 저장
```

몇 분 뒤 휴대폰 Chrome에서 `https://<도메인>`을 열어 확인합니다.

## DB 연결 (측정 기록을 사내 DB로 모으기)

```bash
bash deploy.sh --db            # DB 호스트·포트·DB 이름·사용자·비밀번호를 물어 web/config/db.env에 저장 후 배포
```

- 연결되면 휴대폰 앱이 이 서버를 자동으로 동기화 대상으로 잡습니다(설정 입력 불필요).
- 측정·PIECE를 저장하고 몇 초 뒤, 앱을 다시 열 때, 2분마다 자동으로 올라갑니다.
- `web/config/db.env`에는 비밀번호가 들어 있습니다. 공유 폴더·GitHub에 올리지 마세요.

## 사무실에서 기록 보기

DB의 `tc_measurements` 뷰에 측정 1건이 1행으로 정리되어 있습니다.

```sql
SELECT measured_at_kst, hull_no, block_no, piece_no, bracket_type, kind, verdict,
       theta_deg, front_back_mm, left_right_mm, inspector
FROM tc_measurements ORDER BY measured_at_kst DESC;
```

원본은 `tc_items`(엔티티별 JSON), 사진은 `tc_blobs`에 있습니다.

## 업데이트

새 묶음 zip을 같은 위치에 덮어 풀고 `bash deploy.sh`를 실행합니다.
`deploy.conf`와 `web/config/db.env`는 묶음에 없으므로 그대로 유지됩니다.

## 문제 해결

| 증상 | 확인 |
|---|---|
| 빌드에서 `python:3.12-slim`을 받지 못함 | `web/Dockerfile`의 `FROM`을 사내 레지스트리의 Python 3.9 이상 이미지로 바꿈 |
| 앱은 열리는데 동기화 안 됨 | `https://<도메인>/healthz` 의 `db`, `dbError` 값 |
| 휴대폰에서 인증서 오류 | 배포 직후 몇 분 기다린 뒤 다시 열기. 계속되면 플랫폼 관리자에게 도메인 인증서 확인 요청 |
