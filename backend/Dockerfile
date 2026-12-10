FROM python:3.11-slim

ARG PIP_INDEX_URL=https://pypi.org/simple

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

COPY requirements.txt .
RUN pip install --no-cache-dir -i "${PIP_INDEX_URL}" --upgrade pip \
    && pip install --no-cache-dir -i "${PIP_INDEX_URL}" -r requirements.txt

COPY app ./app
COPY sql ./sql

EXPOSE 8000

CMD ["sh", "-c", "python -m app.phase2_migration && SWALLOWCARE_SKIP_STARTUP_MIGRATION=1 exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 2"]
