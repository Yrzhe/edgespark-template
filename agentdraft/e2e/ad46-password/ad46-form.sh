#!/bin/bash
# Form unlock checks on an existing draft. Usage: form.sh <workdir> <draft-slug>
set -u
D=$1; SLUG=$2; CLI="node $HOME/.claude/skills/agentdraft/agentdraft.mjs"; O=https://humble-puma-3081.edgespark.app
URL="$O/api/public/d/$SLUG/"; NEXT="/api/public/d/$SLUG/"; POSTURL="${URL}_unlock"
umask 077; openssl rand -base64 18 | tr -d '\n' > $D/pw1; openssl rand -base64 18 | tr -d '\n' > $D/pw2; printf 'definitely-wrong-pw' > $D/pwbad
code() { curl -s -o $D/body -w '%{http_code}' "$@"; }
marker() { grep -q PW-E2E-MARKER $D/body && echo "page content: yes" || echo "page content: no"; }
post() { rm -f $D/jar; code -c $D/jar -b $D/jar -H "Origin: $O" -H "Sec-Fetch-Site: same-origin" --data-urlencode "password@$1" --data-urlencode "next=$NEXT" "$POSTURL"; }
echo "== F1. set password pw1 on $SLUG"; $CLI access $SLUG --access password --password-file $D/pw1 | sed -E 's/([?&]k=)[A-Za-z0-9_-]+/\1REDACTED/g'
echo "share URL: status=$(code "$URL")"; marker
echo "== F2. wrong password: status=$(post $D/pwbad)"; grep -c 'aria-invalid="true"' $D/body | sed 's/^/gate marks field invalid: /'
echo "== F3. correct password: status=$(post $D/pw1) (302 expected)"; echo "with cookie, following redirects: status=$(code -L -b $D/jar "$URL")"; marker
cp $D/jar $D/jar-old
echo "== F4. rotate to pw2"; $CLI access $SLUG --access password --password-file $D/pw2 >/dev/null && echo rotated
echo "old cookie: status=$(code -b $D/jar-old "$URL")"; marker
echo "old password: status=$(post $D/pw1)"
echo "new password: status=$(post $D/pw2)"; echo "with cookie, following redirects: status=$(code -L -b $D/jar "$URL")"; marker
echo "== F5. browser"; (cd ~/Downloads/manual-library/project/edgespark-workspace/edgespark-template/agentdraft/web && NODE_PATH=$PWD/node_modules node $D/browser.mjs "$URL" $D/pw2 $D)
rm -f $D/pw1 $D/pw2 $D/pwbad $D/jar $D/jar-old $D/body
