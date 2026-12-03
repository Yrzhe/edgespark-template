#!/bin/bash
# Prod E2E for password access. Usage: e2e.sh <workdir>. Passwords and unlock tokens never printed.
set -u
D=$1; CLI="node $HOME/.claude/skills/agentdraft/agentdraft.mjs"; O=https://humble-puma-3081.edgespark.app
red() { sed -E 's/([?&]k=)[A-Za-z0-9_-]+/\1REDACTED/g'; }
umask 077; openssl rand -base64 18 | tr -d '\n' > $D/pw1; openssl rand -base64 18 | tr -d '\n' > $D/pw2; printf 'definitely-wrong-pw' > $D/pwbad
step() { echo; echo "== $*"; }
step "1. publish --access password"
$CLI publish $D/site --title "PW E2E" --expires 1 --access password --password-file $D/pw1 --json > $D/pub.json 2>$D/pub.err; echo "exit=$?"
SLUG=$(node -e 'const j=require(process.argv[1]);console.log(j.slug)' $D/pub.json)
URL=$(node -e 'const j=require(process.argv[1]);console.log(j.url)' $D/pub.json)
UNLOCK=$(node -e 'const j=require(process.argv[1]);console.log(j.unlock_url||"")' $D/pub.json)
red < $D/pub.json; echo; echo "slug=$SLUG"; echo "unlock_url present: $([ -n "$UNLOCK" ] && echo yes || echo NO)"
code() { curl -s -o $D/body -w '%{http_code}' "$@"; }
marker() { grep -q PW-E2E-MARKER $D/body && echo "page content: yes" || echo "page content: no"; }
step "2. share URL without password"; echo "status=$(code "$URL")"; marker; grep -o 'type="password"' $D/body | head -1
step "3. unlock URL"; rm -f $D/jar; echo "status=$(code -L -c $D/jar -b $D/jar "$UNLOCK")"; marker
UNLOCKPOST="$URL/_unlock"; UNLOCKPOST=${UNLOCKPOST/\/\/_unlock//_unlock}
post() { rm -f $D/jar; code -c $D/jar -b $D/jar -H "Origin: $O" -H "Sec-Fetch-Site: same-origin" --data-urlencode "password@$1" --data-urlencode "next=$2" "$UNLOCKPOST"; }
NEXT=${URL#$O}
step "4. wrong password via form"; echo "status=$(post $D/pwbad "$NEXT")"; grep -o -i 'wrong[^<]*\|incorrect[^<]*' $D/body | head -1
step "5. correct password via form"; echo "status=$(post $D/pw1 "$NEXT")"; echo "follow: status=$(code -c $D/jar -b $D/jar "$URL")"; marker
step "6a. access <slug> --access password (rotate to pw2)"; $CLI access $SLUG --access password --password-file $D/pw2 --json | red; echo
echo "old cookie after rotation: status=$(code -b $D/jar "$URL")"
echo "old password: status=$(post $D/pw1 "$NEXT")"
echo "new password: status=$(post $D/pw2 "$NEXT")"; echo "follow: status=$(code -c $D/jar -b $D/jar "$URL")"; marker
step "6b. access <slug> --access link"; $CLI access $SLUG --access link --json | red; echo
echo "share URL, no cookie: status=$(code "$URL")"; marker
step "7. project with password"
$CLI project new "PW E2E project" --json > $D/proj.json 2>$D/proj.err; echo "exit=$?"; cat $D/proj.json; echo
PSLUG=$(node -e 'const j=require(process.argv[1]);console.log(j.slug)' $D/proj.json)
$CLI access --project $PSLUG --access password --password-file $D/pw1 --json | red; echo
PURL=$(node -e 'const j=require(process.argv[1]);console.log(j.url)' $D/proj.json)
echo "project URL, no cookie: status=$(code "$PURL")"
step "8. publish --draft with creation-only flag"; $CLI publish $D/site --draft $SLUG --access link 2>&1 | red; echo "exit=$?"
step "9. errors guarded"; $CLI access 2>&1; $CLI access $SLUG --project $PSLUG --access link 2>&1; $CLI publish $D/site --draft --access link 2>&1
echo; echo "draft=$SLUG project=$PSLUG"
rm -f $D/pw1 $D/pw2 $D/pwbad $D/jar $D/body
