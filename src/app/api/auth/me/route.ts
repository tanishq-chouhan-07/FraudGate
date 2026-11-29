import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth/session";
import { Membership, Organization } from "@/lib/db/models";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await getAuthContext();
  if (!ctx) {
    return NextResponse.json({ user: null, org: null, organizations: [] }, { status: 200 });
  }

  const memberships = await Membership.find({ userId: ctx.user._id }).lean();
  const orgIds = memberships.map((m) => m.orgId);
  const orgs = await Organization.find({ _id: { $in: orgIds } }).lean();
  const roleMap = new Map(memberships.map((m) => [String(m.orgId), m.role]));

  return NextResponse.json({
    user: {
      id: String(ctx.user._id),
      email: ctx.user.email,
      name: ctx.user.name,
      isPlatformAdmin: ctx.user.isPlatformAdmin,
      totpEnabled: ctx.user.totp?.enabled ?? false,
    },
    org: ctx.org
      ? {
          id: String(ctx.org._id),
          name: ctx.org.name,
          slug: ctx.org.slug,
          plan: ctx.org.plan,
          role: ctx.role,
          settings: ctx.org.settings,
        }
      : null,
    organizations: orgs.map((o) => ({
      id: String(o._id),
      name: o.name,
      slug: o.slug,
      plan: o.plan,
      role: roleMap.get(String(o._id)) ?? "viewer",
    })),
  });
}
