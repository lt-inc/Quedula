FROM node:20-alpine AS builder
WORKDIR /app

COPY package*.json ./
RUN npm install

COPY . .
# Studio tab: LT-Inc builds of two open-source editors, unpacked from studio-assets/ (see scripts/unpack-studio.sh)
RUN apk add --no-cache unzip && sh scripts/unpack-studio.sh
RUN npm run build

# ----

FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production

COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public

EXPOSE 3000

CMD ["node", "server.js"]
