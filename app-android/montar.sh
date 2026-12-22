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
(cd $T && aapt add a.apk classes.dex >/dev/null)
zipalign -f 4 $T/a.apk $T/b.apk
# Mantenha a chave: sem ela, uma versão nova não instala por cima da antiga.
[ -f chave.jks ] || keytool -genkeypair -keystore chave.jks -storepass detector -keypass detector -alias d -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Detector"
apksigner sign --ks chave.jks --ks-pass pass:detector --out $T/c.apk $T/b.apk
cp $T/c.apk ../observer.apk
rm -r $T
