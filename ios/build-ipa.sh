#!/usr/bin/env bash
# IPA без подписи Apple. Запускается на Mac из корня проекта после `vite build` и `node ios/sync.mjs`.
# VARIANT=app    обычная сборка
# VARIANT=probe  то же приложение и виджет, который показывает, пережила ли подпись App Group
set -euo pipefail

VARIANT="${VARIANT:-app}"
VERSION="${VERSION:-0.0.0}"
BUILD="${BUILD:-1}"
[[ "$VARIANT" == app || "$VARIANT" == probe ]] || { echo "Неизвестный вариант: $VARIANT" >&2; exit 1; }
[[ "$VERSION" =~ ^[0-9]+(\.[0-9]+){0,2}$ && "$BUILD" =~ ^[0-9]+$ ]] || { echo "Неверная версия" >&2; exit 1; }

products=build/Build/Products/Release-iphoneos

compile() {
  local scheme="$1"
  shift
  xcodebuild build -quiet \
    -project ios/App/App.xcodeproj \
    -scheme "$scheme" \
    -configuration Release \
    -destination 'generic/platform=iOS' \
    -derivedDataPath build \
    CODE_SIGNING_ALLOWED=NO \
    MARKETING_VERSION="$VERSION" \
    CURRENT_PROJECT_VERSION="$BUILD" \
    "$@"
}

xcodebuild -version
rm -rf build out
mkdir -p out/Payload

if [[ "$VARIANT" == probe ]]; then
  # Своя переменная: её читает только цель App. SWIFT_ACTIVE_COMPILATION_CONDITIONS из командной строки заменила бы
  # значение и у пакетов SPM, они остались бы без SWIFT_PACKAGE, и Capacitor не скомпилировался бы.
  compile App ORBITA_CONDITIONS=ORBITA_PROBE
  compile OrbitaProbe
else
  compile App
fi

app=out/Payload/App.app
cp -R "$products/App.app" "$app"
plutil -lint "$app/Info.plist"
test -f "$app/public/index.html"
test -f "$app/capacitor.config.json"

if [[ "$VARIANT" == probe ]]; then
  # Виджет вкладывается здесь, а не в проекте: сломанная проба не должна мешать обычной сборке.
  mkdir -p "$app/PlugIns"
  cp -R "$products/OrbitaProbe.appex" "$app/PlugIns/"
  # Подпись без сертификата. AltStore и SideStore узнают из неё, что приложению нужна App Group,
  # и заменяют её настоящей. Порядок изнутри наружу.
  for target in "$app/PlugIns/OrbitaProbe.appex" "$app"; do
    codesign --force --sign - --entitlements ios/App/Probe/Probe.entitlements "$target"
  done
  codesign --verify --deep --strict "$app"
  codesign -d --entitlements - "$app"
fi

(cd out && zip -qry "Orbita-$VARIANT-$VERSION-$BUILD.ipa" Payload)
rm -rf out/Payload
ls -lh out
