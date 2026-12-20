param([string]$Abi='arm64-v8a')
$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
New-Item -ItemType Directory build -Force | Out-Null
Set-Location build
foreach($item in @(
    @('android-ndk-r27d','https://dl.google.com/android/repository/android-ndk-r27d-windows.zip','82094F53E66A76B6A9EC4FC35A5076091A92DE3B91D13C5D4A7CFDB226304C59'),
    @('bin','https://dl.google.com/android/repository/cmake-3.22.1-windows.zip','C9A9D568452A20CF27D703CB21EF9529DD67BDA6BE048C4D4B884ACB3AC3A2B8'),
    @('llama.cpp-b11429','https://codeload.github.com/ggml-org/llama.cpp/zip/refs/tags/b11429','2C14039274AAF94AD0E4CBDEB575B32CC3D75C3B8BAE28B052C9FF9C20FFEA46')
)){
    if(!(Test-Path $item[0])){
        curl.exe -fLsS $item[1] -o tool.zip
        if($LASTEXITCODE){throw 'Download failed'}
        if((Get-FileHash tool.zip).Hash -ne $item[2]){throw 'Tool archive verification failed'}
        tar.exe -xf tool.zip
        if($LASTEXITCODE){throw 'Extraction failed'}
    }
}
$env:Path="$PWD\bin;$env:Path"
cmake.exe -S llama.cpp-b11429 -B $Abi -G Ninja "-DCMAKE_TOOLCHAIN_FILE=$PWD/android-ndk-r27d/build/cmake/android.toolchain.cmake" "-DANDROID_ABI=$Abi" -DANDROID_PLATFORM=android-28 -DANDROID_STL=c++_static -DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DLLAMA_OPENSSL=OFF -DLLAMA_USE_PREBUILT_UI=OFF -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF -DLLAMA_BUILD_SERVER=ON -DLLAMA_BUILD_TOOLS=ON -DGGML_LLAMAFILE=OFF -DGGML_CPU_ARM_ARCH=armv8-a
if($LASTEXITCODE){throw 'Configure failed'}
cmake.exe --build $Abi --target llama-server -j 6
if($LASTEXITCODE){throw 'Compile failed'}
