import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';

/** Runs couch-helper.exe (apps/host/native/couch-helper.cs) for one command and returns its output. */
export class Helper {
  constructor(readonly exe: string) {}

  available(): boolean {
    return process.platform === 'win32' && existsSync(this.exe);
  }

  run(args: string[], timeoutMs = 10_000): Promise<string> {
    if (!this.available()) return Promise.reject(new Error('couch-helper.exe is missing. Reinstall Couch Stream Host.'));
    return new Promise((resolve, reject) => {
      execFile(this.exe, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
        const out = String(stdout ?? '');
        const errLine = out.split(/\r?\n/).find((l) => l.startsWith('err '));
        if (errLine) return reject(new Error(errLine.slice(4)));
        // A non-zero exit with normal output (e.g. a Windows result code) is for the caller to read.
        if (err && !out.trim()) return reject(err);
        resolve(out);
      });
    });
  }
}
