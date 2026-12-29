#!/usr/bin/env bash
# Runs on an Android emulator in CI: install, open, tap "open camera", press volume, collect screenshots + logs.
set -x
PKG=com.mohammedsaud.snapcamera
mkdir -p shots
adb install -r SnapCamera.apk
adb shell pm grant $PKG android.permission.CAMERA
adb shell pm grant $PKG android.permission.RECORD_AUDIO
adb logcat -c
adb shell am start -n $PKG/.MainActivity
sleep 12
adb exec-out screencap -p > shots/1-start.png
adb shell uiautomator dump /sdcard/ui.xml && adb pull /sdcard/ui.xml shots/ui.xml
B=$(python3 - <<'P'
import re
try:
    x = open('shots/ui.xml', encoding='utf-8').read()
    for m in re.finditer(r'<node [^>]*>', x):
        n = m.group(0)
        if 'افتح الكاميرا' in n:
            a, b, c, d = map(int, re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', n).groups())
            print((a + c) // 2, (b + d) // 2); break
except Exception as e:
    pass
P
)
if [ -z "$B" ]; then W=$(adb shell wm size | grep -o '[0-9]*x[0-9]*' | tail -1); B="$(( ${W%x*} / 2 )) $(( ${W#*x} * 67 / 100 ))"; fi
echo "go button: $B"
[ -n "$B" ] && adb shell input tap $B
sleep 12
adb exec-out screencap -p > shots/2-camera.png
adb shell input keyevent KEYCODE_VOLUME_UP
sleep 8
adb exec-out screencap -p > shots/3-after-volume.png
adb logcat -d > shots/logcat-full.txt
grep -E "SnapCam|chromium|AndroidRuntime|FATAL|cr_" shots/logcat-full.txt | tail -400 > shots/logcat.txt
exit 0
