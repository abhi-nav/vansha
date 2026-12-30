// Runs the API (port 4000) and the web app (port 5173) together for local development.
import { spawn } from 'node:child_process';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const procs = ['server', 'web'].map((dir) => spawn(npm, ['--prefix', dir, 'run', 'dev'], { stdio: 'inherit', shell: process.platform === 'win32' }));
const stop = () => procs.forEach((p) => p.kill());
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
procs.forEach((p) => p.on('exit', (code) => { stop(); process.exitCode = code ?? 0; }));
