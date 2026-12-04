# Work with a Bot

A Bot has its own Home for drafts, notes, and reports. You can create and chat with one without adding a code project. Link a project when the Bot needs repository context; delegate code changes to a separate worktree.

Use **Files** on desktop and web, or **Files & topic memories** on mobile, to browse and edit the Bot's text files. Paths belong to the environment running the Bot, not the device you're using to connect.

In a Bot chat, the chat's file browser and new desktop or web terminals open in the Bot's Home instead of the linked project. Workers with their own worktree still open there.

In **Identity**, use `SOUL.md` for the Bot's role and working style. The Bot can draft it on its first turn, and you can change it any time. Use `MEMORY.md` as a short index and topic files under `memory/` for details the Bot can look up when needed.

Enable automatic memory maintenance to keep the index and topic files up to date. It runs only after new conversation activity and while the Bot is not busy. Pick an idle interval or a daily time; daily times use the clock on the server running the Bot.

Switch off **Enabled** to pause look-around schedules, waits, memory maintenance, and incoming Feishu messages without archiving the Bot. You can still open its chats and resume its automations later. Mute a Bot's notifications separately to keep unread dots without desktop notifications, sounds, or in-app alerts.

Use **Tracked items** to keep deliverables and decisions in one place. The Bot and you can create numbered items, and each item keeps its own conversation and related links. Reply with **Wake bot** enabled to send your reply to the item's Bot chat, or to the Bot's primary chat if the original is unavailable. The reply stays in the timeline even if the Bot cannot start a turn.

Snooze items to defer them or close them when no follow-up remains. Both actions are reversible. The Bot's **Mark items stale after** setting controls how long an inactive item can sit before it is flagged. Live threads and workers are shown separately; they aren't converted into tracked items.

Ask a Bot to follow up at a specific time or when a GitHub pull request changes. The wait can be linked to a tracked item and resumes the Bot without leaving a turn running. PR watches require a connected GitHub account with access to the repository. A PR watch that reaches its deadline without a change posts a notification instead of starting a turn.

Review or cancel active waits under **Automations** on web and desktop, or **Waits** on mobile.
