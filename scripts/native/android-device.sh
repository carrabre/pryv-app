# Runs as root in the emulator. usage: sh android-device.sh <certificate>
# The app stays as it is: the system trusts one more certificate, and two host names lead to the computer.
set -e
cd /data/local/tmp
mkdir -p ca
cp /system/etc/security/cacerts/* ca/
module=/apex/com.android.conscrypt/cacerts # since Android 14
[ -d $module ] && cp $module/* ca/
cp "$1" ca/
chmod 755 ca && chmod 644 ca/* && chcon -R u:object_r:system_file:s0 ca
mount -o bind /data/local/tmp/ca /system/etc/security/cacerts
if [ -d $module ]; then
  # An app sees the mounts of the process it comes from.
  for pid in $(pidof zygote zygote64); do
    nsenter --mount=/proc/$pid/ns/mnt -- mount -o bind /data/local/tmp/ca $module
  done
fi
cp /system/etc/hosts hosts
echo '10.0.2.2 api.pryv.ai clerk.pryv.test' >> hosts
chmod 644 hosts && chcon u:object_r:system_file:s0 hosts
mount -o bind /data/local/tmp/hosts /system/etc/hosts
