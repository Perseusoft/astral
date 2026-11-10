# prism-service — build context is the REPO ROOT (see docker-compose.yml):
#   docker build -f crates/prism-service/Dockerfile -t astral-prism .
#
# Two stages. The builder compiles only the three crates this binary needs;
# the workspace manifest lists Tauri apps and mobile crates whose sources are
# not copied in, so the members list is trimmed to what is here before cargo
# reads it. The runtime image is Debian slim with CA certificates — the
# service makes outbound TLS connections to arbitrary public sites.

FROM rust:1-bookworm AS builder
WORKDIR /build

# `Cargo.lock` is gitignored in this repository, so a clean clone has none;
# the glob makes it optional and cargo resolves a fresh one in the builder,
# which is how every other Rust build of this repo already works.
COPY Cargo.toml Cargo.loc[k] ./
COPY crates/prism/ crates/prism/
COPY crates/uadp-client/ crates/uadp-client/
COPY crates/prism-service/ crates/prism-service/

# Keep only the members present in this context: every member line except
# the three crates above is dropped, so a crate added to the workspace later
# cannot break this build. The `[workspace.dependencies]` table stays intact,
# which is what the crates' `.workspace = true` entries read.
RUN sed -i -E \
    -e '/^[[:space:]]*"(apps|crates|xtask)[^"]*",[[:space:]]*$/{/"crates\/(prism|prism-service|uadp-client)",/!d}' \
    Cargo.toml \
    && sed -n '/^members/,/^]/p' Cargo.toml

RUN cargo build --release -p prism-service

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*
COPY --from=builder /build/target/release/prism-service /usr/local/bin/prism-service

ENV PRISM_BIND=0.0.0.0:47894
EXPOSE 47894
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
    CMD curl -fsS http://127.0.0.1:47894/health || exit 1
CMD ["prism-service"]
