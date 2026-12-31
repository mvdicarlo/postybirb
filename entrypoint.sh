#! /usr/bin/bash
set -o pipefail

# `docker stop` only tells this script: pass it on, and wait until PostyBirb has closed
trap 'pkill --oldest --exact PostyBirb; wait %1; exit $?' TERM INT

xvfb-run --auto-servernum --server-args="-screen 0 1280x960x24" ./PostyBirb --headless --no-sandbox |& grep --line-buffered -v -E "ERROR:viz_main_impl|ERROR:dbus/object_proxy|ERROR:dbus/bus|ERROR:content/browser/browser_main_loop|ERROR:gles2_cmd_decoder_passthrough|ERROR:gl_utils|assertion 'G_IS_OBJECT \(object\)' failed" &
wait %1
