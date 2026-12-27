# Локальный MCP-сервер AppCommons в контейнере: так его запускают и проверяют каталоги вроде Glama.
# Людям проще npx (README, «For AI agents (MCP)»): из контейнера сервер видит Linux, а не ваш компьютер,
# и download_app сохраняет файлы внутри контейнера.
#
#   docker build -t appcommons-mcp .
#   docker run -i --rm appcommons-mcp
FROM node:22-alpine
WORKDIR /app
COPY package.json LICENSE ./
# Зависимостей у сервера нет, npm install не нужен
COPY scripts ./scripts
USER node
ENTRYPOINT ["node", "scripts/mcp.mjs"]
