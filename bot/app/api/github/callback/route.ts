// app/api/github/callback/route.ts
import { NextRequest, NextResponse } from "next/server";
import fetch from "node-fetch";
import { pool } from "@/lib/db";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const slackId = url.searchParams.get("slack_id");

  if (!code || !slackId) {
    return NextResponse.json({ error: "Missing code or slack_id" }, { status: 400 });
  }

  // Exchange code for access token
  const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      client_id: process.env.GITHUB_CLIENT_ID!,
      client_secret: process.env.GITHUB_CLIENT_SECRET!,
      code,
      redirect_uri: `${process.env.APP_BASE_URL}/api/github/callback?slack_id=${slackId}`,
    }),
  });

  const tokenData = await tokenRes.json();
  const tokenDataTyped = tokenData as { access_token?: string };
  const accessToken = tokenDataTyped.access_token;

  if (!accessToken) {
    return NextResponse.json({ error: "Failed to get access token" }, { status: 400 });
  }

  // Get GitHub username
  const userRes = await fetch("https://api.github.com/user", {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
    },
  });

  const userData = await userRes.json() as { login?: string };
  const githubUsername = userData.login;

  if (!githubUsername) {
    return NextResponse.json({ error: "Failed to get GitHub username" }, { status: 400 });
  }

  // Save slack_id ↔ github_username in Neon
  await pool.query(
    `
    INSERT INTO user_links (slack_id, github_username)
    VALUES ($1, $2)
    ON CONFLICT (slack_id) DO UPDATE SET github_username = EXCLUDED.github_username
    `,
    [slackId, githubUsername]
  );

  return NextResponse.redirect(
    `${process.env.APP_BASE_URL}/?linked=true&github=${githubUsername}`
  );
}