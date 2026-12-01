import { NextResponse } from "next/server";
import { checkPassword, setSessionCookie } from "@/lib/auth";
import { clientKey, LoginThrottle, waitMessage } from "@/lib/throttle";

// One per server instance; see src/lib/throttle.ts.
const throttle = new LoginThrottle();

function tooMany(retryAfterMs: number) {
  return NextResponse.json(
    { error: waitMessage(retryAfterMs) },
    { status: 429, headers: { "Retry-After": String(Math.ceil(retryAfterMs / 1000)) } },
  );
}

export async function POST(req: Request) {
  const key = clientKey(req.headers);
  const check = throttle.check(key);
  if (!check.allowed) return tooMany(check.retryAfterMs);
  const { password } = (await req.json().catch(() => ({}))) as { password?: string };
  if (!password || !checkPassword(password)) {
    const after = throttle.fail(key);
    if (!after.allowed) return tooMany(after.retryAfterMs);
    return NextResponse.json({ error: "Wrong password." }, { status: 401 });
  }
  throttle.succeed(key);
  const res = NextResponse.json({ ok: true });
  setSessionCookie(res);
  return res;
}
