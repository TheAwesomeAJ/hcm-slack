import { NextRequest, NextResponse } from "next/server";
import { WebClient } from "@slack/web-api";
import { pool } from "@/lib/db";
import fetch from "node-fetch";

const slack = new WebClient(process.env.SLACK_BOT_TOKEN!);


export async function POST(req: NextRequest) {
  const body = await req.text();
  const params = new URLSearchParams(body);
  const payload = JSON.parse(params.get("payload")!);

  if (payload.type !== "block_actions") return NextResponse.json({ ok: true });

  const action = payload.actions[0];
  if (action.action_id !== "claim_issue") return NextResponse.json({ ok: true });

  const userId = payload.user.id;
  const { channel, thread_ts } = JSON.parse(action.value);

  // 1️⃣ Check if user has linked GitHub account
  const res = await pool.query(
    "SELECT github_username FROM user_links WHERE slack_id = $1",
    [userId]
  );

  if (res.rowCount === 0) {
    // User not linked → DM to start OAuth
    const dm = await slack.conversations.open({ users: userId });
    await slack.chat.postMessage({
      channel: dm.channel!.id!,
      blocks: [
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text:
              "Looks like you have not linked your Slack and GitHub account yet!\nClick below to link:",
          },
        },
        {
          type: "actions",
          elements: [
            {
              type: "button",
              text: { type: "plain_text", text: "Link GitHub" },
              url: `${process.env.APP_BASE_URL}/api/github/start?slack_id=${userId}`,
            },
          ],
        },
      ],
    });

    return NextResponse.json({
      response_type: "ephemeral",
      text: "I’ve sent you a DM to link your GitHub account.",
    });
  }

  const githubUsername = res.rows[0].github_username;

  // 2️⃣ Get original Slack message to parse GitHub issue URL
  const messages = await slack.conversations.replies({
    channel,
    ts: thread_ts,
    limit: 1,
  });

  const originalText = messages.messages?.[0]?.text || "";
  const issueUrlMatch = originalText.match(
    /(https:\/\/github\.com\/[^\s]+\/issues\/\d+)/
  );

  if (!issueUrlMatch) {
    return NextResponse.json({
      response_type: "ephemeral",
      text: "Could not find GitHub issue URL in the message.",
    });
  }

  const issueUrl = issueUrlMatch[1];
  const [, , , , owner, repo, , issueNumber] = issueUrl.split("/");

  // 3️⃣ Attempt to assign GitHub issue
  let assignedSuccessfully = false;

  try {
    const assignRes = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/issues/${issueNumber}/assignees`,
      {
        method: "POST",
        headers: {
          Authorization: `token ${process.env.GITHUB_PERSONAL_ACCESS_TOKEN}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ assignees: [githubUsername] }),
      }
    );

    assignedSuccessfully = assignRes.ok;
  } catch (err) {
    console.error("GitHub assign error:", err);
    // fail silently, will log below
  }

  // 4️⃣ Log the assignment in Neon regardless of GitHub success
  await pool.query(
    `INSERT INTO assigned_issues (slack_id, github_username, issue_url)
     VALUES ($1, $2, $3)`,
    [userId, githubUsername, issueUrl]
  );

  // 5️⃣ Post Slack messages
  await slack.chat.postMessage({
    channel,
    thread_ts,
    text: `Issue was claimed by <@${userId}>${assignedSuccessfully ? " and assigned on GitHub" : ""}.`,
  });

  await slack.chat.postEphemeral({
    channel,
    user: userId,
    text: assignedSuccessfully
      ? "This issue was assigned to you on GitHub!"
      : "This issue was claimed by you (GitHub assignment failed, but it's recorded in the system).",
  });

  return NextResponse.json({ ok: true });
}