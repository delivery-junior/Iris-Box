#!/system/bin/sh
# 컨테이너를 처음 띄웠을 때 한 번만 하는 설정.
STATE=/data/iris-ex
MARK="$STATE/.firstboot-done"
mkdir -p "$STATE"
chmod 700 "$STATE"
[ -f "$MARK" ] && exit 0

# 화면이 꺼지지 않게, 한국어·서울 시간대로.
settings put system screen_off_timeout 2147483647
settings put global stay_on_while_plugged_in 7
setprop persist.sys.locale ko-KR
setprop persist.sys.timezone Asia/Seoul

date > "$MARK"
