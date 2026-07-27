import express from 'express';
import { App } from '@slack/bolt';

const required = [
  'SLACK_BOT_TOKEN',
  'SLACK_APP_TOKEN',
  'SLACK_CHANNEL_ID',
  'SEERR_URL',
  'SEERR_API_KEY',
  'WEBHOOK_SECRET',
];

for (const name of required) {
  if (!process.env[name]) {
    console.error(`Missing required environment variable: ${name}`);
    process.exit(1);
  }
}

const config = {
  slackChannelId: process.env.SLACK_CHANNEL_ID,
  seerrUrl: process.env.SEERR_URL.replace(/\/$/, ''),
  seerrPublicUrl: (process.env.SEERR_PUBLIC_URL || process.env.SEERR_URL).replace(/\/$/, ''),
  seerrApiKey: process.env.SEERR_API_KEY,
  webhookSecret: process.env.WEBHOOK_SECRET,
  port: Number(process.env.PORT || 8787),
};

const slack = new App({
  token: process.env.SLACK_BOT_TOKEN,
  appToken: process.env.SLACK_APP_TOKEN,
  socketMode: true,
});

function text(value, fallback = 'Unknown') {
  return value === undefined || value === null || value === '' ? fallback : String(value);
}

function requestUrl(requestId) {
  return `${config.seerrPublicUrl}/requests/${encodeURIComponent(requestId)}`;
}

function pendingBlocks(payload) {
  const mediaType = payload.media_type === 'tv' ? 'TV' : 'Movie';
  const icon = payload.media_type === 'tv' ? '📺' : '🎬';
  const requester = text(payload.requested_by);
  const requestId = text(payload.request_id);
  const title = text(payload.subject, 'New media request');
  const overview = text(payload.message, 'No description provided.');

  const blocks = [
    {
      type: 'header',
      text: { type: 'plain_text', text: `${icon} New ${mediaType} Request`, emoji: true },
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*${title}*\nRequested by: *${requester}*\nRequest ID: \`${requestId}\``,
      },
      ...(payload.image
        ? { accessory: { type: 'image', image_url: payload.image, alt_text: `${title} poster` } }
        : {}),
    },
    {
      type: 'section',
      text: { type: 'mrkdwn', text: overview.slice(0, 2900) },
    },
    {
      type: 'actions',
      block_id: `request_actions_${requestId}`,
      elements: [
        {
          type: 'button',
          action_id: 'approve_request',
          text: { type: 'plain_text', text: 'Approve', emoji: true },
          style: 'primary',
          value: requestId,
          confirm: {
            title: { type: 'plain_text', text: 'Approve request?' },
            text: { type: 'mrkdwn', text: `Approve *${title}* in Seerr?` },
            confirm: { type: 'plain_text', text: 'Approve' },
            deny: { type: 'plain_text', text: 'Cancel' },
          },
        },
        {
          type: 'button',
          action_id: 'decline_request',
          text: { type: 'plain_text', text: 'Decline', emoji: true },
          style: 'danger',
          value: requestId,
          confirm: {
            title: { type: 'plain_text', text: 'Decline request?' },
            text: { type: 'mrkdwn', text: `Decline *${title}* in Seerr?` },
            confirm: { type: 'plain_text', text: 'Decline' },
            deny: { type: 'plain_text', text: 'Cancel' },
          },
        },
        {
          type: 'button',
          action_id: 'open_request',
          text: { type: 'plain_text', text: 'Open in Seerr', emoji: true },
          url: requestUrl(requestId),
          value: requestId,
        },
      ],
    },
  ];

  return blocks;
}

function completedBlocks(originalBlocks, status, actor) {
  const approved = status === 'approved';
  const statusText = approved ? '✅ Approved' : '❌ Declined';
  const blocks = (originalBlocks || []).filter((block) => block.type !== 'actions');
  blocks.push({
    type: 'context',
    elements: [
      {
        type: 'mrkdwn',
        text: `${statusText} by *${actor}*`,
      },
    ],
  });
  return blocks;
}

async function updateSeerrRequest(requestId, status) {
  const response = await fetch(
    `${config.seerrUrl}/api/v1/request/${encodeURIComponent(requestId)}/${status}`,
    {
      method: 'POST',
      headers: {
        'X-Api-Key': config.seerrApiKey,
        Accept: 'application/json',
      },
    },
  );

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Seerr returned ${response.status}: ${body.slice(0, 500)}`);
  }

  return response.json();
}

async function handleDecision({ ack, body, client, action }, status) {
  await ack();

  const requestId = action.value;
  const actor = body.user?.name || body.user?.username || body.user?.id || 'Slack user';

  try {
    await updateSeerrRequest(requestId, status);
    await client.chat.update({
      channel: body.channel.id,
      ts: body.message.ts,
      text: `Request ${requestId} ${status} by ${actor}`,
      blocks: completedBlocks(body.message.blocks, status, actor),
    });
  } catch (error) {
    console.error(`Failed to ${status} request ${requestId}:`, error);
    await client.chat.postEphemeral({
      channel: body.channel.id,
      user: body.user.id,
      text: `Could not ${status} request ${requestId}: ${error.message}`,
    });
  }
}

slack.action('approve_request', async (args) => handleDecision(args, 'approve'));
slack.action('decline_request', async (args) => handleDecision(args, 'decline'));

const server = express();
server.use(express.json({ limit: '256kb' }));

server.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'vosforge-seerr-slack-bot' });
});

server.post('/seerr-webhook', async (req, res) => {
  const suppliedSecret = req.get('X-VosForge-Secret');

  if (suppliedSecret !== config.webhookSecret) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const payload = req.body || {};

  console.log(
    'Received Seerr webhook:',
    JSON.stringify(payload, null, 2),
  );

  if (payload.notification_type !== 'MEDIA_PENDING') {
    return res.status(202).json({
      ignored: true,
      notification_type: payload.notification_type,
    });
  }

  if (!payload.request_id) {
    return res.status(400).json({
      error: 'request_id is required',
    });
  }

  try {
    const result = await slack.client.chat.postMessage({
      channel: config.slackChannelId,
      text: `New ${payload.media_type || 'media'} request: ${payload.subject || 'Untitled'}`,
      blocks: pendingBlocks(payload),
    });

    return res.status(201).json({
      ok: true,
      ts: result.ts,
    });
  } catch (error) {
    console.error('Failed to post Slack message:', error);

    return res.status(502).json({
      error: error.message,
    });
  }
});

await slack.start();
server.listen(config.port, '0.0.0.0', () => {
  console.log(`Slack bot connected through Socket Mode.`);
  console.log(`Seerr webhook receiver listening on port ${config.port}.`);
});
