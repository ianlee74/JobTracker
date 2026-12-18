import { safeStorage } from "electron";
import fs from "node:fs";
import { files } from "../core/paths.js";

/**
 * Secrets, encrypted with Electron's safeStorage (DPAPI on Windows) in `<home>/secrets.json`, as
 * in Night Shift. Values are never logged and never sent to the renderer.
 */
export class SecretFile {
  constructor(private readonly file: string) {}

  private read(): Record<string, string> {
    try {
      return JSON.parse(fs.readFileSync(this.file, "utf8")) as Record<string, string>;
    } catch {
      return {};
    }
  }

  private write(all: Record<string, string>) {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(all, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  async get(name: string): Promise<string | undefined> {
    const v = this.read()[name];
    if (v === undefined) return undefined;
    try {
      const r = await safeStorage.decryptStringAsync(Buffer.from(v, "base64"));
      if (r.shouldReEncrypt) await this.set(name, r.result);
      return r.result;
    } catch {
      return undefined;
    }
  }

  has(name: string): boolean {
    return this.read()[name] !== undefined;
  }

  async set(name: string, value: string) {
    const all = this.read();
    if (!value) delete all[name];
    else all[name] = (await safeStorage.encryptStringAsync(value)).toString("base64");
    this.write(all);
  }
}

let shared: SecretFile | null = null;
export function secretFile(): SecretFile {
  shared ??= new SecretFile(files.secrets());
  return shared;
}
