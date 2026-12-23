# Build from the generated dist/railway context alone. No Git login, project-specific build tokens or app secret.
FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS base
FROM base AS runtime-binary
WORKDIR /build
# Integrity is from the project pnpm-lock.yaml. No unpinned installer or lifecycle scripts.
RUN node --input-type=module -e 'import {writeFileSync} from "node:fs"; import {createHash} from "node:crypto"; if(process.arch!=="x64"||process.platform!=="linux")throw Error("linux/amd64 required"); const res=await fetch("https://registry.npmjs.org/@cloudflare/workerd-linux-64/-/workerd-linux-64-1.20261207.1.tgz",{redirect:"error"});if(!res.ok)throw Error("Download failed"); const bytes=Buffer.from(await res.arrayBuffer()); if(createHash("sha512").update(bytes).digest("base64")!=="Qd+FSYICDSqzPAQZ0MZFD1zlItH9WFq8fA37sHAQeeqqk/wHF+1FFNHHpYooS7bep8UkYcRCWedI7Yv18ghXtQ==")throw Error("Wrong workerd package");writeFileSync("runtime.tgz",bytes)' \
 && tar -xzf runtime.tgz package/bin/workerd \
 && chmod 0555 package/bin/workerd \
 && ./package/bin/workerd --version | grep -F '2026-12-07'

FROM base AS app
LABEL org.opencontainers.image.source="https://github.com/Golps/WatchSesh" \
      org.opencontainers.image.version="1.6.1" \
      org.opencontainers.image.revision="c069d01e5cc21e5b1198f2df3e56908c0b8c515c"
# The slim base has no system trust store. workerd checks it during startup.
# Materialize the public Mozilla CA set from this exact pinned Node release only.
RUN node -e 'const fs=require("node:fs"),tls=require("node:tls"),{X509Certificate}=require("node:crypto"); const roots=tls.rootCertificates; if(roots.length<100||!roots.every(c=>new X509Certificate(c).ca)) throw Error("Unexpected Node trust store"); fs.mkdirSync("/etc/ssl/certs",{recursive:true});fs.writeFileSync("/etc/ssl/certs/ca-certificates.crt",roots.join("\n")+"\n",{flag:"wx",mode:0o644}); console.log("Trusted public roots",roots.length)'
WORKDIR /srv
COPY --from=runtime-binary /build/package/bin/workerd /usr/local/bin/workerd
COPY --chown=0:0 payload/ ./payload/
COPY --chown=0:0 runtime/ ./runtime/
COPY --chown=0:0 payload-lock.json LICENSE ./
RUN echo 'dcf92a13fe42552147cc44db61e5a6e792cb1c9b86d63539869b2c8d95aa3345  payload-lock.json' | sha256sum -c - \
 && chmod -R a=rX /srv && node runtime/verify.mjs
# The entry process prepares /data/watchsesh and drops privileges before either listener starts.
ENTRYPOINT ["node","/srv/runtime/start.mjs"]
