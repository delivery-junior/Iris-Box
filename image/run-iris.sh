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

export CLASSPATH=/system/etc/iris-ex/Iris.apk
exec app_process / party.qwer.iris.Main >> "$STATE/iris.log" 2>&1
