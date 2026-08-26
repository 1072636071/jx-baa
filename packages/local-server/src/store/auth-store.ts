import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

/** Long-term credential handed to the bridge extension after a successful pairing. */
export class AuthStore {
  private constructor(
    private readonly filePath: string,
    public token: string | null,
  ) {}

  static async load(dataDir: string): Promise<AuthStore> {
    const filePath = resolve(dataDir, "auth.json");
    try {
      const raw = JSON.parse(await readFile(filePath, "utf8")) as { token?: unknown };
      const token = typeof raw.token === "string" ? raw.token : null;
      return new AuthStore(filePath, token);
    } catch {
      return new AuthStore(filePath, null);
    }
  }

  matches(candidate: string): boolean {
    return this.token !== null && this.token === candidate;
  }

  async issueToken(): Promise<string> {
    this.token = randomBytes(32).toString("hex");
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, `${JSON.stringify({ token: this.token }, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    return this.token;
  }
}
