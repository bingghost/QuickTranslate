#!/bin/sh
set -eu

usage() {
  echo '用法：sh install-helper.sh <install|uninstall> [--apps-dir 绝对路径] [--chrome-dir 绝对路径]' >&2
  exit 2
}

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

[ "$#" -gt 0 ] || usage
action=$1
shift
case "$action" in install|uninstall) ;; *) usage ;; esac
apps_dir="$HOME/Applications"
chrome_dir="$HOME/Library/Application Support/Google/Chrome"
while [ "$#" -gt 0 ]; do
  [ "$#" -ge 2 ] || usage
  case "$1" in
    --apps-dir) apps_dir=$2 ;;
    --chrome-dir) chrome_dir=$2 ;;
    *) usage ;;
  esac
  shift 2
done
case "$apps_dir" in /*) ;; *) usage ;; esac
case "$chrome_dir" in /*) ;; *) usage ;; esac
apps_dir=${apps_dir%/}
chrome_dir=${chrome_dir%/}
[ -n "$apps_dir" ] && [ -n "$chrome_dir" ] || usage

bundle_id=com.huayue.translate.helper
host=com.huayue.translate
origin=chrome-extension://mbdmafljahihjiniobcpdccfjkodikjm/
app_name='快译本机助手.app'
app="$apps_dir/$app_name"
legacy_app="$apps_dir/划阅本机助手.app"
binary='Contents/MacOS/HuaYueHelper'
host_dir="$chrome_dir/NativeMessagingHosts"
registration="$host_dir/$host.json"
script_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)

plist_value() {
  /usr/bin/plutil -extract "$1" raw -o - "$2" 2>/dev/null
}

is_helper_bundle() {
  [ -d "$1" ] && [ ! -L "$1" ] &&
    [ "$(plist_value CFBundleIdentifier "$1/Contents/Info.plist")" = "$bundle_id" ] &&
    /usr/bin/codesign --verify --strict -R="identifier \"$bundle_id\"" "$1" 2>/dev/null
}

if [ -f "$registration" ] && [ ! -L "$registration" ] &&
  [ "$(plist_value path "$registration")" = "$legacy_app/$binary" ]; then
  app="$legacy_app"
elif [ ! -e "$registration" ] && [ ! -e "$app" ] && is_helper_bundle "$legacy_app"; then
  app="$legacy_app"
fi
executable="$app/$binary"

if [ -e "$app" ] || [ -L "$app" ]; then
  is_helper_bundle "$app" || fail "目标位置已有无法识别的应用：$app"
fi
if [ -e "$registration" ] || [ -L "$registration" ]; then
  [ -f "$registration" ] && [ ! -L "$registration" ] &&
    [ "$(plist_value name "$registration")" = "$host" ] &&
    [ "$(plist_value path "$registration")" = "$executable" ] &&
    [ "$(plist_value type "$registration")" = stdio ] &&
    [ "$(plist_value allowed_origins.0 "$registration")" = "$origin" ] &&
    ! plist_value allowed_origins.1 "$registration" >/dev/null ||
    fail "现有 Chrome 注册归属不同，请先确认：$registration"
fi

if [ "$action" = uninstall ]; then
  if [ -f "$registration" ]; then /bin/rm "$registration"; fi
  if [ -d "$app" ]; then /bin/rm -r "$app"; fi
  printf '%s\n' '快译本机助手已卸载。要删除已存密钥，请在卸载前从助手窗口操作。'
  exit 0
fi

source_app="$script_dir/$app_name"
is_helper_bundle "$source_app" || fail '安装包中的本机助手校验失败。'
/bin/mkdir -p "$apps_dir" "$host_dir"
staging=$(/usr/bin/mktemp -d "$apps_dir/.huayue-install.XXXXXXXX")
new_manifest=''
swapped=0
done=0
cleanup() {
  if [ "$done" -eq 0 ]; then
    if [ "$swapped" -eq 1 ]; then /bin/mv "$app" "$staging/failed.app" || return; fi
    if [ -d "$staging/previous.app" ]; then /bin/mv "$staging/previous.app" "$app" || return; fi
  fi
  if [ -n "$new_manifest" ] && [ -f "$new_manifest" ]; then /bin/rm "$new_manifest"; fi
  /bin/rm -r "$staging"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
/usr/bin/ditto "$source_app" "$staging/$app_name"
is_helper_bundle "$staging/$app_name" || fail '复制后的本机助手校验失败。'
new_manifest=$(/usr/bin/mktemp "$host_dir/.huayue-host.XXXXXXXX")
/usr/bin/plutil -create xml1 "$new_manifest"
/usr/bin/plutil -insert name -string "$host" "$new_manifest"
/usr/bin/plutil -insert description -string '快译本机助手' "$new_manifest"
/usr/bin/plutil -insert path -string "$executable" "$new_manifest"
/usr/bin/plutil -insert type -string stdio "$new_manifest"
/usr/bin/plutil -insert allowed_origins -json '[]' "$new_manifest"
/usr/bin/plutil -insert allowed_origins.0 -string "$origin" "$new_manifest"
/usr/bin/plutil -convert json "$new_manifest"
if [ -d "$app" ]; then /bin/mv "$app" "$staging/previous.app"; fi
/bin/mv "$staging/$app_name" "$app"
swapped=1
/bin/mv -f "$new_manifest" "$registration"
done=1
printf '本机助手已安装：%s\nChrome 注册：%s\n' "$app" "$registration"
