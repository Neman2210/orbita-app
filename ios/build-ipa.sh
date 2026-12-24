#!/usr/bin/env bash
# IPA без сертификата Apple. Запускается на Mac из корня проекта после `vite build` и `node ios/sync.mjs`.
set -euo pipefail

VERSION="${VERSION:-0.0.0}"
BUILD="${BUILD:-1}"
[[ "$VERSION" =~ ^[0-9]+(\.[0-9]+){0,2}$ && "$BUILD" =~ ^[0-9]+$ ]] || { echo "Неверная версия" >&2; exit 1; }

xcodebuild -version
rm -rf build out
mkdir -p out/Payload

# Виджеты собираются вместе с приложением: это его зависимость, и Xcode сам кладёт их в PlugIns.
xcodebuild build -quiet \
  -project ios/App/App.xcodeproj \
  -scheme App \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -derivedDataPath build \
  CODE_SIGNING_ALLOWED=NO \
  MARKETING_VERSION="$VERSION" \
  CURRENT_PROJECT_VERSION="$BUILD"

app=out/Payload/App.app
widgets="$app/PlugIns/OrbitaWidgets.appex"
cp -R build/Build/Products/Release-iphoneos/App.app "$app"
plutil -lint "$app/Info.plist" "$widgets/Info.plist"
test -f "$app/public/index.html"
test -f "$app/capacitor.config.json"

# Чего без проверки не видно до самого телефона: шрифт не вложен, «Изменить виджет» пустой.
for name in Commissioner-Regular.ttf Commissioner-SemiBold.ttf Commissioner-Bold.ttf OFL.txt; do test -f "$widgets/$name"; done
test -d "$widgets/Metadata.appintents"
# Формат описаний принадлежит Xcode и может смениться, поэтому здесь только предупреждение.
for name in PaletteOption NextLessonOptions ScheduleOptions PlanOptions DeadlinesOptions LaunchOptions BoardOptions BoardOption MarkErrand; do
  grep -rq "$name" "$widgets/Metadata.appintents" || echo "::warning::В описаниях виджетов не нашлось $name"
done

# Подпись без сертификата и без прав, изнутри наружу. Настоящую ставит Sideloadly и сама даёт приложению и
# виджетам общую группу связки ключей.
for target in "$widgets" "$app"; do codesign --force --sign - "$target"; done
codesign --verify --deep --strict "$app"

(cd out && zip -qry "Orbita-$VERSION-$BUILD.ipa" Payload)
rm -rf out/Payload
ls -lh out
