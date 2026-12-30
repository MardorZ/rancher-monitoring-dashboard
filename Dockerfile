FROM scratch
ARG TARGETARCH
ARG VERSION
ARG REVISION
LABEL org.opencontainers.image.title="Rancher Monitoring Dashboard" \
      org.opencontainers.image.description="Rancher UI extension catalog for multi-cluster monitoring with Prometheus and VictoriaMetrics." \
      org.opencontainers.image.source="https://github.com/MardorZ/rancher-monitoring-dashboard" \
      org.opencontainers.image.url="https://hub.docker.com/r/mardorz/rancher-monitoring-dashboard" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}"
COPY --chmod=0555 dist/catalog-${TARGETARCH} /catalog
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/catalog"]
