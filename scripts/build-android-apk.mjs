import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const androidDir = path.join(rootDir, 'android');
const artifactsDir = path.join(rootDir, 'artifacts');
const apkSource = path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
const apkTarget = path.join(artifactsDir, 'Maintenance-Module-debug.apk');

console.log('Syncing Capacitor Android project...');
execSync('npx cap sync android', { cwd: rootDir, stdio: 'inherit' });

console.log('Building Android debug APK...');
const env = { ...process.env };
const jdk21Path = 'D:\\tools\\jdk21';
if (process.platform === 'win32' && fs.existsSync(path.join(jdk21Path, 'bin', 'java.exe'))) {
  env.JAVA_HOME = jdk21Path;
  env.PATH = `${path.join(jdk21Path, 'bin')};${env.PATH || ''}`;
}
const gradlew = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
execSync(`${gradlew} assembleDebug`, { cwd: androidDir, env, stdio: 'inherit' });

if (!fs.existsSync(apkSource)) {
  throw new Error(`Expected APK not found at ${apkSource}`);
}

fs.mkdirSync(artifactsDir, { recursive: true });
fs.copyFileSync(apkSource, apkTarget);
console.log(`APK written to ${apkTarget}`);
