import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { admin } from "better-auth/plugins";
import { nextCookies } from "better-auth/next-js";
import { prisma } from "@/lib/prisma";

function resolveBaseUrl(): string | undefined {
  if (process.env.BETTER_AUTH_URL) return process.env.BETTER_AUTH_URL;
  if (process.env.RAILWAY_PUBLIC_DOMAIN) {
    return `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`;
  }
  return process.env.NEXT_PUBLIC_APP_URL || undefined;
}

export const auth = betterAuth({
  database: prismaAdapter(prisma, {
    provider: "postgresql",
  }),
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: resolveBaseUrl(),
  trustedOrigins: (request) => {
    const origins = new Set<string>(["http://localhost:3000"]);
    for (const raw of [
      process.env.BETTER_AUTH_URL,
      process.env.NEXT_PUBLIC_APP_URL,
      process.env.RAILWAY_PUBLIC_DOMAIN
        ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`
        : undefined,
    ]) {
      if (!raw) continue;
      try {
        origins.add(new URL(raw).origin);
      } catch {
        // ignore invalid URL
      }
    }
    if (process.env.TRUSTED_ORIGINS) {
      for (const o of process.env.TRUSTED_ORIGINS.split(",")) {
        if (o.trim()) origins.add(o.trim());
      }
    }
    const host =
      request?.headers.get("x-forwarded-host") || request?.headers.get("host");
    const proto = request?.headers.get("x-forwarded-proto") || "https";
    if (
      host &&
      (host.endsWith(".up.railway.app") ||
        host.endsWith(".vercel.app") ||
        host.startsWith("localhost"))
    ) {
      origins.add(`${proto}://${host}`);
    }
    return Array.from(origins);
  },
  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7, // 7 days
    updateAge: 60 * 60 * 24, // Refresh session every 24h
  },
  user: {
    additionalFields: {
      mustChangePassword: {
        type: "boolean",
        required: false,
        defaultValue: true,
        input: false,
      },
      isActive: {
        type: "boolean",
        required: false,
        defaultValue: true,
        input: false,
      },
    },
  },
  databaseHooks: {
    session: {
      create: {
        before: async (session) => {
          const dbUser = await prisma.user.findUnique({
            where: { id: session.userId },
            select: { isActive: true, banned: true, email: true },
          });

          if (!dbUser || !dbUser.isActive || dbUser.banned) {
            throw new Error(
              "This account is disabled. Please contact your administrator."
            );
          }

          return { data: session };
        },
        after: async (session) => {
          try {
            const dbUser = await prisma.user.findUnique({
              where: { id: session.userId },
              select: { email: true },
            });
            await prisma.auditLog.create({
              data: {
                userId: session.userId,
                userEmail: dbUser?.email ?? null,
                action: "LOGIN",
                targetName: dbUser?.email ?? session.userId,
                ipAddress: session.ipAddress ?? null,
                userAgent: session.userAgent ?? null,
              },
            });
          } catch (err) {
            console.error("Failed to record LOGIN audit log:", err);
          }
        },
      },
      delete: {
        after: async (session) => {
          try {
            const dbUser = await prisma.user.findUnique({
              where: { id: session.userId },
              select: { email: true },
            });
            await prisma.auditLog.create({
              data: {
                userId: session.userId,
                userEmail: dbUser?.email ?? null,
                action: "LOGOUT",
                targetName: dbUser?.email ?? session.userId,
                ipAddress: session.ipAddress ?? null,
                userAgent: session.userAgent ?? null,
              },
            });
          } catch (err) {
            console.error("Failed to record LOGOUT audit log:", err);
          }
        },
      },
    },
  },
  plugins: [
    admin({
      defaultRole: "user",
      adminRoles: ["admin"],
    }),
    nextCookies(),
  ],
});

export type Session = typeof auth.$Infer.Session;
