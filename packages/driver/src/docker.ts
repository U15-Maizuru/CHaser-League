// Bot を、ネットなし・読み取り専用・メモリ/プロセス数/CPU に上限のある Docker コンテナの中で動かす。
// 他人の提出コードは、必ずこちらで動かす。

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import { botArgs, writeBotSource, type BotLanguage, type BotSpec, type PreparedBot } from './bot.js';

const DRIVER_DIR = path.resolve(import.meta.dirname, '..');

/** Docker で動かすときの制限 */
export interface DockerLimits {
  memory: string;
  /** 例: '0.5' (CPU 0.5コア分) */
  cpus: string;
  pids: number;
  /** /tmp (メモリ上の書き込み領域) の大きさ */
  tmpSize: string;
}

/** 言語ごとのコンテナイメージ (buildBotImage で作る) */
export const BOT_IMAGES: Record<BotLanguage, string> = {
  python: 'league-bot-python:1',
  javascript: 'league-bot-js:1',
};

/**
 * 既定値は、Google Cloud の e2-micro (メモリ1GB) で2体動かせる程度。
 * Node は Python より、メモリもスレッド数 (プロセス数の上限に数えられる) も多く使うので、上限を大きめにする
 */
export const DEFAULT_DOCKER_LIMITS: Record<BotLanguage, DockerLimits> = {
  python: { memory: '64m', cpus: '0.5', pids: 16, tmpSize: '4m' },
  javascript: { memory: '128m', cpus: '0.5', pids: 32, tmpSize: '4m' },
};

const DOCKERFILES: Record<BotLanguage, string> = { python: 'Dockerfile.python', javascript: 'Dockerfile.js' };

/** docker コマンド (信頼できる側) 用の環境変数。コンテナの中には渡らない */
function dockerCliEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  return env;
}

/** docker run に渡す、隔離のための引数。ここが他人のコードを動かす境界の設定 */
export function dockerRunArgs(containerName: string, hostDir: string, image: string, limits: DockerLimits, botArguments: string[]): string[] {
  return [
    'run',
    '--rm',
    '-i',
    '--name', containerName,
    '--network', 'none', // 外部との通信を全部禁止
    '--read-only', // ルートファイルシステムは書き込み不可
    '--tmpfs', `/tmp:rw,noexec,nosuid,size=${limits.tmpSize}`, // 書けるのは小さなメモリ上の /tmp だけ
    '--cap-drop', 'ALL', // Linux の特権をすべて外す
    '--security-opt', 'no-new-privileges',
    '--user', '10001:10001',
    '--memory', limits.memory,
    '--memory-swap', limits.memory, // スワップを使わせない
    '--cpus', limits.cpus,
    '--pids-limit', String(limits.pids), // fork 爆弾対策
    '--ulimit', 'nofile=64:64',
    '--ulimit', 'core=0',
    '--log-driver', 'none',
    '--mount', `type=bind,source=${hostDir},target=/bot,readonly`, // 提出されたプログラムだけを読み取り専用で渡す
    image,
    ...botArguments,
  ];
}

export async function prepareDocker(spec: BotSpec, override: Partial<DockerLimits> = {}): Promise<PreparedBot> {
  const { dir, file } = await writeBotSource(spec);
  // 作業ディレクトリは、作った人だけが読める権限 (0700) で作られる。コンテナの中のユーザー (10001) は別の人なので、読めない
  // (Linux の Docker では、`Permission denied: /bot/bot.py` で Bot が起動できない。Windows の Docker Desktop では権限が緩く、気づけない)。
  // コンテナには読み取り専用で渡す、この Bot のソースだけが入った、推測できない名前の一時フォルダなので、読めるようにする
  await fs.chmod(dir, 0o755);
  await fs.chmod(file, 0o644);
  const limits: DockerLimits = { ...DEFAULT_DOCKER_LIMITS[spec.language], ...override };
  const containerName = `league-bot-${randomUUID()}`;
  return {
    dir,
    launch: {
      command: 'docker',
      args: dockerRunArgs(containerName, dir, BOT_IMAGES[spec.language], limits, botArgs(spec.name ?? 'player')),
      cwd: dir,
      env: dockerCliEnv(),
      // docker のコマンドを殺しても、コンテナは残ることがある。名前を指定して強制削除する
      onKill: () => {
        const rm = spawn('docker', ['rm', '-f', containerName], { stdio: 'ignore', windowsHide: true, env: dockerCliEnv() });
        rm.on('error', () => undefined);
      },
    },
  };
}

/** Docker が使えるか (デーモンが動いているか) */
export async function isDockerReady(): Promise<boolean> {
  // デーモンが動いていなくても `docker info` が終了コード0になることがあるので、サーバーのバージョンが取れたかで判断する
  return new Promise((resolve) => {
    const p = spawn('docker', ['version', '--format', '{{.Server.Version}}'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    let out = '';
    p.stdout.on('data', (d: Buffer) => (out += d.toString()));
    p.on('error', () => resolve(false));
    p.on('close', (code) => resolve(code === 0 && /^\d/.test(out.trim())));
  });
}

/** Bot 用のコンテナイメージを作る (初回と、py/ や Dockerfile を変えたときに実行する) */
export async function buildBotImage(language: BotLanguage = 'python'): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const p = spawn('docker', ['build', '-f', path.join(DRIVER_DIR, 'docker', DOCKERFILES[language]), '-t', BOT_IMAGES[language], DRIVER_DIR], {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });
    let err = '';
    p.stderr.on('data', (d: Buffer) => (err += d.toString()));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`docker build failed (${String(code)}): ${err.slice(-2000)}`))));
  });
}
