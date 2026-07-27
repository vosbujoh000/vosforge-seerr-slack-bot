# VosForge Seerr Slack Bot

A small Docker service that posts pending Seerr movie and TV requests to Slack with **Approve**, **Decline**, and **Open in Seerr** buttons.

## What it does

- Receives Seerr's `MEDIA_PENDING` webhook.
- Posts a Block Kit message in your Slack channel.
- Uses Slack Socket Mode, so Slack does not need a public callback URL.
- Calls Seerr's API when you press Approve or Decline.
- Updates the original Slack message after the decision.

## 1. Configure the Slack app

In your existing **Seerr Notifications** Slack app:

1. **Socket Mode**: keep it enabled.
2. **Interactivity & Shortcuts**: keep Interactivity enabled.
3. **OAuth & Permissions â†’ Bot Token Scopes**: add `chat:write`.
4. **Install App** or **Reinstall to Workspace** after changing scopes.
5. Copy the **Bot User OAuth Token** beginning with `xoxb-`.
6. Under **Basic Information â†’ App-Level Tokens**, generate a token with `connections:write`; copy the token beginning with `xapp-`.
7. Invite the app to `#media-requests` from Slack, or ensure the app can post there.
8. Get the channel ID by opening the channel details and choosing **Copy channel ID**.

## 2. Get the Seerr API key

In Seerr, open **Settings â†’ General** and copy the API key. The key must belong to an admin-capable Seerr installation because request approval and decline require request-management permission.

## 3. Configure the bot

Copy `.env.example` to `.env` and fill in every value:

```powershell
Copy-Item .env.example .env
notepad .env
```

For Docker Desktop on Windows, these defaults normally work:

```env
SEERR_URL=http://host.docker.internal:5055
SEERR_PUBLIC_URL=https://requests.yourdomain.com
```

Generate a webhook secret in PowerShell:

```powershell
-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 48 | ForEach-Object {[char]$_})
```

Paste the generated value into `WEBHOOK_SECRET`.

## 4. Start it

Open PowerShell in this folder:

```powershell
docker compose up -d --build
docker compose logs -f
```

Expected log lines:

```text
Slack bot connected through Socket Mode.
Seerr webhook receiver listening on port 8787.
```

Check the health endpoint from Windows:

```powershell
Invoke-RestMethod http://localhost:8787/health
```

## 5. Configure Seerr's webhook

In **Seerr â†’ Settings â†’ Notifications â†’ Webhook**:

- Enable Agent: on
- Webhook URL:

```text
http://host.docker.internal:8787/seerr-webhook
```

- Add a custom header:

```text
X-VosForge-Secret: the-same-value-from-WEBHOOK_SECRET
```

- Enable only **Request Pending Approval** for this webhook to avoid duplicate messages.
- JSON Payload:

```json
{
  "notification_type": "{{notification_type}}",
  "event": "{{event}}",
  "subject": "{{subject}}",
  "message": "{{message}}",
  "image": "{{image}}",
  "media_type": "{{media_type}}",
  "media_tmdbid": "{{media_tmdbid}}",
  "request_id": "{{request_id}}",
  "requested_by": "{{requestedBy_username}}",
  "requested_by_email": "{{requestedBy_email}}"
}
```

Save and use **Test**. A generic test may be ignored if Seerr does not send it as `MEDIA_PENDING`; the real test is creating a request that needs approval.

## Important security notes

- Never share screenshots containing `xoxb-`, `xapp-`, the Seerr API key, or the webhook secret.
- Do not expose port 8787 to the public internet. Seerr reaches it locally through Docker Desktop.
- Slack button callbacks arrive over Socket Mode; no public Slack Request URL is required.

## Troubleshooting

### `not_in_channel`
Invite the Slack app to `#media-requests` or recreate the webhook/channel access.

### `missing_scope`
Add `chat:write`, reinstall the app, and replace `SLACK_BOT_TOKEN` if Slack issued a new token.

### Seerr returns 401 or 403
Verify `SEERR_API_KEY` and confirm it has request-management/admin permission.

### Seerr cannot reach the bot
Run:

```powershell
docker compose ps
docker compose logs --tail=100
Invoke-RestMethod http://localhost:8787/health
```

Confirm the Seerr webhook URL uses `host.docker.internal`, not `localhost`.

