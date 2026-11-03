#!/bin/sh
set -eu

# Pinned from the official release manifests, not the mutable latest installer.
case "$1" in
  amd64)
    url='https://storage.googleapis.com/antigravity-public/antigravity-cli/1.4.12-4768735748292608/linux-x64/cli_linux_x64.tar.gz'
    checksum='ea01c73b772187bca928852cf96235f0d846d6da5ebdac188b9ae719597465737f325540d483ee5f3f62d151029001713344972a187ddfb98cc7b97f7204b7f4'
    ;;
  arm64)
    url='https://storage.googleapis.com/antigravity-public/antigravity-cli/1.4.12-4768735748292608/linux-arm/cli_linux_arm64.tar.gz'
    checksum='7cae317fb6a02eb387982f06bfb234b366879cf9a80ad8969b571e5a55d1e37a6a5a49cd6b703c0443bb417937cf5e3b14a8c80cb26917ad79eef723a9f374c7'
    ;;
  *) echo 'Unsupported agy architecture' >&2; exit 1 ;;
esac
curl --fail --location --retry 3 "$url" --output /tmp/agy.tar.gz
printf '%s  /tmp/agy.tar.gz\n' "$checksum" | sha512sum --check --strict
tar -xzf /tmp/agy.tar.gz -C /tmp antigravity
install -m 0755 /tmp/antigravity /usr/local/bin/agy
test "$(agy --version)" = '1.4.12'
rm /tmp/agy.tar.gz /tmp/antigravity
