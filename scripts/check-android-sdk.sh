#!/usr/bin/env bash
# Fails unless the native Android SDK version this package asks for is on Maven Central. Without
# it, no Android app that installs the package can build.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
version="$(sed -n "s/.*safeExtGet('kiroraAndroidSdkVersion', '\([^']*\)').*/\1/p" "$root/android/build.gradle")"
if [ -z "$version" ]; then
  echo "No kiroraAndroidSdkVersion in android/build.gradle" >&2
  exit 1
fi
for artifact in android-sdk android-sdk-push; do
  url="https://repo1.maven.org/maven2/io/kirora/$artifact/$version/$artifact-$version.pom"
  if ! curl --fail --silent --show-error --location --max-time 30 --retry 3 --output /dev/null "$url"; then
    echo "io.kirora:$artifact:$version isn't on Maven Central: release the Android SDK first" >&2
    exit 1
  fi
done
echo "io.kirora:android-sdk and android-sdk-push $version are on Maven Central"
