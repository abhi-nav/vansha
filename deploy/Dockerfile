# The app is built before it is sent here; this only installs the few packages it runs on.
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY server/dist ./dist
COPY web/dist ../web/dist
USER node
EXPOSE 4000
CMD ["node", "dist/index.js"]
