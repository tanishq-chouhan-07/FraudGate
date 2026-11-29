import dns from "node:dns/promises";
import type { EmailIntelProvider, EmailIntelResult } from "./interfaces";
import { getOfflineData } from "./offline-data";
import { DnsCache } from "@/lib/db/models";

const DNS_TIMEOUT_MS = 150;
const DNS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

async function resolveMxOrAWithTimeout(domain: string): Promise<boolean | null> {
  const timeoutPromise = new Promise<null>((resolve) =>
    setTimeout(() => resolve(null), DNS_TIMEOUT_MS),
  );

  const lookupPromise = (async (): Promise<boolean> => {
    try {
      const mx = await dns.resolveMx(domain);
      if (mx && mx.length > 0) return true;
    } catch {
      // fallback to A record
    }
    try {
      const a = await dns.resolve4(domain);
      if (a && a.length > 0) return true;
    } catch {
      // no A record
    }
    return false;
  })();

  return Promise.race([lookupPromise, timeoutPromise]);
}

export class OfflineEmailIntelProvider implements EmailIntelProvider {
  async checkDomain(domain: string): Promise<EmailIntelResult> {
    const cleanDomain = domain.trim().toLowerCase();
    const data = getOfflineData();
    const isDisposable = data.disposableDomains.has(cleanDomain);

    try {
      const cached = await DnsCache.findOne({
        domain: cleanDomain,
        expiresAt: { $gt: new Date() },
      }).lean();
      if (cached) {
        return { isDisposable, hasMx: cached.hasMx };
      }

      const hasMx = await resolveMxOrAWithTimeout(cleanDomain);
      if (hasMx !== null) {
        await DnsCache.findOneAndUpdate(
          { domain: cleanDomain },
          {
            $set: {
              hasMx,
              expiresAt: new Date(Date.now() + DNS_CACHE_TTL_MS),
            },
          },
          { upsert: true },
        ).catch(() => {});
      }
      return { isDisposable, hasMx };
    } catch {
      return { isDisposable, hasMx: null };
    }
  }
}
