FROM golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS builder
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -o backtest ./cmd/backtest

# Alpine rather than scratch: the healthcheck probes with its wget.
FROM alpine:3.25.1@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e
WORKDIR /app
RUN addgroup -S appgroup && adduser -S appuser -G appgroup
COPY --from=builder /app/backtest .
USER appuser
EXPOSE 8090
HEALTHCHECK --interval=5s --timeout=3s --retries=5 CMD ["wget", "-qO-", "http://localhost:8090/health"]
CMD ["./backtest"]
