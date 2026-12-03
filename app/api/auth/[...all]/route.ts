import { NextResponse } from "next/server";
import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/lib/auth";

const handler = toNextJsHandler(auth);

export const GET = handler.GET;

export async function POST(request: Request) {
  const url = new URL(request.url);
  if (url.pathname.includes("/sign-up")) {
    return NextResponse.json(
      { error: "Public registration is disabled. Contact an administrator." },
      { status: 403 }
    );
  }
  return handler.POST(request);
}
