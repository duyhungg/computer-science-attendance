#!/usr/bin/env bash
# One-time preparation of a fresh Ubuntu/Debian VPS: swap + Docker.
# Usage (as root): bash infra/setup-vps.sh [swap_gb]
set -euo pipefail

SWAP_GB="${1:-4}"

if [ -z "$(swapon --show --noheadings)" ]; then
  echo ">> Creating ${SWAP_GB} GB swap"
  fallocate -l "${SWAP_GB}G" /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -w vm.swappiness=10
  echo 'vm.swappiness=10' > /etc/sysctl.d/99-swappiness.conf
fi

if ! command -v docker >/dev/null; then
  echo ">> Installing Docker"
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker

echo ">> Done"
free -h
docker --version
docker compose version
