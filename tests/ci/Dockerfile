# CI's Linux for the browser tests (see blackbox.sh): Ubuntu 24.04 like GitHub's ubuntu-latest,
# Node 22, the runner's tools the tests use (jq, unzip, zip, git, poppler-utils), and Chromium
# with its system packages and fonts installed exactly as .github/workflows/test.yml does
# (npx playwright install --with-deps chromium), PowerShell 7 like the runner has (record.ps1), and BSD awk (macOS's).
FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl gnupg git jq unzip zip poppler-utils original-awk \
 && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
 && apt-get install -y --no-install-recommends nodejs \
 && curl -fsSL -o /tmp/ms.deb https://packages.microsoft.com/config/ubuntu/24.04/packages-microsoft-prod.deb && dpkg -i /tmp/ms.deb && rm /tmp/ms.deb \
 && apt-get update && apt-get install -y --no-install-recommends powershell && rm -rf /var/lib/apt/lists/*
WORKDIR /deps
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts && npx playwright install --with-deps chromium && rm -rf /var/lib/apt/lists/*
