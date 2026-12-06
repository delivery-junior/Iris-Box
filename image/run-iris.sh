#!/system/bin/sh
# Iris-EX 실행. 설정은 /data/iris-ex/env (KEY=VALUE, iris-box CLI 가 씁니다) 에서 읽습니다.
STATE=/data/iris-ex
mkdir -p "$STATE"
chmod 700 "$STATE"

export IRIS_WORK_DIR="$STATE/work"
export IRIS_CONFIG_PATH="$STATE/config.json"

if [ -f "$STATE/env" ]; then
    # 주석과 빈 줄을 뺀 KEY=VALUE 만 받는다.
    while IFS= read -r line || [ -n "$line" ]; do
        case "$line" in
            ''|'#'*) continue ;;
            IRIS_*=*|KAKAOTALK_*=*) export "$line" ;;
        esac
    done < "$STATE/env"
fi

# 카카오톡이 아직 없으면 Iris 는 DB 를 찾지 못해 끝난다. init 이 바로 다시 띄우지 않게 기다린다.
while [ ! -d /data/data/com.kakao.talk/databases ]; do
    sleep 5
done

# 로그가 끝없이 커지지 않게, 시작할 때마다 크기를 보고 5 MB 를 넘으면 iris.log.1 로 넘긴다 (한 세대만 남김).
# 데몬이 파일을 열어 둔 채 쓰므로 실행 중에는 돌리지 않는다 — 다음 (재)시작 때 돌린다.
LOG="$STATE/iris.log"
LOG_MAX=5242880
if [ -f "$LOG" ]; then
    size=$(wc -c < "$LOG")
    # wc 출력 앞의 공백을 버리려고 일부러 따옴표 없이 쓴다.
    if [ ${size:-0} -gt $LOG_MAX ]; then
        mv -f "$LOG" "$LOG.1"
    fi
fi

export CLASSPATH=/system/etc/iris-ex/Iris.apk
exec app_process / party.qwer.iris.Main >> "$LOG" 2>&1
