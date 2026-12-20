param([string[]]$Abis=@('arm64-v8a','x86_64'))
$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
$env:JAVA_HOME='C:\Program Files\Android\Android Studio\jbr'
$env:Path="$env:JAVA_HOME\bin;$env:Path"
$sdk="$env:USERPROFILE\AppData\Local\Android\Sdk"
$tools="$sdk\build-tools\36.0.0"
$jar="$sdk\platforms\android-37.0\android.jar"
$version=(Get-Content version.txt -Raw).Trim()
$v=$version.Split('.')
$code=[int]$v[0]*1000000+[int]$v[1]*1000+[int]$v[2]
function Invoke-Checked {
    param([string]$Tool)
    & $Tool @args
    if($LASTEXITCODE){throw "$Tool failed"}
}
New-Item -ItemType Directory -Force build/classes,build/luminosity-res,build/luminosity-res/xml,signing | Out-Null
Copy-Item ../src-tauri/icons/android/* build/luminosity-res -Recurse -Force
Copy-Item network.xml build/luminosity-res/xml/network.xml
Invoke-Checked node stage.cjs
Invoke-Checked javac -encoding UTF-8 -source 11 -target 11 -classpath $jar -d build/classes Main.java Engine.java Installer.java
Invoke-Checked jar cf build/app.jar -C build/classes .
Invoke-Checked java -cp "$tools/lib/d8.jar" com.android.tools.r8.D8 --lib $jar --min-api 28 --output build build/app.jar
Invoke-Checked "$tools/aapt2.exe" compile --dir build/luminosity-res -o build/res.zip
Invoke-Checked "$tools/aapt2.exe" link -I $jar --manifest AndroidManifest.xml --version-name $version --version-code $code -A build/assets -o build/base.apk build/res.zip
foreach($abi in $Abis){
    if(!(Test-Path "build/$abi/bin/llama-server")){ & ./runtime.ps1 $abi; Set-Location $PSScriptRoot }
    New-Item -ItemType Directory -Force "build/lib/$abi" | Out-Null
    Invoke-Checked build/android-ndk-r27d/toolchains/llvm/prebuilt/windows-x86_64/bin/llvm-strip.exe -o "build/lib/$abi/libatlas.so" "build/$abi/bin/llama-server"
    Invoke-Checked jar uf build/base.apk -C build "lib/$abi/libatlas.so"
}
Invoke-Checked jar uf build/base.apk -C build classes.dex
Invoke-Checked "$tools/zipalign.exe" -P 16 -f 4 build/base.apk build/aligned.apk
if(!(Test-Path signing/atlas.p12)){
    $random=New-Object byte[] 32
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($random)
    [IO.File]::WriteAllText("$PWD/signing/password",[Convert]::ToBase64String($random))
    Invoke-Checked keytool -genkeypair -keystore signing/atlas.p12 '-storepass:file' signing/password -alias atlas -keyalg RSA -keysize 3072 -validity 12000 -dname CN=Luminosity
}
Invoke-Checked java -jar "$tools/lib/apksigner.jar" sign --ks signing/atlas.p12 --ks-pass file:signing/password --out "Luminosity-$version.apk" build/aligned.apk
Invoke-Checked java -jar "$tools/lib/apksigner.jar" verify --verbose "Luminosity-$version.apk"
