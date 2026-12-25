#!/bin/bash
# Puts Dolibarr on this machine beside 知筑 (docs/ERP.md 2.8). Run as root:
#   bash deploy/dolibarr/install.sh erp.example.co.jp
# Safe to run again: secrets and data that exist are kept. Passwords are made here and never printed;
# "dolibarr-admin-password" sets the administrator's own.
set -euo pipefail
HOST=${1:-}
[[ $HOST =~ ^[a-z0-9.-]+$ ]] || { echo "usage: install.sh <host name of the ERP page>"; exit 2; }
H=$(cd "$(dirname "$0")" && pwd); D=${DOLIBARR_DIR:-/opt/dolibarr}; PORT=${DOLI_PORT:-8730}
docker compose version >/dev/null 2>&1 || { echo "docker compose is needed"; exit 1; }
if [ ! -f $D/.env ]; then
  FREE=$(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo)
  [ "$FREE" -ge 700 ] || { echo "only $FREE MB of memory free, 700 MB wanted: nothing installed"; exit 1; }
  [ -z "$(ss -ltnH "sport = :$PORT")" ] || { echo "port $PORT is in use"; exit 1; }
fi
install -d -m 700 $D $D/secrets; install -d $D/init $D/data $D/backups
for s in db_root_password db_password admin_password instance_id; do
  # The folder is closed to everyone but root; the files are readable so that the containers' own users can read them.
  [ -s $D/secrets/$s ] || { head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n' > $D/secrets/$s; }
  chmod 444 $D/secrets/$s
done
[ -f $D/.env ] || cat > $D/.env <<EOF
DOLI_URL_ROOT=https://$HOST
DOLI_PORT=$PORT
DOLI_COMPANY_NAME=${DOLI_COMPANY_NAME:-デモ製作所（架空）}
DOLI_COMPANY_COUNTRYCODE=${DOLI_COMPANY_COUNTRYCODE:-JP}
DOLI_LANG=${DOLI_LANG:-ja_JP}
DOLI_TIMEZONE=${DOLI_TIMEZONE:-Asia/Tokyo}
DOLI_ZHIZHU_DEMO=${DOLI_ZHIZHU_DEMO:-1}
DOLI_PASSWORD_MIN=${DOLI_PASSWORD_MIN:-12}
EOF
cp $H/compose.yaml $H/mpm_prefork.conf $D/; cp $H/init/10-zhizhu.php $D/init/
cd $D && docker compose pull -q && docker compose up -d
echo "first start: making the tables takes a few minutes"
CODE=000
for i in $(seq 1 100); do CODE=$(curl -s -m 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:$PORT/api/index.php/status || true); [ "$CODE" = 401 ] || [ "$CODE" = 200 ] && break; sleep 4; done
docker compose logs web 2>&1 | grep '\[zhizhu\]' | tail -4 || true
case $CODE in 200|401) echo "up: http://127.0.0.1:$PORT (HTTP $CODE without a key)";; *) echo "NOT UP (HTTP $CODE)"; docker compose logs --tail 20 web | cut -c1-200; exit 1;; esac
# The settings again, for an installation made by an older version of this script (they change nothing twice).
docker compose exec -T -u www-data web php /var/www/scripts/docker-init.d/10-zhizhu.php

cat > /usr/local/sbin/dolibarr-admin-password <<EOF
#!/bin/bash
# Sets the password of Dolibarr's administrator; asked for twice, shown nowhere. Also lifts the block on wrong passwords.
# The shortest length allowed is DOLI_PASSWORD_MIN in $D/.env.
MIN=\$(sed -n 's/^DOLI_PASSWORD_MIN=//p' $D/.env); [[ \$MIN =~ ^[0-9]+$ ]] || MIN=12
read -rsp "New password for admin (\$MIN characters or more): " A; echo; read -rsp "Again: " B; echo
[ "\$A" = "\$B" ] || { echo "The two differ, nothing changed"; exit 1; }
[ \${#A} -ge \$MIN ] || { echo "Too short, nothing changed"; exit 1; }
printf %s "\$A" | docker compose -f $D/compose.yaml --env-file $D/.env exec -T -u www-data -e MIN=\$MIN web php -r '
  require "/var/www/html/master.inc.php"; require_once DOL_DOCUMENT_ROOT."/user/class/user.class.php"; require_once DOL_DOCUMENT_ROOT."/core/lib/admin.lib.php";
  dolibarr_set_const(\$db, "USER_PASSWORD_GENERATED", "Perso", "chaine", 0, "", 0);
  dolibarr_set_const(\$db, "USER_PASSWORD_PATTERN", ((int) getenv("MIN")).";0;0;0;3;0", "chaine", 0, "", 1);
  \$u = new User(\$db); if (\$u->fetch(0, "admin") <= 0) exit(1); \$u->loadRights();
  \$r = \$u->setPassword(\$u, stream_get_contents(STDIN));
  if (is_numeric(\$r) && \$r < 0) { echo "Refused: ".strip_tags(\$u->error)."\n"; exit(1); }
  \$db->query("DELETE FROM ".MAIN_DB_PREFIX."events WHERE type = \"USER_LOGIN_FAILED\""); echo "Password changed\n";'
EOF
cat > /usr/local/sbin/dolibarr-backup <<EOF
#!/bin/bash
# A dump of the Dolibarr database, seven kept. Restore: gunzip -c <file> | docker compose exec -T db sh -c 'mariadb -uroot -p"\$(cat /run/secrets/db_root_password)" dolidb'
set -eo pipefail
cd $D; F=backups/dolidb-\$(date +%Y%m%d-%H%M).sql.gz
docker compose exec -T db sh -c 'mariadb-dump -uroot -p"\$(cat /run/secrets/db_root_password)" --single-transaction dolidb' | gzip > \$F.part && mv \$F.part \$F
ls -1t backups/dolidb-*.sql.gz | tail -n +8 | xargs -r rm -f
EOF
chmod 750 /usr/local/sbin/dolibarr-admin-password /usr/local/sbin/dolibarr-backup
echo "50 3 * * * root /usr/local/sbin/dolibarr-backup >/dev/null 2>&1" > /etc/cron.d/dolibarr-backup
docker stats --no-stream --format '{{.Name}} {{.MemUsage}}' | grep '^dolibarr-' || true
free -m | sed -n 2p
echo "next: 1) sudo dolibarr-admin-password  2) nginx.conf.example for https://$HOST  3) connect 知筑 to http://127.0.0.1:$PORT"
