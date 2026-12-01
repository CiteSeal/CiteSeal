FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY protocol ./protocol
USER node
EXPOSE 8787
# Node 24 runs TypeScript directly, so there is no build step.
CMD ["node", "src/index.ts"]
