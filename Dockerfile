# Three images from one file. compose.yaml builds and starts them together.
#
#   web     the page, and the only one that can be reached from outside
#   api     the backend: projects, workers, runs, settings
#   worker  runs the teams: agent programs and the tools they use
#
# web passes requests on to api. api and worker share the volume /data and talk
# only through the database in it.

# ---- (step) build the page
FROM node:22-slim AS page
WORKDIR /app/ui
COPY ui/package.json ui/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY ui/ ./
RUN npm run build

# ---- (step) the Python libraries, exactly as in uv.lock
FROM python:3.13-slim AS libraries
COPY --from=ghcr.io/astral-sh/uv:0.14.0 /uv /usr/local/bin/uv
ENV UV_PYTHON_DOWNLOADS=never UV_LINK_MODE=copy UV_COMPILE_BYTECODE=1
WORKDIR /app
COPY pyproject.toml uv.lock .python-version ./
RUN uv sync --locked --no-dev --no-cache

# ---- (step) Claude Code, a fixed version. To update: change it and build again.
FROM python:3.13-slim AS claude
ARG CLAUDE_VERSION=2.1.358
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates
RUN curl -fsSL https://claude.ai/install.sh -o /tmp/install.sh \
    && bash /tmp/install.sh "$CLAUDE_VERSION" \
    && cp -L /root/.local/bin/claude /usr/local/bin/claude

# ---- (step) what api and worker have in common
FROM python:3.13-slim AS base
# tini passes on stop signals and cleans up ended programs.
RUN apt-get update && apt-get install -y --no-install-recommends tini \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --uid 1000 --create-home app \
    && install -d -o app -g app /data
WORKDIR /app
# Everything that must be kept is in /data.
ENV ORCHESTRATOR_HOME=/data PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
VOLUME /data
ENTRYPOINT ["tini", "--", "/app/.venv/bin/python", "-m", "orchestrator"]
COPY --from=libraries /app/.venv ./.venv

# ==== web
FROM docker.io/nginxinc/nginx-unprivileged:1.30-alpine AS web
# The image fills in ${API_ADDRESS} and the others when it starts.
COPY docker/web.conf.template /etc/nginx/templates/default.conf.template
COPY --from=page /app/orchestrator/static /usr/share/nginx/html
ENV API_ADDRESS=api:8766 WEB_LISTEN=8765 NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1
EXPOSE 8765

# ==== api
FROM base AS api
COPY orchestrator/ ./orchestrator/
COPY templates/ ./templates/
COPY teams/ ./teams/
USER app
# It listens on all addresses of its container. Do not publish its port: there is no login.
ENV ORCHESTRATOR_WITH_RUNNER=no ORCHESTRATOR_LISTEN=0.0.0.0 ORCHESTRATOR_LISTEN_PORT=8766
CMD ["ui"]

# ==== worker: the same program, with everything the teams need
FROM base AS worker
# git, node and npm are for the teams. Claude Code needs bubblewrap and socat to keep its
# login away from the commands it runs.
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates bubblewrap socat \
    && rm -rf /var/lib/apt/lists/*
COPY --from=page /usr/local/bin/node /usr/local/bin/node
COPY --from=page /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx
COPY --from=claude /usr/local/bin/claude /usr/local/bin/claude
COPY orchestrator/ ./orchestrator/
COPY templates/ ./templates/
COPY teams/ ./teams/
USER app
# Claude Code's conversations are kept too: they are needed to resume a run.
ENV CLAUDE_CONFIG_DIR=/data/claude
CMD ["worker"]
