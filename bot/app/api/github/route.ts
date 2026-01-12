// app/api/github/start/route.ts
import { NextRequest, NextResponse } from "next/server";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const slackId = url.searchParams.get("slack_id");

  if (!slackId) {
    return NextResponse.json({ error: "Missing slack_id" }, { status: 400 });
  }

  const params = new URLSearchParams({
    client_id: process.env.GITHUB_CLIENT_ID!,
    redirect_uri: `${process.env.APP_BASE_URL}/api/github/callback?slack_id=${slackId}`,
    scope: "read:user",
    allow_signup: "true",
  });

  return NextResponse.redirect(
    `https://github.com/login/oauth/authorize?${params.toString()}`
  );
}