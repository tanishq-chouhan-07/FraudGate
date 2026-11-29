import type { IpIntelProvider, IpIntelResult } from "./interfaces";
import { getOfflineData, ipv4ToInt, matchesCidr } from "./offline-data";

export class OfflineIpIntelProvider implements IpIntelProvider {
  async lookup(ip: string): Promise<IpIntelResult> {
    const data = getOfflineData();
    const trimmed = ip.trim().toLowerCase();
    const isTor = data.torExits.has(trimmed);

    const ipInt = ipv4ToInt(trimmed);
    if (ipInt === null) {
      return { country: "XX", asn: "AS0", isDatacenter: false, isTor };
    }

    let country = "XX";
    let asn = "AS0";
    // Pick most specific matching CIDR (largest mask)
    let bestMask = -1;
    for (const entry of data.geoCidrs) {
      if (matchesCidr(ipInt, entry) && entry.mask > bestMask) {
        bestMask = entry.mask;
        country = entry.country ?? "XX";
        asn = entry.asn ?? "AS0";
      }
    }

    let isDatacenter = false;
    for (const entry of data.cloudCidrs) {
      if (matchesCidr(ipInt, entry)) {
        isDatacenter = true;
        break;
      }
    }

    return { country, asn, isDatacenter, isTor };
  }
}
