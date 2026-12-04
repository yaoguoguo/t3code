# Connect a Bot to Feishu or Lark

A T3 Code Bot can receive direct messages or group mentions and send its final replies back to the same chat. You can open linked T3 conversations from the Bot's Feishu / Lark settings on desktop, web, or mobile.

1. In the Feishu or Lark developer console, create an internal app and enable its bot capability. Give it permission to receive the messages you want it to handle and to send messages as the app.
2. On desktop or web, open the Bot's chat from **Bots** in the sidebar, then select the Bot's name and go to **Automations**. On mobile, open the Bot editor. Expand **Feishu / Lark**, choose the app's region, and enter its App ID and App Secret. If you set an Encrypt Key or Verification Token in the developer console, enter the same values here. Save, then select **Test connection** to confirm the bot's identity.
3. In the developer console, choose to receive events at a server URL and register the Bot's **Webhook URL**. If T3 Code shows only a path, prepend your environment's public HTTPS origin. Subscribe to `im.message.receive_v1`, publish the app, and send a direct message or mention the bot in a group.

Register only chats and people you trust: their messages can start agent runs with the Bot's configured permissions, and replies leave your environment. **Primary chat** connects one direct chat to the Bot's existing conversation. Choose **Separate thread per chat** to keep direct conversations apart.

To restrict who can start a run, set **Who can ask** to **Only allowed users** and add their Feishu app-specific `open_id` values. You can pick from recent senders or enter IDs directly. An empty list blocks everyone. Keep the webhook URL private and configure Feishu's webhook verification; the list filters sender IDs from events, not the events' origin.

To pause incoming messages without losing settings, disable the channel. To revoke the existing webhook URL, rotate its token and update the event subscription. Disconnecting removes the credentials and chat links but keeps the T3 conversations.
