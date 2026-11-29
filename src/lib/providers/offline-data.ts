import fs from "node:fs";
import path from "node:path";

export interface CidrEntry {
  network: number;
  mask: number;
  country?: string;
  asn?: string;
  provider?: string;
}

export function ipv4ToInt(ip: string): number | null {
  const parts = ip.trim().split(".");
  if (parts.length !== 4) return null;
  let num = 0;
  for (const p of parts) {
    const n = Number(p);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    num = (num << 8) | n;
  }
  return num >>> 0;
}

export function parseCidr(cidr: string): { network: number; mask: number } | null {
  const [ipStr, prefixStr] = cidr.split("/");
  if (!ipStr || !prefixStr) return null;
  const ip = ipv4ToInt(ipStr);
  const prefix = Number(prefixStr);
  if (ip === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return { network: (ip & mask) >>> 0, mask };
}

export function matchesCidr(ipInt: number, entry: { network: number; mask: number }): boolean {
  return ((ipInt & entry.mask) >>> 0) === entry.network;
}

interface DataCache {
  dir: string;
  disposableDomains: Set<string>;
  commonPasswords: Set<string>;
  torExits: Set<string>;
  geoCidrs: CidrEntry[];
  cloudCidrs: CidrEntry[];
}

let cachedData: DataCache | null = null;

export function getOfflineData(dataDir?: string): DataCache {
  const dir = path.resolve(dataDir ?? process.env.DATA_DIR ?? "./data");
  if (cachedData && cachedData.dir === dir) return cachedData;

  const readLines = (filename: string): string[] => {
    const p = path.join(dir, filename);
    if (!fs.existsSync(p)) return [];
    return fs
      .readFileSync(p, "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim().toLowerCase())
      .filter((l) => l.length > 0 && !l.startsWith("#"));
  };

  const readJson = <T>(filename: string): T[] => {
    const p = path.join(dir, filename);
    if (!fs.existsSync(p)) return [];
    return JSON.parse(fs.readFileSync(p, "utf8")) as T[];
  };

  const geoRaw = readJson<{ cidr: string; country: string; asn: string }>("ip-geo-asn.json");
  const geoCidrs: CidrEntry[] = [];
  for (const item of geoRaw) {
    const parsed = parseCidr(item.cidr);
    if (parsed) {
      geoCidrs.push({ ...parsed, country: item.country, asn: item.asn });
    }
  }

  const cloudRaw = readJson<{ cidr: string; provider: string }>("cloud-ip-ranges.json");
  const cloudCidrs: CidrEntry[] = [];
  for (const item of cloudRaw) {
    const parsed = parseCidr(item.cidr);
    if (parsed) {
      cloudCidrs.push({ ...parsed, provider: item.provider });
    }
  }

  cachedData = {
    dir,
    disposableDomains: new Set(readLines("disposable-domains.txt")),
    commonPasswords: new Set(readLines("common-passwords.txt")),
    torExits: new Set(readLines("tor-exit-nodes.txt")),
    geoCidrs,
    cloudCidrs,
  };

  return cachedData;
}

export function resetOfflineDataCache(): void {
  cachedData = null;
}
