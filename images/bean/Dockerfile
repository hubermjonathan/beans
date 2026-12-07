FROM node:26-trixie-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates chromium git ripgrep \
  && rm -rf /var/lib/apt/lists/*

ARG CLAUDE_CODE_VERSION=2.1.337
ARG CODEX_VERSION=0.174.0
ARG PLAYWRIGHT_MCP_VERSION=0.0.86
RUN npm install --global \
    @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} \
    @openai/codex@${CODEX_VERSION} \
    @playwright/mcp@${PLAYWRIGHT_MCP_VERSION} \
  && npm cache clean --force

ENV DISABLE_AUTOUPDATER=1
COPY CLAUDE.md /etc/claude-code/CLAUDE.md
RUN mkdir /home/node/shared && chown node:node /home/node/shared
USER node
WORKDIR /home/node
CMD ["sleep", "infinity"]
