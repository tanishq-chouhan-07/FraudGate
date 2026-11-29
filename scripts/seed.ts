import { getEnv } from "../src/lib/env";
import { connectDB } from "../src/lib/db/connection";
import { User, Organization, Membership, ApiKey } from "../src/lib/db/models";
import { hashPassword } from "../src/lib/auth/session";
import { generateApiKey } from "../src/lib/auth/api-key";
import { scoreAndPersistEvent } from "../src/lib/events/service";

async function seed() {
  getEnv();
  await connectDB();

  const adminEmail = getEnv().PLATFORM_ADMIN_EMAIL.toLowerCase();
  let user = await User.findOne({ email: adminEmail });
  if (!user) {
    user = await User.create({
      email: adminEmail,
      name: "Demo Admin",
      passwordHash: await hashPassword("DemoAdmin!2026"),
      isPlatformAdmin: true,
    });
  }

  let org = await Organization.findOne({ slug: "acme-demo" });
  if (!org) {
    org = await Organization.create({
      name: "Acme Demo Org",
      slug: "acme-demo",
      plan: "pro",
    });
    await Membership.create({
      orgId: org._id,
      userId: user._id,
      role: "owner",
    });
  }

  const testKey = generateApiKey("test");
  await ApiKey.create({
    orgId: org._id,
    name: "Seeded Test Key",
    environment: "test",
    prefix: testKey.prefix,
    keyHash: testKey.keyHash,
    createdBy: user._id,
  });

  await scoreAndPersistEvent({
    org,
    environment: "test",
    input: {
      type: "signup",
      externalUserId: "seed_legit_1",
      email: "alice@example.com",
      ip: "192.0.2.10",
      deviceId: "dev_seed_1",
    },
  });

  await scoreAndPersistEvent({
    org,
    environment: "test",
    input: {
      type: "signup",
      externalUserId: "seed_fraud_1",
      email: "bot99123456@tempmail.org",
      ip: "185.220.100.240",
      deviceId: "dev_seed_2",
      signals: { passwordCommon: true },
    },
  });

  console.log("Seed complete!");
  console.log(`Admin login: ${adminEmail} / DemoAdmin!2026`);
  console.log(`Test API Key: ${testKey.rawKey}`);
  process.exit(0);
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
