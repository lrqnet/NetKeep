FROM golang:1.27.5-alpine@sha256:116c17d8c68fa18fe4d06e6701246279c4640780f2b45d91282fa33b3bc8e3b1 AS build

WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY main.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /device-simulator .

FROM scratch

COPY --from=build /device-simulator /usr/local/bin/device-simulator

USER 30001:30001

EXPOSE 2222

HEALTHCHECK --interval=5s --timeout=3s --retries=20 CMD ["/usr/local/bin/device-simulator", "healthcheck"]

ENTRYPOINT ["/usr/local/bin/device-simulator"]
