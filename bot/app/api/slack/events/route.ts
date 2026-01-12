import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { WebClient } from "@slack/web-api";

const slack = new WebClient(process.env.SLACK_BOT_TOKEN);

function verifySlackRequest(req: NextRequest, body: string) {
  const timestamp = req.headers.get("x-slack-request-timestamp");
  const signature = req.headers.get("x-slack-signature");

  if (!timestamp || !signature) return false;

  const fiveMinutes = 60 * 5;
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > fiveMinutes) {
    return false;
  }

  const sigBase = `v0:${timestamp}:${body}`;
  const hmac = crypto
    .createHmac("sha256", process.env.SLACK_SIGNING_SECRET!)
    .update(sigBase)
    .digest("hex");

  const expected = `v0=${hmac}`;
  return crypto.timingSafeEqual(
    Buffer.from(expected),
    Buffer.from(signature)
  );
}

export async function POST(req: NextRequest) {
  const body = await req.text();

  if (!verifySlackRequest(req, body)) {
    return new NextResponse("Invalid signature", { status: 401 });
  }

  const payload = JSON.parse(body);

  // URL verification handshake
  if (payload.type === "url_verification") {
    return NextResponse.json({ challenge: payload.challenge });
  }

  // We only care about messages in channels
  if (payload.type === "event_callback") {
    const event = payload.event;

    // Ignore bot messages that are NOT GitHub’s
    if (event.type === "message" && !event.subtype && event.text) {
      const text = event.text.toLowerCase();

      // Heuristic: GitHub issue creation messages usually contain "opened a new issue"
      if (text.includes("opened a new issue")) {
        await slack.chat.postMessage({
          channel: event.channel,
          thread_ts: event.ts,
          blocks: [
            {
              type: "section",
              text: {
                type: "mrkdwn",
                text:
                  "*A new issue was created!*\n" +
                  "If you would like to work on this issue, click the button below.",
              },
            },
            {
              type: "actions",
              elements: [
                {
                  type: "button",
                  text: {
                    type: "plain_text",
                    text: "Work on this issue",
                  },
                  action_id: "claim_issue",
                  value: JSON.stringify({
                    channel: event.channel,
                    thread_ts: event.ts,
                  }),
                },
              ],
            },
          ],
        });
      }
    }
  }

  return NextResponse.json({ ok: true });
}