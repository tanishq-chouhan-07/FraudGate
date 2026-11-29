FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev
COPY tsconfig.json ./
COPY src ./src
COPY worker ./worker
COPY data ./data
ENV NODE_ENV=production
CMD ["npx", "tsx", "worker/index.ts"]
