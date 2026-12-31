# Scheduled PostgreSQL backups to S3-compatible storage.
# PG_VERSION must be >= the server's major version (backup-db.sh checks this).
ARG PG_VERSION=17
FROM postgres:${PG_VERSION}-alpine

RUN apk add --no-cache bash curl jq aws-cli age openssl \
    && curl -fsSL https://storage.yandexcloud.net/cloud-certs/CA.pem \
        -o /usr/local/share/yandex-cloud-ca.pem \
    && mkdir -p /var/log/backup /var/lib/backup-state \
    && chown postgres:postgres /var/log/backup /var/lib/backup-state

COPY backup-db.sh backup-loop.sh healthcheck.sh /usr/local/bin/
RUN chmod 755 /usr/local/bin/backup-db.sh /usr/local/bin/backup-loop.sh /usr/local/bin/healthcheck.sh

# Yandex Managed PostgreSQL root CA for sslmode=verify-full. The checksum
# settings stop aws-cli >= 2.23 from sending headers some S3-compatible stores reject.
ENV PGSSLROOTCERT=/usr/local/share/yandex-cloud-ca.pem \
    AWS_REQUEST_CHECKSUM_CALCULATION=when_required \
    AWS_RESPONSE_CHECKSUM_VALIDATION=when_required

USER postgres
WORKDIR /tmp

HEALTHCHECK --interval=5m --timeout=10s --start-period=1m CMD ["healthcheck.sh"]
ENTRYPOINT ["backup-loop.sh"]
