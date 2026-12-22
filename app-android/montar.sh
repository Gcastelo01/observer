#!/bin/bash
# Gera o APK só com ferramentas livres do Ubuntu:
#   apt install aapt apksigner zipalign dalvik-exchange libandroid-23-java default-jdk
set -e
cd "$(dirname "$0")"
JAR=/usr/lib/android-sdk/platforms/android-23/android.jar
T=$(mktemp -d); mkdir -p $T/gen $T/cls $T/assets
cp ../painel/painel.html $T/assets/
aapt package -f -m -J $T/gen -M AndroidManifest.xml -S res -A $T/assets -I $JAR -F $T/a.apk
javac -nowarn --release 8 -cp $JAR -d $T/cls $T/gen/br/detector/cameras/R.java src/br/detector/cameras/*.java
dalvik-exchange --dex --min-sdk-version=26 --output=$T/classes.dex $T/cls
# A biblioteca do Ubuntu é antiga e não conhece usesPermissionFlags (0x01010644). O manifesto usa priority (0x0101001c)
# no lugar, e aqui o número do atributo é trocado. Diz ao Android que o Bluetooth não serve para saber onde a pessoa está.
python3 - $T/a.apk <<'PY'
import sys, zipfile
z = zipfile.ZipFile(sys.argv[1]); tudo = [(i, z.read(i)) for i in z.infolist()]; z.close()
de, para = (0x0101001c).to_bytes(4, "little"), (0x01010644).to_bytes(4, "little")
with zipfile.ZipFile(sys.argv[1], "w") as z:
    for i, b in tudo:
        if i.filename == "AndroidManifest.xml":
            assert b.count(de) == 1
            b = b.replace(de, para)
        z.writestr(i, b)
PY
(cd $T && aapt add a.apk classes.dex >/dev/null)
zipalign -f 4 $T/a.apk $T/b.apk
# Mantenha a chave: sem ela, uma versão nova não instala por cima da antiga.
[ -f chave.jks ] || keytool -genkeypair -keystore chave.jks -storepass detector -keypass detector -alias d -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Detector"
apksigner sign --ks chave.jks --ks-pass pass:detector --out $T/c.apk $T/b.apk
cp $T/c.apk ../observer.apk
rm -r $T
