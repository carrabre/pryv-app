#!/usr/bin/env bash
# Makes the keys of the native test: a certificate authority, a server certificate and Clerk's token key.
# Needs OpenSSL 1.1.1 or newer: Apple's own openssl is another program. usage: keys.sh <folder>
set -euo pipefail
mkdir -p "$1" && cd "$1"
ec=(-newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes)
openssl req -x509 "${ec[@]}" -days 30 -keyout ca.key -out ca.pem -subj '/CN=Pryv native test CA'
openssl req "${ec[@]}" -keyout key.pem -out request.pem -subj '/CN=Pryv native test'
cat > extensions <<'END'
subjectAltName=DNS:api.pryv.ai,DNS:clerk.pryv.test,IP:127.0.0.1,IP:10.0.2.2
basicConstraints=critical,CA:FALSE
extendedKeyUsage=serverAuth
END
openssl x509 -req -in request.pem -CA ca.pem -CAkey ca.key -CAcreateserial -days 30 -extfile extensions -out cert.pem
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out clerk.key
openssl pkey -in clerk.key -pubout -out clerk.pub
