FROM oven/bun:1.3.14
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile
ENV NODE_ENV=production ARRAONA_HOST=0.0.0.0 PORT=2567
EXPOSE 2567
HEALTHCHECK --interval=30s --timeout=3s --start-period=30s --retries=3 CMD bun -e 'const r = await fetch("http://127.0.0.1:2567/health"); if (!r.ok) process.exit(1)' || exit 1
CMD ["bun", "apps/server/src/global.ts", "/world-root"]
