/**
 * scripts/build_android_apk.cjs
 * Compilador automatizado e reprodutível do aplicativo Android dedicado Netuno-SEI.apk (M3).
 * Sincroniza o motor de automação SEI (content.js) para public/sei/sei_automation.js e assets/sei_automation.js,
 * compila recursos (aapt2), classes Java (javac + d8), alinha (zipalign) e assina (apksigner v1+v2+v3).
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const APP_DIR = path.join(ROOT_DIR, 'android-sei-app');
const BUILD_DIR = path.join(APP_DIR, 'build');
const EXT_CONTENT_JS = path.join(ROOT_DIR, 'netuno-sei-extension', 'content.js');
const PUBLIC_OTA_JS = path.join(ROOT_DIR, 'public', 'sei', 'sei_automation.js');
const APP_ASSET_JS = path.join(APP_DIR, 'assets', 'sei_automation.js');
const OUTPUT_APK = path.join(ROOT_DIR, 'public', 'downloads', 'Netuno-SEI.apk');
const KEYSTORE_DIR = path.join(ROOT_DIR, '.netuno_android_keystore');
const KEYSTORE_PATH = path.join(KEYSTORE_DIR, 'netuno-release.p12');

function findFileRecursive(baseDir, targetName) {
  if (!baseDir || !fs.existsSync(baseDir)) return null;
  const entries = fs.readdirSync(baseDir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(baseDir, e.name);
    if (e.isFile() && e.name.toLowerCase() === targetName.toLowerCase()) {
      return full;
    }
    if (e.isDirectory()) {
      const found = findFileRecursive(full, targetName);
      if (found) return found;
    }
  }
  return null;
}

function resolveToolchain() {
  const candidates = [
    process.env.NETUNO_ANDROID_TOOLCHAIN,
    process.env.ANDROID_HOME,
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk') : null
  ].filter(Boolean);

  const jdkCandidates = [
    process.env.NETUNO_ANDROID_TOOLCHAIN,
    process.env.JAVA_HOME
  ].filter(Boolean);

  let javac = null;
  let java = null;
  let keytool = null;
  let jar = null;
  for (const dir of jdkCandidates) {
    java = java || findFileRecursive(dir, process.platform === 'win32' ? 'java.exe' : 'java');
    javac = javac || findFileRecursive(dir, process.platform === 'win32' ? 'javac.exe' : 'javac');
    keytool = keytool || findFileRecursive(dir, process.platform === 'win32' ? 'keytool.exe' : 'keytool');
    jar = jar || findFileRecursive(dir, process.platform === 'win32' ? 'jar.exe' : 'jar');
  }

  let aapt2 = null;
  let d8Jar = null;
  let zipalign = null;
  let apksignerJar = null;
  let androidJar = null;

  for (const dir of candidates) {
    aapt2 = aapt2 || findFileRecursive(dir, process.platform === 'win32' ? 'aapt2.exe' : 'aapt2');
    d8Jar = d8Jar || findFileRecursive(dir, 'd8.jar');
    zipalign = zipalign || findFileRecursive(dir, process.platform === 'win32' ? 'zipalign.exe' : 'zipalign');
    apksignerJar = apksignerJar || findFileRecursive(dir, 'apksigner.jar');
    androidJar = androidJar || findFileRecursive(dir, 'android.jar');
  }

  if (!java || !javac || !jar || !keytool || !aapt2 || !d8Jar || !zipalign || !apksignerJar || !androidJar) {
    throw new Error(
      `Toolchain incompleta. Defina NETUNO_ANDROID_TOOLCHAIN ou JAVA_HOME/ANDROID_HOME.\n` +
      JSON.stringify({ java, javac, jar, keytool, aapt2, d8Jar, zipalign, apksignerJar, androidJar }, null, 2)
    );
  }

  const javaHome = path.resolve(path.dirname(javac), '..');
  return { javaHome, java, javac, jar, keytool, aapt2, d8Jar, zipalign, apksignerJar, androidJar };
}

function runTool(bin, args, envExtra = {}) {
  const isBat = bin.toLowerCase().endsWith('.bat') || bin.toLowerCase().endsWith('.cmd');
  const env = { ...process.env, ...envExtra };
  if (isBat && process.platform === 'win32') {
    return execFileSync('cmd.exe', ['/d', '/s', '/c', bin, ...args], { stdio: 'inherit', env });
  }
  return execFileSync(bin, args, { stdio: 'inherit', env });
}

function collectFiles(dir, ext) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(full, ext));
    else if (!ext || full.endsWith(ext)) out.push(full);
  }
  return out;
}

function main() {
  console.log('=== Compilando Aplicativo Android Netuno-SEI.apk (M3) ===');
  const tools = resolveToolchain();
  const toolEnv = {
    JAVA_HOME: tools.javaHome,
    PATH: `${path.join(tools.javaHome, 'bin')}${path.delimiter}${process.env.PATH || ''}`
  };

  // 1. Sincroniza motor SEI (content.js -> public/sei/sei_automation.js e assets/sei_automation.js)
  fs.mkdirSync(path.dirname(PUBLIC_OTA_JS), { recursive: true });
  fs.mkdirSync(path.dirname(APP_ASSET_JS), { recursive: true });
  fs.copyFileSync(EXT_CONTENT_JS, PUBLIC_OTA_JS);
  fs.copyFileSync(EXT_CONTENT_JS, APP_ASSET_JS);
  console.log('[1/6] Motor SEI sincronizado em assets/sei_automation.js e public/sei/sei_automation.js');

  // Limpa pasta temporária de build
  fs.rmSync(BUILD_DIR, { recursive: true, force: true });
  const compiledResDir = path.join(BUILD_DIR, 'compiled_res');
  const genJavaDir = path.join(BUILD_DIR, 'gen');
  const classesDir = path.join(BUILD_DIR, 'classes');
  const dexDir = path.join(BUILD_DIR, 'dex');
  const stagingDir = path.join(BUILD_DIR, 'staging');
  [compiledResDir, genJavaDir, classesDir, dexDir, stagingDir].forEach(d => fs.mkdirSync(d, { recursive: true }));

  // 2. aapt2 compile & link
  console.log('[2/6] Compilando e vinculando recursos Android (aapt2)...');
  const resZip = path.join(BUILD_DIR, 'resources.zip');
  runTool(tools.aapt2, ['compile', '--dir', path.join(APP_DIR, 'res'), '-o', resZip], toolEnv);

  const unalignedApk = path.join(BUILD_DIR, 'unaligned.apk');
  runTool(tools.aapt2, [
    'link',
    '-I', tools.androidJar,
    '--manifest', path.join(APP_DIR, 'AndroidManifest.xml'),
    '-A', path.join(APP_DIR, 'assets'),
    '--java', genJavaDir,
    '--min-sdk-version', '26',
    '--target-sdk-version', '34',
    '-o', unalignedApk,
    resZip
  ], toolEnv);

  // 3. javac (compila MainActivity.java + R.java)
  console.log('[3/6] Compilando código-fonte Java (javac --release 11)...');
  const javaSources = [
    ...collectFiles(path.join(APP_DIR, 'src'), '.java'),
    ...collectFiles(genJavaDir, '.java')
  ];
  runTool(tools.javac, [
    '--release', '11',
    '-encoding', 'UTF-8',
    '-cp', tools.androidJar,
    '-d', classesDir,
    ...javaSources
  ], toolEnv);

  // 4. d8 (gera classes.dex) e insere no APK
  console.log('[4/6] Convertendo bytecode para Dalvik DEX (d8.jar)...');
  const classFiles = collectFiles(classesDir, '.class');
  runTool(tools.java, [
    '-Xmx1024M',
    '-cp', tools.d8Jar,
    'com.android.tools.r8.D8',
    '--min-api', '26',
    '--lib', tools.androidJar,
    '--output', dexDir,
    ...classFiles
  ], toolEnv);

  // Adiciona classes.dex na raiz do unaligned.apk usando jar -uf
  fs.copyFileSync(path.join(dexDir, 'classes.dex'), path.join(BUILD_DIR, 'classes.dex'));
  execFileSync(tools.jar, ['uf', unalignedApk, '-C', BUILD_DIR, 'classes.dex'], { stdio: 'inherit', env: toolEnv });

  // 5. zipalign
  console.log('[5/6] Alinhando pacote APK em 4 bytes (zipalign)...');
  const alignedApk = path.join(BUILD_DIR, 'aligned.apk');
  runTool(tools.zipalign, ['-p', '-f', '4', unalignedApk, alignedApk], toolEnv);

  // 6. Keystore local (fora do Git) + apksigner v1/v2/v3
  console.log('[6/6] Assinando e verificando APK (apksigner.jar v1+v2+v3)...');
  fs.mkdirSync(KEYSTORE_DIR, { recursive: true });
  const ksPass = 'netunoCbmdfSeiLocalKey2026';
  if (!fs.existsSync(KEYSTORE_PATH)) {
    runTool(tools.keytool, [
      '-genkeypair',
      '-keystore', KEYSTORE_PATH,
      '-storetype', 'PKCS12',
      '-storepass', ksPass,
      '-keypass', ksPass,
      '-alias', 'netuno_sei',
      '-keyalg', 'RSA',
      '-keysize', '2048',
      '-validity', '10000',
      '-dname', 'CN=Netuno SEI CBMDF, OU=SEHUR, O=CBMDF, L=Brasilia, ST=DF, C=BR'
    ], toolEnv);
  }

  fs.mkdirSync(path.dirname(OUTPUT_APK), { recursive: true });
  runTool(tools.java, [
    '-Xmx1024M',
    '-jar', tools.apksignerJar,
    'sign',
    '--ks', KEYSTORE_PATH,
    '--ks-pass', `pass:${ksPass}`,
    '--key-pass', `pass:${ksPass}`,
    '--ks-key-alias', 'netuno_sei',
    '--v1-signing-enabled', 'true',
    '--v2-signing-enabled', 'true',
    '--v3-signing-enabled', 'true',
    '--out', OUTPUT_APK,
    alignedApk
  ], toolEnv);

  runTool(tools.java, ['-jar', tools.apksignerJar, 'verify', '--verbose', OUTPUT_APK], toolEnv);

  // Limpa artefatos intermediários mantendo o APK final
  fs.rmSync(BUILD_DIR, { recursive: true, force: true });

  const sizeKb = (fs.statSync(OUTPUT_APK).size / 1024).toFixed(1);
  console.log(`\n✅ SUCESSO! APK gerado e assinado em: ${OUTPUT_APK} (${sizeKb} KB)`);
}

main();
