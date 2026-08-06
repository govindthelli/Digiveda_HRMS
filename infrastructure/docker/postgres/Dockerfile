FROM postgres:16-alpine@sha256:16bc17c64a573ef34162af9298258d1aec548232985b33ed7b1eac33ba35c229

RUN apk add --no-cache openssl

COPY infrastructure/docker/postgres/postgresql.conf /etc/postgresql/postgresql.conf
COPY infrastructure/docker/postgres/sync-postgres-password.sh /usr/local/bin/sync-postgres-password.sh

RUN chmod 755 /usr/local/bin/sync-postgres-password.sh
