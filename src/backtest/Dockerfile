FROM golang:1.26.12-alpine@sha256:4d2cf55d41880773be5cf6ad35fbdd53d3555d44e476a7892594482eac973bbe AS builder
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
