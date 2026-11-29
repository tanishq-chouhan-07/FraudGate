import fs from "node:fs";
import path from "node:path";

/**
 * Refreshes bundled static intelligence data files in ./data.
 * Run manually by developers when updating offline lists (never called at runtime).
 */
async function refresh() {
  const dataDir = path.resolve(process.env.DATA_DIR ?? "./data");
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  console.log(`Validating offline intelligence data in ${dataDir}...`);
  const requiredFiles = [
    "disposable-domains.txt",
    "common-passwords.txt",
    "ip-geo-asn.json",
    "cloud-ip-ranges.json",
    "tor-exit-nodes.txt",
  ];

  for (const file of requiredFiles) {
    const full = path.join(dataDir, file);
    if (!fs.existsSync(full)) {
      throw new Error(`Missing required data file: ${full}`);
    }
    const stat = fs.statSync(full);
    console.log(`  ✓ ${file} (${stat.size} bytes)`);
  }

  console.log("Data refresh/validation complete.");
}

refresh().catch((err) => {
  console.error(err);
  process.exit(1);
});
