# Build context: be/
FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd/ ./cmd/
COPY internal/ ./internal/
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/naebalus ./cmd/naebalus

FROM alpine:3.22
# ffmpeg: ffprobe for duration and ffmpeg for thumbnails; tzdata/ca-certificates for TLS to TikTok.
RUN apk add --no-cache ffmpeg ca-certificates tzdata \
    && adduser -D -u 10001 app
COPY --from=build /out/naebalus /usr/local/bin/naebalus
USER app
EXPOSE 8000
ENTRYPOINT ["/usr/local/bin/naebalus"]
