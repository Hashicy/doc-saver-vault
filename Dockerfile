FROM node:20-alpine AS base
WORKDIR /app

# Install dependencies
COPY package.json package-lock.json ./
RUN npm ci

# Copy application source
COPY . .

# Pass build-time placeholders only for `npm run build` so they are NOT
# baked into the runtime container environment.
RUN DATABASE_URL="postgresql://build:build@localhost:5432/build?schema=public" \
    BETTER_AUTH_SECRET="build-placeholder-secret-replace-at-runtime-32ch" \
    npm run build

ENV NODE_ENV=production
EXPOSE 3000

CMD ["npm", "start"]
