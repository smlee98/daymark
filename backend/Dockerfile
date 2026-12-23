FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

# build tools kept for safe first build of native wheels (asyncpg/cryptography/argon2)
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential libpq-dev \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install -r requirements.txt

COPY . .

EXPOSE 8000
# compose overrides command to run migrations first; this is the default
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
