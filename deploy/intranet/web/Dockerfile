# TILT CHECK 사내 서버 — 표준 라이브러리만 사용 (빌드 중 pip·npm 설치 없음, 폐쇄망 빌드용)
# 빌드 때 이 이미지를 못 받으면, 사내 레지스트리에 있는 Python 3.9 이상 이미지 이름으로 바꾸세요.
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 PORT=8080 SITE_DIR=/app/site
WORKDIR /app
COPY server.py pgmini.py ./
COPY site/ ./site/
# config/db.env 는 values.yaml에 환경 변수를 넣을 수 없을 때만 deploy.sh 가 만듭니다
COPY config/ ./config/

USER 10001
EXPOSE 8080
CMD ["python", "/app/server.py"]
