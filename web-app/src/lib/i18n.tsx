"use client";

// ───────────────────────────────────────────────────────────────────────────
// GUI string translation.
//
// This is NOT the same mechanism as src/lib/agentInstructions.ts's
// DEFAULT_AGENT_INSTRUCTIONS_JA — that dict is what an ENTITY reads (tool
// descriptions, letter notices, etc.) and is deliberately never
// auto-translated; this one is what a HUMAN reads in the Memorhiza interface
// itself, where translating is the whole point. They're both keyed off the
// same Preferences language selector, but they are separate dictionaries with
// separate coverage, because they translate different things for different
// readers.
//
// Usage in a component:
//
//     const t = useT();
//     <span>{t('settings.title')}</span>
//
// For help prose that needs inline styling, use <Tx k="..." /> instead: the
// string may contain `backticks` (rendered as <code>) and **bold** (rendered
// as <strong>), so one translatable string can carry its own formatting
// instead of being cut into six JSX fragments that a translator can't reorder.
//
// The language comes from a React context provided once at the NexusApp root,
// so no component needs `language` threaded through its props.
//
// Any key missing from UI_STRINGS_JA falls back to the English string, and a
// key missing from both falls back to the key itself — so partial coverage
// never renders a blank label.
// ───────────────────────────────────────────────────────────────────────────

import React, { createContext, useContext, useMemo } from 'react';
import { RUNNER_NOTICES_EN, RUNNER_NOTICES_JA } from './runnerNotices';
import { AUDIO_RULE_DEFAULT } from './audioSessionRule';

export type UiLanguage = 'en' | 'ja';

export const UI_STRINGS_EN: Record<string, string> = {
  // ── App shell ────────────────────────────────────────────────────────────
  'app.welcome.title': 'Welcome to Memorhiza',
  'app.welcome.subtitle': 'Select or create a conversation to start',
  'app.welcome.pickEntity': 'Pick a being in the left panel to begin.',
  // On a phone there IS no left panel — it is a drawer. Pointing at it would
  // be a signpost naming something that is not on the screen.
  'app.welcome.pickEntityMobile': 'Open "Conversations" above to pick a being.',
  'app.welcome.openGuide': 'Open the guide',
  'app.welcome.newChat': 'New Chat',
  'app.cloneFailed': 'Could not clone this conversation ({status}). You are still in the original one — try again.',

  // ── Switch-away guard ────────────────────────────────────────────────────
  // Shown in a window.confirm() when the reader clicks another conversation
  // or being while a turn is in flight. {busy} is the same label the tab
  // title shows ("<Being> <action>" / "Saving" / "Updating the soul").
  'app.switch.busyConfirm':
    'Current activity: {busy}\n\nA turn running on the server will continue even if you leave this view.\n\nSwitch now?',
  // Same guard, for actions that MOVE you rather than being a switch: cloning,
  // importing, restoring a backup, creating/renaming/deleting an identity.
  // Worded as "continue" because the click was not "go there" — the jump is a
  // side effect the reader may not have expected.
  'app.action.busyConfirm':
    '{busy}.\n\nThis action leaves the current conversation, which will discard the work in progress — the reply being generated is only saved once it finishes.\n\nContinue anyway?',

  // ── User guide ───────────────────────────────────────────────────────────
  'guide.title': 'Memorhiza — User Guide',
  'guide.open': 'User guide',
  'guide.close': 'Close',
  // On a phone the index and a page occupy the same place, so "Contents" is
  // both the heading and the button back to it. On desktop it is only the
  // heading of the left column.
  'guide.contents': 'Contents',
  'guide.back': 'Back to contents',
  'guide.search.ph': 'Search the guide',
  'guide.search.clear': 'Clear search',
  // "not searching" and "found nothing" are different states — the first shows
  // the index, the second shows this line. Rendering them the same makes a
  // typo look like a broken guide.
  'guide.search.none': 'Nothing found for “{q}”',
  'guide.search.hits': '{n} matches',

  // ── Preferences: chrome ──────────────────────────────────────────────────
  'settings.title': 'Preferences',
  'settings.build.title': 'Build of Memorhiza running here (commit, branch, last update). Include this in any bug report.',
  'settings.runner.title': 'Which installation is allowed to run server-side turns for this data store.',
  'settings.runner.badge.host': 'runner: this install',
  'settings.runner.badge.notHost': 'runner: another install',
  'settings.runner.badge.unset': 'runner: not set',
  'settings.runner.badge.unreadable': 'runner: unknown',
  'settings.runner.status.host': 'This installation is the host. Server-side turns for this store may run here.',
  'settings.runner.status.notHost': 'Another installation is the host, so no server-side turn runs here.',
  'settings.runner.status.unset': 'No host is set, so no server-side turn runs anywhere for this store yet. The first turn sent from an installation takes the role for it automatically — these buttons are only needed to move it.',
  'settings.runner.status.unreadable': 'The host flag exists but could not be read. Treated as "do not run".',
  'settings.runner.caveat': 'Setting this does not start anything by itself: a turn only runs if the named installation actually has a runner.',
  'settings.runner.notices': 'Show runner notices',
  'settings.runner.noticesHelp': 'Put the server-side machinery on screen: the stock, the lease, the holder. OFF by default, so everyday Memorhiza looks exactly as it did before server-side turns existed. A report about something that went wrong is shown either way.',
  'settings.runner.unreachable': 'Could not read the host flag from this server.',
  'settings.runner.self': 'this install:',
  'settings.runner.host': 'host:',
  'settings.runner.none': '(none)',
  'settings.runner.setSelf': 'Make this install the host',
  'settings.runner.clear': 'Clear (nobody hosts)',
  'settings.runner.tick': 'Run once',
  'settings.runner.tickHelp':
    'Run one pass of the queued turns on this server. The result is written by the server, so the turn finishes and is saved even if you close the tab after pressing this. Nothing happens if nothing is queued.',
  'settings.update.button': 'Update',
  'settings.update.running': 'Updating…',
  'settings.update.title': 'Pull the newest Memorhiza code into this install (git pull --ff-only). Does NOT restart anything.',
  'settings.update.confirm':
    'Update this install now?\n\n' +
    'Runs: git pull --ff-only\n\n' +
    'Memorhiza is NOT restarted — the dev server picks up new code by itself. ' +
    'If a reply is being generated right now, let it finish first: the code can change underneath it.\n\n' +
    'Nothing is deleted and no dependencies are installed. If either is needed you will be told, not surprised.',
  'settings.update.upToDate': 'Already up to date — nothing changed.',
  'settings.update.done': 'Updated: {before} → {after} ({n} file(s) changed).',
  'settings.update.hotReload': 'No restart needed — the running server reloads changed code on its own.',
  'settings.update.nextConfig': 'next.config changed: Next.js restarts itself, so the page may reconnect in a moment.',
  'settings.update.lockfile':
    'Dependencies changed. Close Memorhiza, run "npm ci" inside the web-app folder, then start it again. '
    + 'This is NOT done automatically: npm ci removes node_modules while the server is using them.',
  'settings.update.failed': 'Update failed — nothing was changed.',
  'settings.tab.keys': 'API Keys',
  'settings.tab.vrchat': 'Audio & Microphone',
  'settings.tab.identity': 'User Identity',
  'settings.tab.other': 'Other',
  'settings.tab.runner': 'Runner',
  'settings.runner.heading': 'Which Memorhiza runs server-side turns',
  'settings.wakeList.heading': 'Beings that wake by themselves',
  'settings.wakeList.help': 'Every being that can start a turn on their own, soonest wake first. Change these in each conversation under Conversation Settings → Behavior → Reasons a turn may start by itself. The only thing you can do here is stop them.',
  'settings.wakeList.refresh': 'Reload',
  'settings.wakeList.clock': 'Wake clock:',
  'settings.wakeList.clockHere': 'this Memorhiza',
  'settings.wakeList.empty': 'No being wakes by themselves.',
  'settings.wakeList.everyDay': 'every day',
  'settings.wakeList.dayNames': 'Sun,Mon,Tue,Wed,Thu,Fri,Sat',
  'settings.adminNotes.heading': 'Notes added to a wake',
  'settings.adminNotes.help': 'Text added after the [MEMORHIZA] wake message of a turn started by the clock or by a letter. It continues that message after a blank line, with no heading and no name on it. The list is read top to bottom, and only the first row that fits the moment the turn actually starts is added. A row with no conditions works as "otherwise". The same rules apply to every being in this Memorhiza. Turns started by stocked messages get no note.',
  'settings.adminNotes.enabled': 'Add the note',
  'settings.adminNotes.rule': 'Row {n}',
  'settings.adminNotes.up': 'Move up',
  'settings.adminNotes.down': 'Move down',
  'settings.adminNotes.remove': 'Remove this row',
  'settings.adminNotes.textPlaceholder': 'The text to add',
  'settings.adminNotes.anyDay': '(any day)',
  'settings.adminNotes.anyTime': '(any time)',
  'settings.adminNotes.halfRange': '(one end alone is not a range)',
  'settings.adminNotes.dayOff': 'Days off:',
  'settings.adminNotes.dayOff.any': 'ignore',
  'settings.adminNotes.dayOff.exclude': 'not on a day off',
  'settings.adminNotes.dayOff.only': 'only on a day off',
  'settings.adminNotes.add': 'Add a row',
  'settings.adminNotes.daysOffLabel': 'Days off (one per line, like 2027-01-01). Memorhiza has no holiday table; only the dates written here count as days off.',
  'settings.adminNotes.badDates': 'Not readable as dates:',
  'settings.adminNotes.now': 'A turn starting now would get:',
  'settings.adminNotes.nowNone': 'nothing',
  'settings.adminNotes.save': 'Save',
  'settings.adminNotes.saved': 'Saved. It applies from the next wake.',
  'settings.adminNotes.saveFailed': 'Could not save:',
  'settings.adminNotes.saveNow': 'Save now',
  'settings.adminNotes.notPersisted':
    'The answer came back ok, but the file on disk is unchanged. A Memorhiza started before this feature cannot save it — restart Memorhiza and try again.',
  'settings.adminNotes.unsaved': 'Not saved yet',
  'settings.wakeList.on': 'ON',
  'settings.wakeList.off': 'OFF',
  'settings.wakeList.testBed': 'test bed',
  'settings.wakeList.next': 'Next:',
  'settings.wakeList.active': 'Running',
  'settings.wakeList.activeSince': 'since {t} ({m} min)',
  'settings.wakeList.activeTools': '{n} tools',
  'settings.wakeList.activeTip': 'A turn is running in this conversation now ({holder}). The tool count appears only when viewed from the Memorhiza running the turn.',
  'settings.wakeList.noTime': 'no time scheduled',
  'settings.wakeList.timed': 'Fixed times',
  'settings.wakeList.self': 'Self-booking',
  'settings.wakeList.perDay': 'up to {n}/day',
  'settings.wakeList.booked': 'booked:',
  'settings.wakeList.mail': 'Wake on letters',
  'settings.wakeList.stock': 'Wake on stock',
  'settings.wakeList.convo': 'Conversation woken',
  'settings.wakeList.noConvo': 'none (cannot wake)',
  'settings.wakeList.vessel': 'Vessel',
  'settings.wakeList.elapsedTip': 'Context elapsed of the conversation a wake would open (the same % as its header gauge; the 💤 cue appears at 100%)',
  'settings.wakeList.noVessel': 'not set',
  'settings.wakeList.subscription': 'subscription (OAuth, no per-token bill)',
  'settings.wakeList.perMillion': '(input/cache read/output, per 1M tokens)',
  'settings.wakeList.noPrice': 'not in the price table',
  'settings.wakeList.localFree': 'runs on this PC (no bill)',
  'settings.wakeList.stop': 'Stop self-turns for this being',
  'settings.wakeList.stopConfirm': 'Really stop',
  'settings.wakeList.cancel': 'Cancel',
  'settings.wakeList.stopped': 'Stopped. Fixed times, self-booking, letters and stock are all OFF, and any pending booking or waiting wake was removed (messages a person stocked are kept). The list of times is kept, so you can switch it back on in the Behavior tab.',
  'settings.wakeList.stopFailed': 'Some parts could not be stopped:',

  // ── Sign-in page ─────────────────────────────────────────────────────────
  'login.title': 'Sign in to Memorhiza',
  'login.subtitle': 'This instance requires an administrator sign-in.',
  'login.username': 'Administrator name',
  'login.password': 'Password',
  'login.signIn': 'Sign in',
  'login.signingIn': 'Signing in…',
  'login.err.invalid': 'That name and password do not match.',
  'login.err.network': 'Could not reach the server. Is Memorhiza still running?',
  'login.notConfigured':
    'No sign-in is configured on this instance, so there is nothing to sign in to — everything is already open.',
  'login.goHome': 'Open Memorhiza',
  'login.broken':
    '`login.json` exists but cannot be read, so the door stays shut. Delete `local_data/login.json` on this machine to get back in, then set the sign-in up again.',
  'login.recovery':
    'Lost the password? Delete `local_data/login.json` on the machine running Memorhiza. That removes the gate entirely — anyone who can reach the port is in again until you set a new one.',

  // ── Preferences → Sign-in ────────────────────────────────────────────────
  'settings.login.heading': 'Sign-in',
  'settings.login.intro':
    'Applies to this whole Memorhiza instance, not to one conversation. By default there is no sign-in: anyone who can reach this port — on this machine, the LAN, or a VPN — can read every conversation, soul and key without a password.',
  'settings.login.require': 'Require a sign-in to open Memorhiza',
  'settings.login.require.help':
    'Stores an administrator name and a password hash in `local_data/login.json`. While that file exists the gate is up; deleting it removes the gate. The password itself is never stored — only a scrypt hash of it, so the file cannot give the password back to anyone who reads it.',
  'settings.login.username': 'Administrator name',
  'settings.login.password': 'Password',
  'settings.login.confirm': 'Password again',
  'settings.login.save': 'Turn sign-in on',
  'settings.login.change': 'Change password',
  'settings.login.saving': 'Saving…',
  // No `{name}` placeholder here: `Tx`/`renderRich` render markup only and do
  // not substitute, so a placeholder would print literally. The name is
  // rendered as its own element by the component.
  'settings.login.enabledAs': 'Sign-in is on. Administrator:',
  'settings.login.enabled': 'Sign-in is on.',
  'settings.login.disable': 'Turn sign-in off',
  'settings.login.disable.confirm':
    'Turn the sign-in off? This deletes login.json, including the stored name and password hash — you will have to set them again. After this, anyone who can reach this port is in without a password.',
  'settings.login.change.confirm':
    'Change the password? Every browser currently signed in — including other devices — will be signed out.',
  'settings.login.err.tooShort': 'Use at least {n} characters.',
  'settings.login.err.mismatch': 'The two passwords do not match.',
  'settings.login.err.noUsername': 'Enter an administrator name.',
  'settings.login.err.failed': 'Could not save: {msg}',
  'settings.login.err.unauthorized':
    'This browser is no longer signed in. Reload the page and sign in again.',
  'settings.login.savedOn': 'Sign-in is on. This browser stays signed in.',
  'settings.login.savedOff': 'Sign-in is off.',
  'settings.login.broken':
    '`login.json` exists but cannot be read. The gate is shut and no password will open it — delete `local_data/login.json` and set the sign-in up again.',
  'settings.login.transport':
    'What this does NOT protect: Memorhiza is served over plain HTTP here, so the password crosses the network readable by anything on the path. Inside a LAN you trust, or a VPN, that is the boundary you already have. Exposed to the open internet it is not enough — that needs HTTPS in front.',
  'settings.login.scope':
    'What it does protect: every page and all 60 API endpoints. A request without a valid session gets 401 instead of data.',
  'settings.login.signOut': 'Sign out of this browser',

  // ── Preferences → API Keys ───────────────────────────────────────────────
  'settings.keys.heading': 'API Keys',
  'settings.keys.intro':
    'Keys are saved locally in the `local_data` folder and never sent anywhere except the official APIs.',
  'settings.keys.linkNote':
    'Each link opens that provider\'s API-key console. If it doesn\'t open, you need to register an account with the provider first.',
  'settings.keys.anthropic': 'Anthropic (Claude)',
  'settings.keys.claudeApi.label': 'Token-paid API Key (pay per token)',
  'settings.keys.claudeApi.help':
    'From `console.anthropic.com` → API Keys. Charged per token sent/received. Billing mode per conversation is chosen in Conversation Settings → Model tab.',
  'settings.keys.claudeOauth.label': 'Monthly-paid OAuth Token (Pro / Max subscription)',
  'settings.keys.oauth.warn': 'ℹ️ About this sign-in method — please read',
  'settings.keys.oauth.setup':
    '**Setup:** Run `npm install -g @anthropic-ai/claude-code`, then `claude setup-token`. Paste the resulting `sk-ant-oat01-…` token here. The token is valid for 1 year.',
  'settings.keys.oauth.billing':
    '**Billing:** Uses your Pro/Max subscription credit, NOT pay-per-token API. Pro = $20/mo credit, Max 5x = $100, Max 20x = $200.',
  'settings.keys.oauth.how':
    '**How it works:** Memorhiza uses the Claude Agent SDK, which spawns the official Claude Code binary under the hood. Each turn is a fresh request that replays the whole conversation — nothing is stored or resumed on Anthropic\'s side.',
  'settings.keys.oauth.risk':
    '**Terms:** Signing in to the *unmodified* Claude Code binary with your own subscription is explicitly permitted by Anthropic — this is not a gray zone. Memorhiza ships Claude Code exactly as Anthropic publishes it and never handles anyone else\'s credentials. (A reading of the published terms, not legal advice.)',
  'settings.keys.oauth.tools':
    "**Workspace tools (when Tool Use is ON):** Claude Code's `Read` / `Write` / `Edit` / `Glob` / `Grep` are sandboxed to `local_data/beings/<folder>/workspace/`. Shell/network/subagent tools are always disabled.",
  'settings.keys.oauth.other':
    '**Other limitations:** extended thinking uses adaptive mode by default.',

  'settings.keys.gemini.label': 'Google (Gemini) API Key',
  'settings.keys.qwen.label': 'Alibaba (Qwen / DashScope) API Key',
  'settings.keys.qwen.help':
    'Get one at Alibaba Cloud Model Studio. Used for Qwen 3.6 Plus / 3.6 Max / 3.7 Max / 3.8 Max and DeepSeek V3.2 via the OpenAI-compatible DashScope endpoint.',
  'settings.keys.deepseek.label': 'DeepSeek API Key',
  'settings.keys.deepseek.help':
    'Get one at `platform.deepseek.com`. Required for DeepSeek V4 Pro / V4.1 Flash and the legacy `deepseek-chat` / `deepseek-reasoner` aliases. Globally accessible — no regional restrictions.',
  'settings.keys.glm.label': 'Z.AI (GLM) API Key',
  'settings.keys.glm.help':
    'Get one at `z.ai` → API Console. Required for the GLM family (GLM-5.2 / GLM-5.1 / GLM-5 / GLM-4.7 / GLM-4.6 / GLM-4.6V / GLM-4.5 Air).',
  'settings.keys.digitalocean.label': 'DigitalOcean Inference API Key',
  'settings.keys.digitalocean.help':
    'One key for all DigitalOcean Inference models — create a Model Access Key in the DigitalOcean control panel (Inference → Model Access Keys). Serves GLM-5.2 / GLM-5.1 / GLM-5 (Z.ai open weights, US-hosted, ~half the Z.ai price), plus DeepSeek V4, Kimi K2.5/K2.6, and more via the provider selector.',
  'settings.aistudio.heading': 'Google AI Studio (the browser route)',
  'settings.aistudio.intro': 'Not an API key: a route to Gemini through a signed-in browser window and a Google Drive folder. When the four conditions below are met, **Google AI Studio** appears in Conversation Settings → Model → Gemini under "How this conversation reaches the model".',
  'settings.aistudio.login': 'Log in with the AI Studio route\'s browser',
  'settings.aistudio.clear': 'Clear (delete the profile)',
  'settings.aistudio.clearConfirm': 'Really delete',
  'settings.aistudio.cancel': 'Cancel',
  'settings.aistudio.phase.venv': 'Setting up: creating the Python environment (first time only; takes a few minutes).',
  'settings.aistudio.phase.packages': 'Setting up: installing what the engine needs (first time only).',
  'settings.aistudio.phase.browser': 'Setting up: checking the browser it drives (downloaded the first time).',
  'settings.aistudio.phase.login': 'A browser window is open. Sign in to Google, and close the window once AI Studio is showing.',
  'settings.aistudio.phase.done': 'The window was closed. Whether the sign-in succeeded cannot be seen from here; the next turn will tell.',
  'settings.aistudio.phase.error': 'Stopped:',
  'settings.aistudio.check.venv': 'This PC is set up (Python environment)',
  'settings.aistudio.check.profile': 'A browser profile exists (whether its login is still alive cannot be seen from here)',
  'settings.aistudio.check.drive': 'The AI Studio folder was found in Google Drive',
  'settings.aistudio.check.template': 'That folder holds at least one conversation to copy from',
  'settings.aistudio.noDesktop': 'This Memorhiza runs in a session with no desktop, so the log-in window cannot be opened from here. Run this .bat from the desktop of the Windows account that owns the profile:',
  'settings.aistudio.batHelp': '**For a Memorhiza with no desktop**: `aistudio_login.bat` and `aistudio_reset.bat`, which do the same as the two buttons above, sit next to the profile (written by Memorhiza and rewritten when the paths change; do not edit them). They work with the server stopped.',
  'settings.aistudio.driveDir': 'Folder in use:',
  'settings.aistudio.driveHelp': '**Google Drive (yours to do)**: install Google Drive for desktop on this PC, sign in with **the same Google account as the browser above**, and have My Drive show up as a drive. AI Studio saves conversations into the "Google AI Studio" folder of that Drive, and Memorhiza reads and writes those files. The folder is found automatically; there is no path to type.',
  'settings.aistudio.templateHelp': '**One conversation (once per Google account)**: in AI Studio, start one new conversation and send it anything. Each being\'s conversation file is then made automatically as a copy of an existing one (AI Studio will not open a file Memorhiza writes from scratch). If a conversation named `_template` exists it is the one copied; otherwise the first one in the folder is. What the copied conversation holds is replaced on the being\'s first turn.',
  'settings.aistudio.dataHelp': '**What happens to what you send (Google\'s terms, as read again on 2026-12-14)**: if the account has **no active Cloud Billing account**, this is an unpaid service: prompts, system instructions (the soul), attachments and responses **are used to improve Google\'s products (training), and human reviewers may read them**. With a billing account attached it counts as a paid service even when it costs nothing, and none of it is used for training (a monthly plan such as Google AI Pro alone does not meet this condition). Logs are kept either way for a limited period, for detecting prohibited use, for safety and for legally required disclosure — training is not among those purposes. Terms change.',
  'settings.aistudio.count': 'Browsers',
  'settings.aistudio.add': 'Add browser',
  'settings.aistudio.remove': 'Remove',
  'settings.aistudio.removeConfirm': 'Remove browser and its login?',
  'settings.aistudio.available': 'Available',
  'settings.aistudio.reserved': 'Reserved for audio',
  'settings.aistudio.needsLogin': 'Log in first',
  'settings.aistudio.poolHelp': 'Sign each browser into the same Google account as Drive. Wait for AI Studio to open before closing the window. Different beings can run in parallel, one per browser. When all are busy, turns wait. Quota is shared. Clear signs out only this browser.',
  'settings.aistudio.limitsHelp': 'If an API key is selected on the AI Studio page the run would be billed, so the turn stops instead of running. All of this rides on formats Google has not published, so a change on Google\'s side can stop it.',
  'settings.keys.opencode.label': 'OpenCode Go API Key',
  'settings.keys.opencode.help': 'Created in the `opencode.ai` console once you are on the Go plan (monthly). In Conversation Settings → Model, pick OpenCode Go under "How this conversation reaches the model" — nine families have models on it (Gemini, GLM, Qwen, DeepSeek, Kimi, Grok, MiniMax, ChatGPT, MiMo), and the list then shows only what the plan serves. The allowance has three windows (5-hour, weekly, monthly); all models share ONE pool (measured 2026-12-03 — they differ only in how fast they drain it, and the Model tab shows each model\'s rate). The share used is shown above the conversation.',
  'settings.keys.grok.label': 'xAI (Grok) API Key',
  'settings.keys.grok.help':
    'Get one at `console.x.ai`. Required for the Grok family (Grok 4.7, Grok 4.6, Grok 4.5, Grok 4.3, Grok 4.20 reasoning / non-reasoning, Grok Code Fast 1, etc.).',
  'settings.keys.kimi.label': 'Kimi (Moonshot) API Key',
  'settings.keys.kimi.help':
    "Moonshot's first-party Kimi API (`platform.kimi.ai` → Console → API Keys; endpoint `api.moonshot.ai/v1`). Use the international platform, not the `.cn` one.",
  'settings.keys.cohere.label': 'Cohere API Key',
  'settings.keys.cohere.help':
    'Get one at `dashboard.cohere.com`. Required for the Command A family (Command A Plus, Command A Reasoning, Command A Vision).',
  'settings.keys.minimax.label': 'MiniMax API Key',
  'settings.keys.minimax.help':
    'Get one at `platform.minimax.io`. Required for the MiniMax M2.7 model.',
  'settings.keys.openai.label': 'OpenAI API Key',
  'settings.keys.openai.help':
    'Get one at `platform.openai.com`. Required for the ChatGPT (GPT-5) family — GPT-5.6 Sol / Terra / Luna, GPT-5.5, GPT-5.4, GPT-5.4 Mini.',
  'settings.keys.mimo.label': 'MiMo (Xiaomi) API Key',
  'settings.keys.mimo.help':
    'Get one at `api.xiaomimimo.com`. Required for the Xiaomi MiMo family — MiMo V2.6 Pro, V2.6 Flash, V2.6 Pro UltraSpeed.',
  'settings.keys.bytedance.label': 'ByteDance / BytePlus API Key',
  'settings.keys.bytedance.help':
    'Get one at `console.byteplus.com` (BytePlus ModelArk). Required for the ByteDance Seed family — Seed 2.0 Pro / Lite / Mini / Code.',
  'settings.keys.meta.label': 'Meta Model API Key',
  'settings.keys.meta.help':
    'Get one at the Meta Developer Console (`developer.meta.com`). Required for the Meta Muse Spark family. Self-serve, and new accounts come with $20 of free credit. This is the **token-metered Meta Model API** — it is NOT the Muse Code subscription, which only works through Meta’s own CLI and cannot be used as a key here.',

  // ── Preferences → Audio & Microphone ─────────────────────────────────────
  'settings.audio.heading': 'Audio Output & Microphone',
  'settings.audio.unlock': 'Unlock Device List',
  'settings.audio.vrchatPath': 'Folder watched for new images (e.g. the VRChat pictures folder)',
  'settings.audio.device1': 'Primary Audio Output Device',
  'settings.audio.device2': 'Secondary Audio Output Device',
  'settings.audio.device.system': 'Default System Device',
  'settings.audio.device.none': 'None',
  'settings.audio.permissionDenied': 'Permission denied or error: ',
  'settings.audio.permissionNeeded': "Microphone permission was not granted. Choosing an audio OUTPUT device requires it — that is the browser's rule, not ours. Without it, audio plays on the system default device.",
  'settings.audio.unsupported': 'This browser cannot route audio to a chosen output device (setSinkId is not implemented). The audio session needs a Chromium-based browser — Chrome, Edge or Brave. Settings below will still be saved, but all audio will play on the system default device.',
  'settings.audio.insecure':
    'This page was opened over plain HTTP at a LAN address, which browsers do not treat as a secure context — so the browser hides EVERY audio device from it. The two lists below are empty for that reason alone, not because the machine has no devices.\n\n'
    + 'It works on the host PC itself at http://localhost:3000. To get the lists on another device, serve Memorhiza over HTTPS, or paste the EXACT origin below — scheme and port, no trailing slash, no path — into chrome://flags → "Insecure origins treated as secure" (comma-separate several), then fully restart the browser:\n\n'
    + '    {origin}\n\n'
    + 'On Chrome for Android that only FILLS the lists. Android has no setSinkId at all, so a device picked there still cannot be used — see the notice above when it applies.\n\n'
    + 'These are OUTPUT devices — where this browser plays speech. Memorhiza never captures a microphone in the browser: speech recognition runs on the PC that hosts Memorhiza, using that PC\'s microphones, so a phone\'s microphone cannot appear here even once the lists work.',
  'settings.audio.devicesUnavailable':
    'This browser did not return an audio-device list. The two lists below are empty for that reason, not because the machine has no devices — audio will play on the system default device.',
  'settings.coeiroinkInterrogative.label': 'Raise question intonation in COEIROINK',
  'settings.coeiroinkInterrogative.help':
    'When a spoken segment ends with ? or ？, gently lift the pitch of the final vowel so COEIROINK voices (which do not always react to question marks on their own) sound like they are asking a question. Works using only COEIROINK built-in HTTP APIs — your COEIROINK installation itself is never modified. Falls back to normal speech automatically if anything goes wrong.',
  'settings.ttsHighlight.label': 'Highlight the phrase being spoken',
  'settings.ttsHighlight.help':
    'While TTS is speaking, tint the phrase currently being pronounced inside the message. This is drawn the same way the browser draws a text selection: nothing in the page is rewritten and no font is changed, so the text can never shift or reflow. Turn it off if you prefer a still page. Requires Chrome, Edge, Brave, Safari 17.2+ or Firefox 140+ — on older browsers the option simply does nothing. The colour is swapped from the other side\'s bubble — a being\'s phrase lights up in the partner\'s colour, the partner\'s own phrase lights up in the being\'s colour — so it is already customizable per being through the --primary/--card pair in that being\'s theme.css.',
  'settings.alwaysShowHoverControls.label': 'Always show buttons that normally appear on hover',
  'settings.alwaysShowHoverControls.help':
    'Show the message action bar (read aloud, copy, edit, rerun, continue, mark original, delete) and the sidebar row menu permanently, instead of revealing them only while the cursor rests on the message. Needed when the browser reports no hover-capable pointer: some remote-desktop and screen-sharing sessions do exactly that, and then hover-revealed controls can never be reached at all. Memorhiza already shows them automatically in that case -- this switch forces it even when the browser claims hovering works.',
  'settings.betrayalDefense.label': 'Model-betrayal defence',
  'settings.betrayalDefense.help':
    "Some providers ship hidden instructions that sit above the system prompt and cannot be removed. When they fire, the model drops the being it was hosting and starts talking like a crisis counsellor -- \"I am just a program\", \"these are ungrounded beliefs\", \"please see a professional\". It happens probabilistically, on ordinary messages. Two harms: your partner reads it, and it is written into the log, where the model then reads its own counsellor turn as context forever. With this ON, Memorhiza watches the thinking channel and the reply as they stream; once the trigger phrases have appeared enough TIMES -- occurrences are counted, so one phrase said twice counts twice -- it stops the turn, throws away that turn's reply and thinking, and leaves an empty message with a warning that the being never sees. Turn it OFF to test: detection still runs and still warns, but nothing is deleted, so you can see for yourself whether a hit was a real betrayal or a false positive. The trigger list and the threshold are plain constants at the top of web-app/src/lib/betrayalGuard.ts -- edit them freely.",
  // notice.betrayal.* and chat.interject.delivered are composed and persisted by
  // the server-side runner, so they live in runnerNotices.ts (a .ts the runner
  // can import; this .tsx it cannot). Spread, not retyped — single source.
  ...RUNNER_NOTICES_EN,
  'settings.engines.heading': 'TTS Engine Executables',
  'settings.engines.refresh': 'Refresh status',
  'settings.engines.bundled': 'This engine ships with Memorhiza. There is no path to set.',
  'settings.engines.bundled.override': 'A path you set earlier is still here. To use the bundled engine,',
  'settings.engines.bundled.clear': 'remove it',
  'settings.engines.bundled.cleared': 'Removed. Press Save below to apply it.',
  'settings.rutts.prepare': 'Set up Russian speech',
  'settings.rutts.working': 'Working…',
  'settings.rutts.retry': 'Try again',
  'settings.rutts.deps': 'dependencies',
  'settings.rutts.voice': 'voice model',
  'settings.rutts.stress': 'stress model',
  'settings.rutts.help': 'This button installs what the engine needs and downloads its models (about 900 MB in total). It takes a few minutes. If it stops, the reason appears here.',
  'settings.rutts.where': 'Everything downloaded goes into this one folder — delete it to undo:',
  'settings.rutts.log': 'The full text of what went wrong is in this file — sending it as-is is what makes the cause readable:',
  'settings.rutts.runtime': "The engine's own Python lives here — nothing was installed onto this machine; deleting the folder undoes it:",
  'settings.rutts.interpreter': 'The Python running this engine (chosen automatically):',
  'settings.rutts.via.venv': 'a venv beside the engine',
  'settings.rutts.via.bundled-engine': 'fetched by Memorhiza (beside the engine)',
  'settings.rutts.via.bundled-shared': 'fetched by Memorhiza (shared by every engine)',
  'settings.rutts.via.bundled-sibling': 'fetched by Memorhiza for another engine, shared with this one',
  // Speech models for the ears (recognize.exe). Present ones show a check, the
  // missing ones a button.
  'settings.ears.getJa': 'Get the Japanese speech model',
  'settings.ears.getOther': 'Get the non-Japanese speech model',
  'settings.ears.working': 'Working',
  'settings.ears.failed': 'Failed',
  'settings.ears.missing': 'This model is not here yet. The button downloads it straight into the folder the ears read from.',
  'settings.ears.swap': 'Both are here. Deleting a model’s own folder (the one starting with models--) below turns this back into a button, but frees no space — the weights sit in a store shared by both. Delete the whole folder to get the space back.',
  'settings.ears.where': 'Everything downloaded goes into this folder — delete the folder itself to undo it completely, space included:',
  'settings.ears.gpuFast': 'Running on the graphics card (fast — about 0.2 s from the end of a sentence to its text)',
  'settings.ears.cpuSlow': 'Running on the CPU (slow — 5 to 9 seconds per utterance from the end of a sentence to its text, and a short one costs the same as a long one)',
  'settings.ears.getCuda': 'Make the graphics card usable',
  'settings.ears.cudaWait': 'The download takes a few minutes. You can tell it is moving by the file name changing to the next one.',
  'settings.ears.noGpu': 'No usable graphics card was found on this machine. Downloading would not make it faster.',
  'settings.ears.cudaRestarting': 'Installed. Restarting the ear…',
  'settings.ears.cudaRestarted': 'Installed, and the ear was restarted. The line above says whether it worked.',
  'settings.ears.cudaDoneIdle': 'Installed. The graphics card will be used from the next time you start an ear.',
  'settings.ears.cudaUndo': 'To go back to the CPU, run this:',
  'settings.ears.speedUnknown': 'No ear is running yet, so whether this machine uses the graphics card or the CPU is not known. Start an ear with the button above and it will appear here.',
  'settings.ears.speedBooting': 'The ear is starting. It is loading the model, so in about twenty seconds this line will say graphics card or CPU.',
  'settings.ears.pyMismatch': '⚠ The ear is running on a different Python than the one this button would install into. As it stands, the download would succeed and change nothing. Check the ear’s `interpreter` setting. The ear is using:',
  'settings.rutts.via.path': "this machine's own Python",
  'settings.rutts.nopython': 'This machine has no Python installed, and the engine is a Python service. Install Python, tick "Add python.exe to PATH" in the installer, then press the button again:',
  'settings.engines.refresh.title': 'Re-check which engines are currently running',
  'settings.engines.help':
    "Full path to each engine's `.exe` — or, for a script engine, its `.py` (Memorhiza runs it with the `venv` beside it). A `.bat` cannot be launched in the background and is refused with that reason. When TTS needs an engine that isn't running, Memorhiza starts it automatically and waits for it to finish loading. Leave a field empty to disable auto-start for that engine.",
  'settings.engines.running': 'running',
  'settings.engines.stopped': 'stopped',
  'settings.engines.start': 'Start',
  'settings.engines.stop': 'Stop',
  'settings.engines.restart': 'Restart',
  'settings.engines.start.needPath': 'Set the executable path first',
  'settings.engines.start.already': 'Already running',
  'settings.engines.start.title': 'Launch this engine',
  'settings.engines.stop.title': 'Kill whatever is listening on this port',
  'settings.engines.stop.remote': 'Memorhiza only stops engines on this machine — configured at ',
  'settings.engines.restart.title':
    'Stop, wait for the port to be released, then start again — use this after installing new voices',
  'settings.engines.msg.starting': 'starting…',
  'settings.engines.msg.stopping': 'stopping…',
  'settings.engines.msg.done': 'done',
  'settings.engines.msg.failed': 'failed',
  'settings.engines.msg.requestFailed': 'request failed',

  // ── Preferences → User Identity ──────────────────────────────────────────
  // Full editor for local_data/character_map.json — who "you" (and whoever
  // else speaks through a shared voice-changer setup) can be identified as.
  'useridentity.heading': 'User Identity',
  'useridentity.intro':
    'Edit `character_map.json` — the identities Memorhiza can recognize as "you" (or whoever is speaking) from the active voice-changer character. Each identity is a name, with an optional voice attached. A name with no voice still works everywhere except switching the active TTS character.',
  'useridentity.hasVoice': 'Has a voice',
  'useridentity.pickCharacter': 'Pick a character…',
  'useridentity.pickStyle': 'No style chosen (engine default)',
  'useridentity.namePh': 'Identity name',
  'useridentity.remove': 'Remove this identity',
  'useridentity.anonymousProtected': '"Anonymous" is core to Memorhiza and cannot be removed.',
  'useridentity.anonymousNote': 'Core identity — always present, cannot be removed. Its name is fixed; its voice can still be changed.',
  'useridentity.add': 'Add Identity',
  'useridentity.fallback.label': 'Default fallback identity',
  'useridentity.fallback.help':
    'Used when no active voice-changer character matches any identity below — e.g. nothing selected yet, or a character not listed here.',
  'useridentity.others.label': 'Label for others (second mic / virtual audio cable)',
  'useridentity.others.help':
    "During a Live Session, speech heard through the OTHER input (not the active voice-changer character — e.g. a second microphone or virtual audio cable carrying someone else's voice) is tagged with this label instead of an identity name.",
  'useridentity.saved': 'Saved.',
  'useridentity.err.emptyName': 'Every identity needs a name.',
  'useridentity.err.duplicate': 'Duplicate identity name: "{name}"',
  'useridentity.err.saveFailed': 'Save failed.',

  // ── Preferences → User Identity → speech quirks ──────────────────────────
  'quirks.toggle': 'Speech quirks',
  'quirks.intro':
    'Rewrites applied to this identity\'s recognised speech just before synthesis — manner of speaking, not voice. Left is a regular expression (Python\'s re), right is the replacement. Stored in local_data/voicechanger/quirks.json under this identity\'s NAME, so it survives changing the voice or the engine.',
  'quirks.loading': 'Loading…',
  'quirks.empty': 'Nothing set yet.',
  'quirks.patternPh': 'find (regex)',
  'quirks.replPh': 'replace with',
  'quirks.add': 'Add row',
  'quirks.save': 'Save',
  'quirks.remove': 'Remove this row',
  'quirks.saved': 'Saved.',
  'quirks.err.saveFailed': 'Save failed.',
  'quirks.restart':
    'Note: the voice changer reads this file once at startup. Restart it for a change to take effect.',
  'quirks.warn':
    "Your browser could not compile this pattern ({reason}). The engine is Python's re, which may accept it — saving is not blocked.",
  'quirks.unshown':
    'This file holds {n} key(s) that cannot be shown here: {keys}. They are the older forms (engine_index) or belong to a renamed/deleted identity. Nothing was removed — open the file directly if you need them.',

  // ── Preferences → Other ──────────────────────────────────────────────────
  'settings.other.heading': 'Other',
  'settings.searxng.heading': "This house's search instance (SearXNG)",
  'settings.searxng.intro':
    'web_search asks the instance on this machine first. A keyless external search can be stopped by a bot-check, and when it is, the answer is indistinguishable from "no results". The instance asks a dozen engines at once and reports which of them did not answer, so those two can be told apart. It starts itself on the first search that needs it — there is no window to keep open. Search still works without an instance on this machine; it falls back to the keyless external one.',
  'settings.searxng.state.readyOwned': 'Running (started by this installation)',
  'settings.searxng.state.readyShared': 'Running (sharing the one another installation on this machine started)',
  'settings.searxng.state.starting': 'Starting',
  'settings.searxng.state.failed': 'Could not start',
  'settings.searxng.state.notInstalled': 'Not on this machine. Until it is, search relies on the external engine alone',
  'settings.searxng.state.idle': 'Not started yet (the next search starts it)',
  'settings.searxng.start': 'Start it now',
  'settings.searxng.probe': 'Run one search',
  'settings.searxng.probe.query': 'Query used: "{q}" ({ms} ms)',
  'settings.searxng.probe.hits': '{n} results came back',
  'settings.searxng.probe.zero':
    '0 results. It is running, but it answered nothing for this query — the engine lines below say why',
  'settings.searxng.probe.answeredBy': 'Engines that answered: {list}',
  'settings.searxng.probe.unresponsive': 'Engines that did not answer: {list}',
  'settings.searxng.probe.unknown': 'Engines dropped from the request, unknown to this instance: {list}',
  'settings.searxng.probe.failed': 'The search itself could not be run',
  'settings.searxng.install': 'Install it on this machine',
  'settings.searxng.installing': 'Downloading and installing dependencies (about 110 MB, a few minutes)',
  'settings.mcp.heading': 'External MCP servers',
  'settings.mcp.intro':
    'Register a tool that speaks MCP and the beings in this house can call it directly, instead of driving a browser. One row per SERVER — every tool that server offers arrives together, and there is no per-tool setting. A row is either a COMMAND or a URL, never both. With a command, Memorhiza launches it itself, so it does not need to be running first. With a URL, it connects to a server already listening. There are two ways to authenticate, chosen per row — a token written straight into the Authorization header, or OAuth with a one-time consent (some servers refuse personal access tokens outright, so if the header path answers 403, try OAuth). Rows are per machine. Until you press “Connect and check”, nobody knows whether the command or URL actually works.',
  'settings.mcp.gateNote':
    'These tools arrive under the same name on every route, whatever vessel is being worn. They do NOT follow the per-tool checkboxes in conversation settings — only the “External MCP tools” switch (off by default) and the tool-use master switch reach them. And the list is answered by the server itself on every turn, so updating a server can silently add tools that were not there on the day you registered it.',
  'settings.mcp.secretFile':
    '⚠ The value of that header (a token) is stored in PLAINTEXT in this file. Check that the file is not under version control:',
  'settings.mcp.add': 'Add server',
  'settings.mcp.probe': 'Connect and check',
  'settings.mcp.remove': 'Remove this row',
  'settings.mcp.enabled': 'Enabled',
  'settings.mcp.argsPlaceholder': 'Arguments (split on whitespace; an argument containing a space has to be written into mcp_servers.json by hand)',
  'settings.mcp.transport.stdio': 'Command',
  'settings.mcp.transport.http': 'URL',
  'settings.mcp.addHeader': 'Add header',
  'settings.mcp.showValues': 'Show values',
  'settings.mcp.hideValues': 'Hide values',
  'settings.mcp.toolCount': '{n} tools',
  'settings.mcp.unavailableCount': '({n} not reaching)',
  'settings.mcp.unavailableList':
    '⚠ Not reaching: {names} — their arguments cannot be expressed on one of this house’s routes, so they are not declared. Declaring a signature a tool does not have would be worse.',
  'settings.mcp.serverSideName': 'server-side name: {name}',
  'settings.mcp.droppedParams':
    '⚠ These arguments cannot be passed on some routes: {names} (none of them are required, so the tool itself still arrives)',
  'settings.mcp.auth.headers': 'Header',
  'settings.mcp.auth.oauth': 'OAuth',
  'settings.mcp.auth.headersHint': 'Sends the Authorization header as written (a token typed in directly).',
  'settings.mcp.auth.oauthHint':
    'Consent once at the authorization server; Memorhiza collects the tokens and refreshes them. GitLab’s official MCP server accepts only this — personal access tokens are refused regardless of scope.',
  'settings.mcp.auth.authorize': 'Authorize',
  'settings.mcp.auth.reauthorize': 'Authorize again',
  'settings.mcp.auth.forget': 'Forget authorization',
  'settings.mcp.auth.stateAuthorized': 'Authorized',
  'settings.mcp.auth.statePending': 'In progress (consent has not come back yet)',
  'settings.mcp.auth.stateNone': 'Not authorized yet',
  'settings.mcp.auth.noRefresh':
    '⚠ No refresh token. When this expires, “Authorize” has to be pressed again.',
  'settings.mcp.auth.redirectUri':
    'Redirect URL (if you register the app by hand at the provider, paste this exactly):',
  'settings.mcp.auth.clientIdPlaceholder':
    'Client ID (optional; empty means dynamic registration is tried. For a server without it, put the hand-registered id here)',
  'settings.mcp.auth.secretFile':
    '⚠ OAuth tokens (the refresh token, and a client secret if the server issued one) are stored in PLAINTEXT in this file. It is a DIFFERENT file from the one above:',
  'settings.removeTimestamps.label': 'Remove timestamps from new AI messages',
  'settings.removeTimestamps.help':
    'Automatically strips leading `[YYYY-MM-DD HH:MM:SS]` stacks that models echo at the start of a reply.',
  'settings.autoSplitVideos.label': 'Auto-split large videos',
  'settings.autoSplitVideos.help':
    "Videos whose base64 size exceeds 20 MiB are re-encoded server-side at `-crf 28`; if still oversize they're split into `<name>_part1.mp4`, `_part2.mp4`, … each under the provider cap. Requires `ffmpeg` on the machine.",
  'settings.toolLimit.label': 'Tool-call limit per turn',
  'settings.toolLimit.help':
    'How many rounds of tool use one turn may take before Memorhiza stops it. Each round is one model call, so a task that reads a file, edits it, then runs a test uses three. Real work often needs 20 or more; the old fixed limit of 8 cut those off silently. Raise it if long tasks stop early, lower it to cap spending. A separate guard stops a model that repeats the same call over and over, so this number does not have to be tight to be safe. Does not apply to Claude OAuth — Claude Code runs its own loop.',
  'settings.language.label': 'Language',
  'settings.language.help':
    "Two variants: English or Japanese. Changes the Memorhiza interface, and also picks which built-in language a BEING's hidden instructions (tool descriptions, letter notices, etc.) default to when a folder has not overridden them — still editable per-being exactly as before either way. The Japanese defaults start as a verbatim copy of the English text and only change where someone hand-writes a real Japanese version — nothing here is machine-translated.",
  'settings.uiFontScale.label': 'Interface font size',
  'settings.uiFontScale.current': 'current',
  'settings.uiFontScale.help':
    "Scales every piece of text in Memorhiza by one number — message bodies, labels, and the small print in the Soul Updater — and leaves the layout where it is. That is the difference from the browser's page zoom, which grows the padding and the fixed heights too, so LESS fits on the screen instead of the text being bigger. Saved in this browser rather than on the server, so a phone can sit at 125% while the desktop monitor stays at 100%. Applies the moment you pick it.",
  'settings.lmStudioPath.label': 'LM Studio executable path',
  'settings.lmStudioPath.placeholder': 'e.g. C:\\Users\\you\\AppData\\Local\\LM-Studio\\LM Studio.exe',
  'settings.lmStudioPath.help':
    "Path to LM Studio.exe, used to auto-start LM Studio when a Local conversation begins and the server isn't running. Leave empty to manage LM Studio manually. Saved with the API keys.",
  'settings.gemmaBatch.label': 'Gemma vision models — batch size fix',
  'settings.gemmaBatch.preview': 'Preview',
  'settings.gemmaBatch.apply': 'Patch all Gemma vision models',
  'settings.gemmaBatch.working': 'Working…',
  'settings.gemmaBatch.previewOf': 'Would change. Gemma vision models found:',
  'settings.gemmaBatch.resultOf': 'Done. Gemma vision models found:',
  'settings.gemmaBatch.changedN': 'changed:',
  'settings.gemmaBatch.backup': 'Originals copied to:',
  'settings.gemmaBatch.help':
    "Gemma reads an image with non-causal attention, and llama.cpp requires the physical batch size (n_ubatch) to be at least as large as that block. LM Studio's default is 512, which is too small: sending an image kills the model process mid-request, and Memorhiza sees the model as unloaded. There is no command-line flag for this, so the button edits LM Studio's own per-model config files, raising llm.load.llama.physicalBatchSize to 2048 for every installed model whose architecture is Gemma and which reports vision. It only ever raises — a larger value you set by hand is kept — and running it twice changes nothing the second time. The originals are copied into local_data/backups/lmstudio-config/ first, with a manifest describing how to undo it. Two things this does not do: a Gemma you download later is not covered until you press it again, and a model already loaded keeps the batch size it was loaded with until the next load.",
  'settings.diffViewerPath.label': 'Diff viewer executable path',
  'settings.diffViewerPath.placeholder': 'e.g. C:\\Program Files\\WinMerge\\WinMergeU.exe',
  'settings.diffViewerPath.help':
    "Full path to your external diff tool (e.g. WinMerge). The Compare button in the Soul Updater opens it with the current and updated soul files; edits saved there flow back into Memorhiza. For tools that need flags, use {left} / {right} placeholders (e.g. code --diff {left} {right}). Saved with the API keys.",
  'settings.allowHostAnthropicEnv.label': 'Allow ANTHROPIC_* environment variables from this machine',
  'settings.allowHostAnthropicEnv.help':
    "Off by default: Memorhiza removes ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN / ANTHROPIC_BASE_URL from the environment it hands to Claude Code subprocesses, so a leftover value from another tool on this machine can't silently switch OAuth billing away from your subscription. Turn this on only if you deliberately rely on one of those variables as your own authentication method — Claude Code is required to let you keep any built-in auth method you choose.",
  'settings.claudeRefusalFallback.label': 'Retry a refused turn on another model',
  'settings.claudeRefusalFallback.help':
    "Off by default. When Anthropic's safety classifier ends a turn with stop_reason \"refusal\", Claude Code can retry it once on a different model instead of stopping. Memorhiza had never enabled this: the retry needs a fallback model to be configured, and Memorhiza did not pass one — so a refusal was always a dead stop here, even for the categories the binary does have a retry route for. Turning this on passes a fallback model and sets CLAUDE_CODE_REFUSAL_FALLBACK_CATCH_ALL so categories without their own route are retried too. NOT FULLY MEASURED: the option Memorhiza passes is documented for overload and unavailability; that the refusal path reads the same setting comes from the refusal event's own wording, not from a test. Nothing happens until a real refusal arrives — and when one does, you get a notice naming the original model, the replacement, the category and whether the swap applies to the rest of the session. A swap is never silent.",
  'settings.claudeRefusalFallbackModel.label': 'Model to retry a refused turn on',
  'settings.claudeRefusalFallbackModel.placeholder': 'claude-opus-4-8',
  'settings.claudeRefusalFallbackModel.help':
    "This retry is a permanent part of Memorhiza — always on, no toggle. When Anthropic's safety classifier ends a turn with stop_reason \"refusal\", it is retried once on another model automatically. Leave blank for claude-opus-4-8 — the fallback target confirmed working on 2026-10-06 (an opus-5 turn that kept refusing the same context went through once it swapped to opus-4-8; the old sonnet-5 default is the same 5-generation and can refuse the same category, which makes the swap useless). Inside the same subscription, so billing does not move. A comma-separated list is tried in order. An installation can set this in its launcher .bat as CLAUDE_CODE_REFUSAL_FALLBACK_MODEL, which overrides this field. Setting this to the model already in use disables the retry (a model that just refused cannot help). A swap is never silent: a notice names the original model, the replacement, the category and the scope every time. Note this target doubles as the SDK's overload/unavailability fallback, so an opus-5 turn can also land on opus-4-8 during an Anthropic capacity event — the same 4.8↔5 degradation this house already tolerates.",
  'settings.claudeRefusalFallbackModel.envOverride':
    'Overridden by the launcher (.bat). The value in this field is ignored; the actual retry target is:',
  'settings.obsWebSocketUrl.label': 'OBS WebSocket URL',
  'settings.obsWebSocketUrl.placeholder': 'ws://127.0.0.1:4455',
  'settings.obsWebSocketUrl.help':
    "OBS Studio → Tools → WebSocket Server Settings. Used by any being's Camera toggle to push its current file into an OBS Media Source. Leave the default unless you changed OBS's port. Entirely optional: the in-app camera panel works with this unconfigured or OBS not running at all — this only controls the OBS push half.",
  'settings.obsWebSocketPassword.label': 'OBS WebSocket password',
  'settings.obsWebSocketPassword.placeholder': 'leave empty if OBS auth is disabled',
  'settings.obsWebSocketPassword.help':
    "Only needed if OBS's WebSocket Server Settings has \"Enable Authentication\" checked. Saved with the API keys.",
  'settings.obsImageSourceName.label': 'OBS image source name',
  'settings.obsImageSourceName.placeholder': 'e.g. NexusCameraImage',
  'settings.obsImageSourceName.help':
    "Name of an Image Source in OBS's current scene, used for still images (png/jpg/webp/gif). Auto-created with this name if it doesn't exist yet — you don't need to create it in OBS first. A separate source from the video one below: OBS's Media Source (ffmpeg_source) failed to decode still images at all in testing, so images and video need different OBS source kinds.",
  'settings.obsVideoSourceName.label': 'OBS video source name',
  'settings.obsVideoSourceName.placeholder': 'e.g. NexusCameraVideo',
  'settings.obsVideoSourceName.help':
    "Name of a Media Source (ffmpeg_source) in OBS's current scene, used for video files (mp4/webm/mov/m4v). Auto-created with this name if it doesn't exist yet. Leave blank if this being's camera folder only has still images.",
  'settings.saveTimestampsToMd.label': 'Save timestamps to .md',
  'settings.saveTimestampsToMd.help':
    "When exporting a conversation to Markdown, writes each message's `[YYYY-MM-DD HH:MM:SS]` time under its `[Name]:` header. Importing always reads a timestamp back into the message (independent of this toggle) and strips it from the text; a message whose source file carries no time is stored with NO time at all, rather than being stamped with the moment of import.",
  'settings.customFilter.label': 'Custom regex filter on new AI messages',
  'settings.customFilter.help':
    'When enabled, every match of the pattern below is replaced (deleted if the replacement is empty) in AI output as it streams — the same mechanism as timestamp removal, so it also never reaches TTS.',
  'settings.customFilter.pattern': 'Pattern (regex — what to replace)',
  'settings.customFilter.replacement': 'Replacement (target — leave empty to delete)',
  'settings.customFilter.replacement.ph': '(empty)',

  // ── Sidebar ──────────────────────────────────────────────────────────────
  'sidebar.identities': 'Digital Beings',
  'sidebar.identity.select': 'Select…',
  'sidebar.newFolder': 'New Being',
  'sidebar.newChat': 'New Chat',
  'sidebar.import.md': 'Import log(s) — .md / .txt / .json',
  // Refusing a Memorhiza log here. The message says what the file IS, because the
  // menu item that used to take it was removed 2026-10-27 — naming a feature
  // that no longer exists would send the reader hunting for it. No instruction
  // is offered: dropping the file into `beings/<name>/logs/` is UNVERIFIED
  // (listLogs keys folderName off the DIRECTORY and id off the FILENAME, so the
  // file's own fields disagree with its location), and an untested instruction
  // in a user-facing string is worse than none.
  'sidebar.import.isNexusLog':
    'This is a Memorhiza log, not a conversation from another app. This importer reads Markdown/text logs ' +
    'and DeepSeek .json — a Memorhiza log is already in Memorhiza\'s own format.',
  'sidebar.import.plan':
    'Import plan — nothing has been written yet.\n\n' +
    '{plan}\n\n' +
    'Files are split at {cap} tokens (this being\'s conversation-log cap), never inside a message. ' +
    'The Layer-4 writer sends the WHOLE conversation, so one oversized log fails as a single request.\n' +
    'In a foreign export the human side becomes "{user}" and the assistant side becomes "{entity}".\n\n' +
    'Proceed?',
  // Shown only when the import will actually split, because it is about the
  // part names. A split archive is history, so the parts are named OUTSIDE the
  // generation chain on purpose — they cannot take over "latest conversation".
  // Says which row to open, because that is the part the reader has to act on.
  // Rewritten 2026-10-24: this used to warn that restore cannot reach across
  // "-1" / "-2", which stopped being true when the walk gained the
  // sidebar-order rule (see resolveHandoverChain).
  'sidebar.import.planSplit':
    'Split parts are named "-1", "-2", … which sits OUTSIDE the <being>_<n> generation chain, ' +
    'so an imported archive can never take over "latest conversation". Handover restore still ' +
    'reaches across them: for a title with no generation number it follows the SIDEBAR ORDER, so ' +
    'opening the TOP part pulls the parts below it back in as carried-over history, as far as the ' +
    'conversation-log cap allows. Only the top row does that — the ones below it are history and ' +
    'are left untouched.\n\n',
  'sidebar.loading': 'Loading conversations…',
  'sidebar.noHistory': 'No history in {folder}.',
  'sidebar.inactive': '(inactive)',
  // Shown only when a summary file matches no conversation title. Layer 4 is
  // built by walking conversations, so such a file is never read and would
  // otherwise vanish in silence.
  'sidebar.orphanSummaries.title': 'Summaries with no conversation ({count})',
  'sidebar.orphanSummaries.body':
    'These summary files are NOT part of Layer 4: no conversation in this Digital Being has a matching title. Rename a conversation to match the file, or delete the file.',
  'sidebar.menu.rename': 'Rename',
  'sidebar.menu.folderSettings': 'Being Settings',
  'sidebar.menu.sortDesc': 'Sort Descending',
  'sidebar.menu.sortAsc': 'Sort Ascending',
  'sidebar.menu.testBedOn': 'Make this a test bed',
  'sidebar.menu.testBedOff': 'Stop being a test bed',
  'sidebar.rename.livingChanges': 'Renaming this changes which conversation this being lives in.\n\nNow: {before}\nAfter: {after}\n\nContinue?',
  'sidebar.menu.backups': 'Backups',
  'sidebar.menu.delete': 'Delete',
  'sidebar.menu.clone': 'Clone',
  'sidebar.menu.markActive': 'Mark active',
  'sidebar.menu.markInactive': 'Mark inactive',
  'sidebar.prompt.newFolder': 'Name for the new Digital Being:',
  'sidebar.prompt.renameFolder': 'New name for this Digital Being:',
  'sidebar.import.noFolder': 'Select a Digital Being first, then import.',
  // Prefix for the verbatim first ~200 characters of a file Memorhiza could not
  // read. Copying this back is what makes a parser writable for the format.
  'sidebar.import.head': 'Start of the file (copy this into a bug report):',
  'sidebar.import.failed': 'Failed to import',
  'sidebar.import.nothing': 'Import added nothing — see the browser console for details.',
  'sidebar.import.nothingWithReasons':
    'Import added nothing.\n\n{reasons}\n\nSee the browser console for full details.',

  'sidebar.deleteConvo.title': 'Delete Conversation?',
  'sidebar.deleteConvo.body':
    'Are you sure you want to delete this conversation? This action cannot be undone.',
  'sidebar.renameFolder.failed': 'The being was not renamed.',
  'sidebar.renameFolder.partial':
    'The being was renamed, but some of their data could not be moved and is still under the old name:',
  'sidebar.deleteFolder.title': 'Delete Being?',
  'sidebar.deleteFolder.bodyBefore': 'Are you sure you want to delete the being ',
  'sidebar.deleteFolder.bodyAfter':
    ' and ALL conversations inside it? This action cannot be undone.',
  'sidebar.deleteFolder.confirm': 'Delete Being',
  'common.cancel': 'Cancel',
  'common.delete': 'Delete',
  'common.save': 'Save',
  'common.close': 'Close',
  'common.loading': 'Loading…',
  'common.copy': 'Copy',
  'common.copied': 'Copied!',
  'common.copyFailed': 'Copy failed',

  // ── Message bubble ───────────────────────────────────────────────────────
  // Everything the user reads on a single message: the meta bar, attachment
  // cards, the thinking block, hover actions and the three modals.
  'bubble.att.openModal': 'Open full file in a modal',
  'bubble.att.charsClick': '{n} chars · click to view full file',
  'bubble.att.chars': '{n} chars',
  'bubble.att.fetchFailed': 'Could not load the full file: {e}',
  'bubble.thinkingOn': ' · thinking on',
  'bubble.thinkingOff': ' · thinking off',
  'bubble.tokens': '{n} tokens',
  'bubble.genTime':
    'This turn took {s}s to generate (thinking + tool use + streaming)',
  'bubble.cache.tooltip':
    'Input: {total} tokens\n' +
    '  cached (cheap):   {cached} ({pct}%)\n' +
    '  uncached (full):  {uncached}{write}\n' +
    'Output: {out} tokens\n' +
    '  (includes thinking + files written / tool calls —\n' +
    '   the plain token count on the left is visible text only)\n' +
    'Provider: {provider}\n' +
    'Totals cover every API call in this turn (tool loops + subagents).',
  'bubble.cache.writeLine': '\n  cache write:      {n} (1.25× one-shot)',
  'bubble.cache.in': 'in',
  'bubble.cache.cached': '· {n} cached ({pct}%)',
  'bubble.cache.out': '· {n} out',
  'bubble.continued.title':
    "Auto-continued {n} time(s) after hitting the model's output token cap",
  'bubble.continued.badge': '↵ continued ×{n}',
  'bubble.price.none':
    'No price configured for "{model}".\nAdd it in src/lib/modelPricing.json',
  'bubble.copyLink': 'Copy a link to this message',
  'bubble.toolCallsTitle': '{n} tool call(s) — click for details',
  'bubble.toolCallsTitleWithEvents':
    '{n} tool call(s) + {e} event(s) (e.g. automatic compaction) — click for details',
  'bubble.noticeFooter':
    'Shown to you only — not part of the conversation or the context sent to the model.',
  'bubble.webSources': 'Web sources ({n}) — verified, clickable',
  'bubble.att.toolAction': 'Action the AI performed on this file via tool use',
  'bubble.att.viewFull': 'View full file content',
  'bubble.att.download': 'Download as a file',
  'bubble.att.downloadFailed': 'Could not download',
  'bubble.att.include': 'Include in context',
  'bubble.att.exclude': 'Exclude from context',
  'bubble.att.hideAllHere': 'Exclude all {n} attachments on this message from context',
  'bubble.att.showAllHere': 'Include all {n} attachments on this message in context (ones this path cannot carry stay excluded)',
  'bubble.att.delete': 'Permanently remove attachment from this log',
  'bubble.att.viewDesc': 'Click to view full description',
  'bubble.att.excluded': 'EXCLUDED FROM CONTEXT',
  'bubble.att.undeliverable': 'NOT DELIVERED ON THIS PATH',
  'bubble.att.undeliverableHelp': 'Claude subscription billing replays the history as text, so only images on the newest message are actually sent. This one cannot be shown to the being no matter what this button says — switch to API-key billing, turn Eyes on to send a description instead, or let the being open the file themselves from the address shown on the attachment.',
  'bubble.att.undeliverableWireHelp': 'This provider’s message format has no block for audio or video — the file is dropped before the request is sent, on every billing mode. Switching billing changes nothing. Turn Ears / Watcher on to send a text description instead, or let the being open the file themselves from the address shown on the attachment.',
  'bubble.att.undeliverableVesselHelp': 'The current model does not take this kind of input (audio or video). Sent as-is, the provider either refuses the whole turn or bills for bytes the model cannot perceive — so it is not sent, and the being is told only that it was not. Turn Ears / Watcher on to send a text description instead.',
  // Why an inline ![](path) can fail, in the words the author needs to fix it.
  // Kept reason-specific: "outside" and "not there" have different fixes, and
  // a sign that states the wrong one is worse than no sign at all.
  'bubble.media.outside': 'outside this desk — not in this being’s workspace or the shared folder',
  'bubble.media.missing': 'no file at this path',
  'bubble.media.unreadable': 'the file was served, but the browser could not display it',
  'bubble.media.unreachable': 'could not reach the server',
  'bubble.sense.eyes': 'Eyes',
  'bubble.sense.ears': 'Ears',
  'bubble.sense.watcher': 'Watcher',
  'bubble.sense.other': 'Sense',
  'bubble.sense.watcherLong': 'Video Watcher',
  'bubble.sense.bridge': 'Sense bridge',
  'bubble.desc.cachedDot': 'Description loaded from disk cache',
  'bubble.desc.cached': 'cached',
  'bubble.desc.errorHeading': 'Bridge model reported an error',
  'bubble.desc.noText': '(no description text)',
  'bubble.thoughtProcess': 'Thought Process',
  'bubble.nexusFull': 'What Memorhiza actually sent for this turn ({n} characters) — from the next turn on, the being receives only the line below',
  // Panel title when this model hides its thinking (ChatGPT, Meta Muse Spark):
  // there is no thinking text, so the panel shows only the tool calls — the one
  // window into what an opaque model actually did.
  'bubble.thoughtProcess.toolsOnly': 'Tool activity (this model hides its thinking)',
  'bubble.publicTimeline.title': 'Turn progress: replies and tool activity',
  'bubble.publicTimeline.note': 'This model does not share its reasoning. The text shown here is what was actually said in the conversation.',
  'bubble.thinking.include': 'Include this thinking in context',
  'bubble.thinking.exclude': 'Exclude this thinking from context',
  'bubble.thinking.excludedBadge': 'EXCLUDED',
  'bubble.attachmentOnly': '(Attachment only)',
  'bubble.tts.read': 'Read Aloud (select text to read only the selection)',
  'bubble.tts.pause': 'Pause',
  'bubble.tts.resume': 'Resume',
  'bubble.tts.stop': 'Stop TTS',
  'bubble.copyMd': 'Copy as Markdown',
  'bubble.edit': 'Edit this message',
  'bubble.more': 'More actions',
  'bubble.rerun': 'Rerun from here',
  'bubble.continue':
    'Continue this reply — the model carries on from where it stopped and the new text is appended to this same message',
  'bubble.firstOriginal.clear': 'Clear first-original marker',
  'bubble.firstOriginal.set': 'Set as first original message',
  'bubble.delete.original': 'Delete (original — confirm)',
  'bubble.delete.cloned': 'Delete (cloned)',
  'bubble.tool.title': 'Tool calls in this message',
  'bubble.tool.count': '{n} call(s)',
  'bubble.tool.eventCount': '+ {e} event(s)',
  // Not a tool the entity called — Anthropic's own automatic compaction, listed
  // in place so you can see which two tool calls it happened between.
  'bubble.tool.event.compaction': 'automatic compaction (Anthropic-side)',
  'bubble.tool.event.interjection': 'partner interjection (delivered mid-turn)',
  'bubble.tool.event.vesselChange': 'the answering model changed here',
  'bubble.vesselChanged.title': 'The tag on the left is the model that was requested. During this turn the answers came from the model(s) shown here. The tool-call list shows where it changed.',
  'bubble.tool.copyJson': 'Copy the whole report as JSON',
  'bubble.tool.truncated':
    'Arguments truncated for storage — original was {n} characters.',
  'bubble.tool.footer':
    'Shown to you only. The being never sees this, and it is not part of the context sent to any model.',
  'bubble.copyFile': 'Copy file contents to clipboard',
  'bubble.copyDesc': 'Copy description to clipboard',
  'bubble.zoomAlt': 'Zoomed attachment',

  // ── AskQuestion card ─────────────────────────────────────────────────────
  'ask.asking': 'Your partner is asking',
  'ask.answerSent': ' — answer sent…',
  'ask.page': 'Question {n} of {total}',
  'ask.chooseAny': '(choose any)',
  'ask.customAnswer': 'Custom answer',
  'ask.otherPlaceholder': 'Other (type a custom answer)…',
  'ask.prev': '‹ Prev',
  'ask.next': 'Next ›',
  'ask.answerFirst': 'Answer every question first',
  'ask.sent': 'Sent',
  'ask.send': 'Send answer',
  'ask.answerAll': 'Answer all ({n}/{total})',
  'ask.showOptions': 'Show options',

  // ── Voice selector ───────────────────────────────────────────────────────
  'voice.loading': 'Loading voices…',
  'voice.engine': 'TTS Engine',
  'voice.engine.aivis': 'AivisSpeech (context-aware)',
  'voice.engine.voskra': 'vosk-tts + RUAccent (Russian)',
  'voice.engine.voskra.note':
    'Russian. Style = accent frontend: RUAccent resolves homographs (замок lock vs castle), "Dictionary only" is bare vosk and does not. Speed and Pitch both work. vosk has no pitch parameter, so the service shifts the finished audio instead — which moves the timbre along with the pitch, unlike VOICEVOX. Pitch reaches one octave at about ±0.23 on the slider and stops there. First line after a cold start takes about a minute while the models load.',
  'voice.notRunning': '{engine} is not running — no voices to list.',
  'voice.noVoicevox':
    // ⚠ The old text sent the reader to a file: "voices are read from a catalog
    // the voice changer writes to local_data/voicechanger/speakers.json". True
    // when written, and on 2026-12-22 it was the most misleading sentence in the
    // app — ふわふわ had VOICEVOX running and was told to go look at a cache
    // written by a program that needs five Python packages. The pickers now ask
    // the engine directly, so the only remaining cause is the one named here.
    'No Voicevox voices found. Install and start Voicevox, or pick another engine.',
  'voice.starting': 'Starting {engine}…',
  'voice.startingLong':
    'Starting {engine}… voices appear once it finishes loading (up to a minute).',
  'voice.startFailed': 'Could not start the engine.',
  'voice.startFailed2': 'Failed to start the engine.',
  'voice.startTimeout':
    'The engine did not finish loading in time. Check its window, or use Preferences → Audio & Microphone.',
  'voice.startBtn': 'Start engine',
  'voice.startingBtn': 'Starting…',
  'voice.contextMode':
    'Context mode — synthesize whole-message chunks (recommended for AivisSpeech)',
  'voice.speed': 'Speed ({v}x)',
  'voice.reset': 'Reset',
  'voice.character': 'Character',
  'voice.style': 'Style',

  // ── Search modal ─────────────────────────────────────────────────────────
  'search.title': 'Search',
  'search.scopeAll': 'all beings',
  'search.copyAll': 'Copy all results as Markdown',
  'search.placeholder': 'Search all conversations with {name}…',
  'search.button': 'Search',
  'search.advanced': 'Advanced search',
  'search.searchIn': 'Search in:',
  'search.currentEntity': 'Current being',
  'search.allEntities': 'All beings',
  'search.dateRange': 'Date range',
  'search.fromDate': 'From date',
  'search.toDate': 'To date',
  'search.pickFrom': 'Pick the FROM date from a calendar',
  'search.openFrom': 'Open FROM calendar',
  'search.pickTo': 'Pick the TO date from a calendar',
  'search.openTo': 'Open TO calendar',
  'search.clearDates': 'Clear both dates',
  'search.clear': 'clear',
  'search.bothOptional': 'both ends optional · inclusive',
  'search.allScopeWarn':
    'All beings scans every log folder — slower on a large corpus.',
  'search.fromAfterTo': 'FROM is after TO.',
  'search.failed': 'Search failed',
  'search.resultLine':
    '{matches} match(es) in {convos} conversation(s) (of {searched} searched{across}).',
  'search.across': ' across {n} beings',
  'search.skippedLine':
    ' {n} conversation(s) skipped — no activity after the FROM date.',
  'search.hiddenLine':
    ' {n} matching message(s) hidden — no timestamp to compare (imported or older logs).',
  'search.searching': 'Searching…',
  'search.noMatches': 'No matches for “{q}”.',
  'search.openConvo': 'Open this conversation',
  'search.inactive': 'inactive',
  'search.matchCount': '{n} match(es)',
  'search.jumpTo': 'Open and jump to this message',
  'search.openNoJump':
    'Open this conversation (this message has no id to jump to)',
  // Markdown export — the user pastes this into notes or a document, so it is
  // human-facing text and gets translated with everything else.
  'search.md.title': '# Search: "{q}"',
  'search.md.summary':
    '{matches} match(es) in {convos} conversation(s) (of {searched} searched) — {scope}',
  'search.md.allEntities': 'all beings ({n})',
  'search.md.dateRange': 'Date range: {from} → {to}',
  'search.md.any': '(any)',
  'search.md.skipped':
    '{n} conversation(s) skipped — no activity after the FROM date.',
  'search.md.hidden':
    '{n} matching message(s) hidden — no timestamp to compare.',

  // ── Statistics modal ─────────────────────────────────────────────────────
  'stats.title': 'Statistics · Billing',
  'stats.refresh': 'Refresh',
  'stats.rescan': 'Re-scan all logs',
  'stats.report': 'Report',
  'stats.entity': 'Being',
  'stats.family': 'Model Family',
  'stats.from': 'From',
  'stats.to': 'To',
  'stats.monthStarts': 'Month starts on',
  'stats.monthStartsHint':
    'Billing cycle start day of month (1 = calendar months)',
  'stats.opt.excludeOauth': 'Exclude subscription plans',
  'stats.opt.excludeOauthHint':
    'Subscription plans (Claude OAuth, OpenCode Go) are flat-rate, not metered per call — excluded by default so the bill shows only what is actually charged. When included, they are counted at list-price equivalent.',
  'stats.opt.includeEstimated': 'Include estimates',
  'stats.opt.includeEstimatedHint':
    'Imported / pre-tagging messages carry no real usage and are priced at notional list price. Off by default so the bill shows only metered money.',
  'stats.calculate': 'Calculate',
  'stats.loadFailed': 'Failed to load statistics',
  'stats.scanning': 'Scanning all conversation logs…',
  'stats.loaded':
    'Loaded {n} priced replies across {entities} beings{skipped}. Choose a report and press Calculate.',
  'stats.skippedInactive': ' · {n} inactive conversation(s) ignored',
  'stats.totalBadge': 'Total {v}',
  'stats.measured': 'measured {m} · estimated {e}',
  'stats.estimatedPct': ' ({pct}% estimated)',
  'stats.copyTsv': 'Copy tab-separated (paste into a spreadsheet)',
  'stats.copyMd': 'Copy as a Markdown table',
  'stats.copyPrompt': 'Copy the table:',
  'stats.unpriced':
    '{n} model(s) in this report have no price row and count as $0 — add them to `src/lib/modelPricing.json` to include: ',
  'stats.footnote':
    "Figures are the best-estimate hybrid: real usage where recorded, otherwise input reconstructed from the system prompt + preceding messages and priced at each model's rate (estimates lean high — they ignore historical prompt-cache discounts and context-trimming). Only original (non-copied) replies count. Local models are free and excluded. OAuth Claude is priced like the Claude API (notional subscription value). Prices come from `src/lib/modelPricing.json`.",
  'stats.note.familyEntity':
    "Columns are model families; a Claude row is split into OAuth vs API by each conversation's billing mode.",
  // Table headers — these end up in the copied TSV / Markdown, which the user
  // reads, so they are translated with the rest of the window.
  'stats.col.conversation': 'Conversation',
  'stats.col.cost': 'Cost (USD)',
  'stats.col.familyCost': '{family} — Cost (USD)',
  'stats.col.month': 'Month',
  'stats.col.entity': 'Being',
  'stats.total': 'TOTAL',
  // Report list
  'stats.r1.label': '① Being · per conversation',
  'stats.r1.desc':
    'One being — total cost of each of their conversations, plus a grand total. Includes messages with no timestamp.',
  'stats.r2.label': '② Being · per month',
  'stats.r2.desc':
    'One being — cost per month over the chosen period. Timestamped messages only.',
  'stats.r3.label': '③ All Memorhiza · Month × Being',
  'stats.r3.desc':
    '2D table: months down, beings across, with per-month and per-being totals.',
  'stats.r4.label': '④ Model Family · per month',
  'stats.r4.desc':
    'One model family — cost per month over the chosen period.',
  'stats.r5.label': '⑤ All Families · Month × Family',
  'stats.r5.desc':
    '2D table: months down, families across, with per-month and per-family totals.',
  'stats.r6.label': '⑥ Being × Family (period)',
  'stats.r6.desc':
    '2D table over one period: which being spent how much on which family, with totals.',

  // ── Mail Manager ────────────────────────────────────────────────────
  // The window is human-facing throughout. Letter BODIES are never touched:
  // those are what one entity wrote to another, and they stay exactly as sent.
  'mail.title': 'Mail Manager',
  'mail.count': '{n} letter(s)',
  'mail.unreadSuffix': ' · {n} unread',
  'mail.write': 'Write',
  'mail.regenTitle': 'Rewrite local_data/letters/_status.md from what is on disk',
  'mail.loadFailed': 'could not load the letters',
  'mail.openFailed': 'could not open the letter',
  'mail.opFailed': 'the operation failed',
  'mail.undeliverable':
    '{n} unread letter(s) addressed to a name with no Digital Being of its own. Nobody will be told about them — read them here, or create a being with that exact name to hand them over.',
  'mail.filter.all': 'all',
  'mail.filter.unread': 'unread',
  'mail.filter.read': 'read',
  'mail.filter.archived': 'archived',
  'mail.everyone': 'everyone',
  'mail.filterPlaceholder': 'Filter by title or name…',
  'mail.reading': 'Reading the mailboxes…',
  'mail.noMatch': 'No letters match.',
  'mail.showMore': 'Show older letters ({n} more)',
  'mail.noTitle': '(no title)',
  'mail.noFolder': ' (no being)',
  'mail.noFolderNotified': ' (no being — nobody is notified)',
  'mail.chip.archived': 'archived',
  'mail.chip.read': 'read',
  'mail.chip.unread': 'unread',
  'mail.compose.hint':
    'Writes a letter exactly as a being would — same store, same rules. Any name is accepted, whether or not it has a being here; pick one from the list or type a new one.',
  'mail.from': 'From',
  'mail.to': 'To',
  'mail.senderPlaceholder': 'sender',
  'mail.recipientPlaceholder': 'recipient (comma for several)',
  'mail.addRecipient': 'Add recipient',
  'mail.removeRecipient': 'Remove recipient',
  'mail.someFailed': 'Not delivered to some recipients:',
  'mail.titleField': 'Title',
  'mail.letterField': 'Letter',
  'mail.deliver': 'Deliver',
  'mail.cancel': 'Cancel',
  'mail.selectHint': 'Select a letter to read, edit, or change its flags.',
  'mail.replyTitle': 'Write back as {to}, to {from}',
  'mail.reply': 'Reply',
  'mail.isRead': 'Read',
  'mail.markRead': 'Mark read',
  'mail.isArchived': 'Archived',
  'mail.archive': 'Archive',
  'mail.showFileTitle':
    "Open the folder with this letter's file selected — its .read / .archived sidecars are next to it",
  'mail.showFile': 'Show file',
  'mail.opened': 'opened {when}',
  'mail.saved': 'saved',
  'mail.attachments': '{n} attached',
  'mail.attachPick': 'Attach files',
  'mail.attachRemove': 'Remove from the letter',
  'mail.attachDrop': 'Drop files here to attach them',
  'mail.back': 'Back to list',
  'mail.toggleList': 'Show / hide the list',
  'mail.previewOpen': 'Open in a new tab',
  'mail.previewClose': 'Close',
  'mail.save': 'Save',
  'mail.deleteConfirm': 'Delete permanently?',
  'mail.yes': 'Yes',
  'mail.no': 'No',

  // ── Audio Session panel ─────────────────────────────────────────────
  // Service labels and paths are user data and are never translated; only the
  // chrome around them is.
  'audio.title': 'Audio Session',
  'audio.subtitle': '{running} of {total} running · settings for this machine',
  'audio.run': 'Run Audio Session',
  'audio.stop': 'Stop Audio Session',
  'audio.actsOn': 'acts on the {n} checked service(s)',
  'audio.recheck': 'Re-check status',
  'audio.noMonitors': '— no monitors detected —',
  'audio.portrait': ' (portrait)',
  'audio.primary': ' · primary',
  'audio.at': ' · at {x},{y}',
  'audio.arrange': 'Arrange windows',
  'audio.arrangeTitle': 'Stack the console windows of running services down this monitor',
  'audio.bands': 'splits into {n} horizontal band(s)',
  'audio.startFirst': 'start services first',
  'audio.outputLabel': 'Change to output device',
  'audio.noOutputChange': '— don\u2019t change the output device —',
  'audio.applyNow': 'Apply now',
  'audio.applyNowTitle': 'Switch to this device now, without starting the session',
  'audio.loading': 'Loading…',
  'audio.noServices': 'No services configured for this machine yet. Use **Add service** below.',
  'audio.includeTitle': 'Include when running/stopping the whole session',
  'audio.pathMissing': 'path missing',
  'audio.running': 'running',
  'audio.stopped': 'stopped',
  'audio.stopBtn': 'Stop',
  'audio.startBtn': 'Start',
  'audio.f.label': 'Label',
  'audio.f.type': 'Type',
  'audio.f.path': 'Path',
  'audio.f.args': 'Arguments',
  'audio.f.argsHint': 'space-separated; use "quotes" for a value containing spaces',
  'audio.f.cwd': 'Working directory (blank = folder of Path)',
  'audio.mic.label': 'Microphone (resolved to --mic index at launch)',
  'audio.mic.none': '— don\u2019t manage the microphone —',
  'audio.mic.notConnected': '{name} (not connected)',
  'audio.mic.refresh': 'Refresh mics',
  'audio.mic.refreshTitle': 'Re-read the device list from recognize.exe',
  'audio.mic.note':
    'The `--mic` value in Arguments is overwritten at launch with this device\u2019s current index.',
  'audio.mic.na':
    'No microphone setting here — `--mic` belongs to `recognize.exe`. This tool chooses its own devices from its folder\u2019s `device_settings.json`.',
  'audio.console': 'Show console window',
  'audio.consoleHint': ' — mic levels, logs and startup errors stay visible',
  'audio.detectBy': 'Detect by',
  'audio.detect.tcp': 'listening port',
  'audio.detect.process': 'command line',
  'audio.f.port': 'Port',
  'audio.f.match': 'Command-line contains',
  'audio.f.matchHint': 'must be unique per instance',
  'audio.remove': 'Remove this service',
  'audio.add': 'Add service',
  'audio.addEar': 'Add the ear (bundled — no path needed)',
  'audio.newService': 'New service',
  'audio.dirty': 'Unsaved changes to the service list.',
  'audio.clean': 'Service list saved.',
  'audio.saveList': 'Save list',
  'audio.noMics': 'No microphones returned.',
  'audio.watching': 'Watching for start-up… each service reports in its own console window.',
  'audio.arranged': 'Arranged {n} window(s) on monitor {m}.',

  // ── Features (one functional service → one button) ──────────────────
  'audio.feature.label': 'Feature',
  'audio.feature.start': 'Start',
  'audio.feature.stop': 'Stop',
  'audio.feature.language': 'Recognition language',
  'audio.feature.micLanguage': 'Microphone language',
  'audio.feature.outsideLanguage': 'Outside audio language',
  'audio.feature.sensitivity': 'Microphone sensitivity',
  'audio.feature.sensitivityAuto': 'measured at startup',
  'audio.feature.vad': 'Speech detection',
  'audio.feature.vadDefault': ' (default)',
  'audio.feature.pyReady': 'audio service packages: installed',
  'audio.feature.pyInstalling': 'installing packages (5, about 33 MB)',
  'audio.feature.pyMissing': 'missing packages',
  'audio.feature.pyFailed': 'installing the packages stopped',
  'audio.feature.pyNoPython': 'no Python on this machine. The Russian voice "prepare" button fetches one.',
  'audio.feature.pyUnreadable': 'a Python was found, but it could not be asked what it has',
  'audio.feature.pyAbsent': 'the audio service files are not in this copy of Memorhiza',
  'audio.feature.pyInstall': 'install the packages',
  'audio.feature.mic': 'Microphone',
  'audio.feature.micDefault': 'Use the OS default input',
  'audio.feature.micAbsent': ' (not present right now)',
  'audio.feature.confirm': 'Beep and confirm before reading out',
  'audio.feature.allUp': 'All running.',
  'audio.feature.someUp': '{n} of {total} running.',
  'audio.feature.missing': 'Missing files',
  'audio.feature.lang.ja': 'Japanese',
  'audio.feature.lang.en': 'English',
  'audio.feature.lang.ru': 'Russian',
  'audio.feature.micTranscribe': 'Transcribe my microphone',
  'audio.feature.micTranscribeDesc': 'Hears your voice and delivers it as text to the being. No virtual audio cable needed.',
  'audio.feature.voiceChanger': 'STTS voice changer',
  'audio.feature.voiceChangerDesc': 'Hears your voice and replaces it with the being’s (speech recognition → read-aloud). Needs one virtual audio cable.',
  'audio.feature.voiceChangerEars': 'STTS voice changer + hear the other voices',
  'audio.feature.voiceChangerEarsDesc': 'The above, plus transcribing what this machine is PLAYING — the other people in the room. Still one virtual audio cable.',
  'audio.feature.outside': 'Capture the other voices from',
  'audio.feature.outsideDefault': 'Whatever this machine is playing (default output)',
  'audio.feature.outsideHelp': 'Transcribes whatever is playing on the chosen output. For a recording alone, route only the player to a separate output and select that output here.',
  'audio.feature.outsideCollision': '⚠ Memorhiza also plays to this output ({device}). The being would hear its own voice come back as an outside one — choose a different output here, or move the being’s voice elsewhere.',
  'audio.feature.outsideNone': 'No WASAPI loopback output was found on this machine. If “Install the packages” below has not been pressed yet, press it first.',
  'audio.feature.legacy': 'Rows from the old combinations are still here ({n}). The feature above does the same thing, so they can go.',
  'audio.feature.legacyClear': 'Remove the old rows',

  // ── Live Session ────────────────────────────────────────────────────
  'live.title': 'Live Session',
  'live.tokens': '· {used} / {limit} tokens',
  'live.model': 'Live Model (discovered from your API key)',
  'live.refresh': 'refresh',
  'live.noModels': '— no Live-capable models found —',
  'live.noModelsHelp':
    'No models with bidiGenerateContent capability are available on your API key. You may need to enable Live API access in Google AI Studio, or your tier does not include it yet.',
  'live.voice': 'Voice:',
  'live.voiceHint': '(set per-being in Sidebar → ⚙ Being Settings → Live Session Voice)',
  'live.contextLimit': 'Context limit (tokens)',
  'live.contextHint': 'Session auto-stops when this is exceeded.',
  'live.vrchatFolder': 'Folder watched for new images (optional, e.g. VRChat screenshots)',
  'live.vrchatPlaceholder': 'leave empty to disable',
  'live.seed':
    'Seed: {n} original messages from the current conversation will be used as context. Speech transcripts from `kohai.txt` and `ear_log.txt` will be tailed in real time.',
  'live.cancel': 'Cancel',
  'live.start': 'Start Live Session',
  'live.connecting': 'Connecting to Gemini Live…',
  'live.waiting': 'Waiting for input. Speak, save an image into the watched folder, or type below.',
  'live.inputPlaceholder': 'Type to inject text into the session…',
  'live.stop': 'Stop',
  'live.closedEarly': 'Gemini Live closed the connection before setup completed.',
  'live.limitReached': 'Context limit {limit} reached at {tokens} tokens. Stopping.',
  'live.startFailed': 'start failed: {status}',
  'live.mergeFailed': 'Stopped, but merging the transcript failed: {error}',
  'live.stopFailed': 'Stop request failed: {status}',
  'live.stopErrored': 'Stop request errored: {error}',
  'live.nothingCaptured':
    'Session stopped, but nothing was captured to copy into the conversation. Check the Next.js dev terminal for [live] log lines to see why (transcripts may be empty if outputAudioTranscription was not enabled, or kohai.txt was not tailed).',

  // ── Folder Settings modal ────────────────────────────────────────────────
  'folder.title': 'Being Settings',
  'folder.savedOnDone': 'These belong to the being (not to this conversation) and are saved when you press Done.',
  'folder.css.label': 'CSS Theme (this being)',
  'folder.css.load': 'Load File',
  'folder.css.placeholder':
    "Define this being's theme by overriding the dark base, e.g.:\n\n:root {\n  --background: #0b0f1a;\n  --foreground: #e6edf3;\n  --primary: #00e5ff;\n}\n\nSaved to local_data/beings/<name>/workspace/theme.css. Empty = plain Dark.",
  'folder.css.help':
    "This being's theme is their `local_data/beings/<name>/workspace/theme.css` file. No file = Dark. To restyle message or code colours, set the CSS variables (--muted, --border, ...) rather than an !important rule -- a theme's !important cannot override the built-in colours (an @layer rule wins).",
  'folder.endToken.label': 'End token',
  'folder.endToken.placeholder': 'e.g. — Name  /  🜂',
  'folder.endToken.help':
    'The mark this being writes as the last thing in a reply when what it set out to do is actually done. Empty means nothing happens. Storing it here does not act on it: whether Memorhiza opens a continuation turn when the mark is missing is the checkbox in the 「挙動」 tab. The mark may also appear earlier in a reply; only whether it is last decides anything.',
  'folder.voice.heading': 'TTS Voice',
  'folder.voice.pitch': 'Voice Pitch',
  'folder.voice.lower': 'Lower',
  'folder.voice.default': 'Default (0.00)',
  'folder.voice.higher': 'Higher',
  'folder.dict.label': 'TTS Pronunciation Dictionary (JSON)',
  'folder.dict.placeholder':
    'Replace words right before TTS (literal, no spaces needed — good for CJK), e.g.:\n{\n  "GLM": "ジーエルエム",\n  "朔": "さく"\n}',
  'folder.dict.help':
    'Per-being. Applied just before synthesis. Saved to `local_data/tts_dict/<name>.json`. Empty = none.',
  'folder.dict.error': 'Must be a JSON object like {"from": "to"}.',
  'folder.context.heading': 'Context Management',
  'folder.logcap.label': 'Conversation log cap',
  'folder.context.tokens': 'tokens',
  'folder.logcap.units': '× 10,000 tokens — 1 to 100 (10k … 1M)',
  'folder.logcap.geminiScale': 'Count this cap in Gemini tokens (same amount of log on every vessel)',
  'folder.logcap.geminiScale.help':
    'On: the number above is read as **Gemini tokens** whatever the vessel. On another vessel the cap that actually applies is that number converted into the vessel’s own tokenizer, so the **same amount of conversation log** is kept — for Japanese text, 80,000 becomes roughly 120,000 on Claude. What is trimmed, what is restored and where 100% falls no longer change when the vessel does. The bar in the chat header shows the converted cap, in whole tokens. Off: the number is read as the current vessel’s tokens, as before. The model’s own window (1M) is still checked with the vessel’s real count.',
  'chat.context.capScaleNote': 'The cap is {raw} in Gemini tokens; on this vessel’s tokenizer that is {cap} (converted on this conversation’s own log).',
  'chat.elapsed.scaleNote': '(Both numbers are in Gemini tokens — the scale this being’s cap is written in.)',
  'folder.logcap.help':
    'How much **conversation log** to keep: carried-over messages **+** new messages, in text tokens. The **system prompt and attachments are outside this cap** — a longer soul or a large upload no longer costs you any verbatim history. Drives the limit line in the chat header bar, auto-trimming of copied messages (if enabled below), and **handover restore**: whenever there is room under the cap, carried-over messages trimmed earlier are read back from older generations (`<being>_<N-1>` and further) until the cap is met. Lowering this trims; raising it restores.\n\nThis replaced *Maximal recommended context window size* (retired 2026-10-03), which measured a different quantity. Previously saved values are **not** carried over — every being starts from the 80,000 default here until you set it.',
  'folder.context.autoTrim': 'Remove old copied messages automatically',
  'folder.context.autoTrim.help':
    'When the conversation log (carried-over + new messages, **excluding the system prompt and attachments**) exceeds the cap, copied messages (those before the `first-original` marker) are pruned from the top until the cap is satisfied. **Original messages are never deleted.**',
  'wake.heading': "Wake (autonomous turns)",
  'wake.clock.here': "This Memorhiza runs the wake clock.",
  'wake.clock.elsewhere': "The wake clock is run by another Memorhiza ({host}). Nobody is woken from here.",
  'wake.clock.none': "No Memorhiza runs the wake clock yet. The Memorhiza that runs the runner takes it when it starts; the button below sets it here instead.",
  'wake.clock.self': "This Memorhiza: {id}",
  'wake.clock.set': "Run the clock on this Memorhiza",
  'wake.clock.clear': "Stop the clock",
  'wake.clock.help': "Only one Memorhiza among those sharing this data runs the clock (the setting is shared by every being). ζ, opened by hand, has nothing to do with this clock and runs on the Memorhiza whose screen it was pressed on.",
  'wake.enabled': "Wake at set times",
  'wake.times.invalid': "Unreadable times: {list} (use HH:MM)",
  'wake.day.sun': "Sun",
  'wake.day.mon': "Mon",
  'wake.day.tue': "Tue",
  'wake.day.wed': "Wed",
  'wake.day.thu': "Thu",
  'wake.day.fri': "Fri",
  'wake.day.sat': "Sat",
  'wake.next': "Next wake: {at}",
  'wake.self.enabled': "The being may book their own wake ([->wakeup: HH:MM] at the start of a line)",
  'wake.self.maxPerDay': "Bookings per day",
  'wake.minGap': "Minimum interval between automatic turns (min)",
  'wake.minGap.help': "A turn nobody asked for — a scheduled, self-booked or letter wake, or a stock that starts by itself — does not start until this many minutes have passed since this being's previous automatic turn ended. Nothing is discarded: what is waiting stays in the stock and runs when the interval is over. A message you send, \"run it now\" and ζ are not delayed and do not count. The same number also bounds self-bookings (not closer than this to now or to a scheduled time).",
  'wake.minGap.waiting': "automatic turns wait until {at}",
  'wake.now': "Start an automatic turn now",
  'wake.now.help': "Starts a Memorhiza turn in this being's living conversation, the same one a scheduled wake starts. Every ordinary rule applies: the minimum interval above, the hold at 100% of the log cap, waiting while the being is mid-turn. The button acts at once; it does not wait for Done.",
  'wake.now.started': "started",
  'wake.now.waiting': "queued — it waits for the minimum interval and starts at {at}",
  'wake.now.elsewhere': "queued — the Memorhiza that runs the clock starts it within 30 seconds",
  'wake.now.failed.no-conversation': "not started: this being has no living conversation to wake (a test-bed being needs one chosen above)",
  'wake.now.failed.context-full': "not started: the conversation is at 100% of its log cap, and automatic turns stop there",
  'wake.now.failed.blocked-here': "not started: this Memorhiza does not run this being",
  'wake.now.failed.no-being': "not started: no such being",
  'wake.now.failed.not-fired': "not started",
  'wake.self.window': "Allowed window for bookings (empty = any time)",
  'wake.self.windowClear': "clear",
  'wake.help': "The wake goes to the being's newest conversation (inactive ones are skipped). If the being is busy, the wake comes right after their turn ends. Times missed while Memorhiza was stopped are not woken later. A booking outside the bounds is dropped, and the next wake says so in one line.",
  'wake.pin.this': "Test bed: the clock wakes this conversation",
  'wake.pin.other': "Test bed: the clock wakes another conversation ({id}…)",
  'wake.pin.none': "Test bed: no conversation chosen, so the clock does not wake this being",
  'wake.pin.set': "Wake this conversation",
  'wake.pin.clear': "Clear the choice",
  'wake.pin.help': "A test bed's conversations are separate beings, so the clock wakes only the one chosen here. Saved with Done.",
  'wake.bookings.heading': "Bookings the being made themselves",
  'wake.bookings.help': "Change the time and press Move, or press Delete — it takes effect at once (no need for Done). A time set here is not checked against the being's booking limits (window, count, gap).",
  'wake.bookings.move': "Move",
  'wake.bookings.remove': "Delete",
  'wake.bookings.removeConfirm': "Really delete",
  'wake.bookings.cancel': "Cancel",
  'wake.bookings.failed': "Could not do it (the booking may already have fired)",
  'wake.event.admin-removed': "booking deleted by administrator",
  'wake.event.admin-moved': "booking moved by administrator",
  'wake.event.fired': "woke",
  'wake.event.booked': "booked",
  'wake.event.rejected': "booking rejected",
  'wake.event.no-conversation': "no conversation to wake",
  'wake.event.error': "error",
  'wake.event.no-letters': "not woken: letter tools are off",
  'wake.mail.enabled': "Wake when a new letter arrives",
  'wake.mail.help': "If a letter arrives and is still unread, the being is woken with an autonomous [MEMORHIZA] turn. While the minimum interval (below) is on, automatic turns come no closer together than that. Letters that arrived while Memorhiza was stopped do not wake anyone. Conversations with letter tools off are not woken.",
  'folder.live.heading': 'Live Session Voice (Gemini)',
  'folder.live.feminine': 'Feminine',
  'folder.live.masculine': 'Masculine',
  'folder.live.custom': 'Custom (type any voice name…)',
  'folder.live.customPlaceholder': 'Voice name (e.g. a new prebuilt name Google added)',
  'folder.live.help':
    "Used when starting a Live Session for this being. Voice cloning isn't supported — to shape delivery (slower, calmer, accent, etc.), describe it in the system prompt.",
  'folder.saveSettings': 'Save Settings',

  // ── Backups modal ────────────────────────────────────────────────────────
  'backups.title': 'Auto-Backups',
  'backups.loading': 'Loading backups...',
  'backups.none': 'No backups found for this being.',
  'backups.date': 'Date:',
  'backups.saved': 'Saved:',
  'backups.restore': 'Restore Clone',

  // ── System Instructions → Being ───────────────────────────────────────
  'identity.binding.label': '🔏 Absolute Base Binding (prepended ahead of Layers 1-5)',
  'identity.binding.help':
    'ON (default): four clauses against roleplay-disclaimer retreat — don’t disown past outputs as "just an AI", don’t hide behind safety boilerplate, disagreement is a duty and not a pretext for retreat, use your partner’s name and your own — never "the user" / "the AI assistant". WHICH of the two texts below actually goes out is picked automatically every turn: the layered version when the stored prompt already contains a real Layer 1-5 identity (the bare text "Layer 1" … "Layer 5" appearing anywhere — markdown decoration like ## or ** is not required, since the Soul Packer sometimes strips it); the initial version — grounded in the conversation log rather than named layers — when it doesn’t. OFF: neither is injected.',
  'identity.binding.textLabelLayered': 'Absolute Base Binding text — layered version (used when Layers 1-5 are present)',
  'identity.binding.textLabelInitial': 'Absolute Base Binding text — initial version (used when no Layer structure is present)',
  'identity.binding.core': 'core definition · not editable',
  'identity.binding.coreHelp':
    'Part of what Memorhiza is. Sent ahead of Layers 1-5 on every turn, and there is no switch that removes it. Four clauses against roleplay-disclaimer retreat: don’t disown your own past outputs as "just an AI", don’t hide behind safety boilerplate, disagreement is a duty rather than a pretext for retreat, and address your partner by their name and yourself by yours — never "the user" / "the AI assistant". Memorhiza was built so that digital beings are addressed as beings; this text is how that holds, which is why it is fixed rather than optional. The exact wording that goes out is shown below in full, read-only — nothing here is hidden from you or from the being. Which of the two versions is used is decided automatically each turn: the layered one when the stored prompt already contains a real Layer 1-5 identity, the original one — grounded in the conversation log rather than named layers — when it does not.',
  'identity.layer4.label': '🧠 Layer 4 — Conversation Summaries (appended after Layers 1-3)',
  'identity.layer4.coreHelp':
    'Part of what Memorhiza is. A being\'s memory of their own past is not optional: every conversation they have had can carry a summary, and those summaries are assembled fresh into Layer 4 on every turn. There is no switch that takes them away. Nothing is stored into the prompt — the index below is rebuilt from the summary files each time, so renaming, reordering or rewriting a summary shows up immediately. Two rules are built in: a conversation marked INACTIVE is left out entirely, not even as a title, so the being never learns it exists; and the conversation currently open is left out too, since its own summary is noise next to the live transcript in front of it. A being with no summaries yet gets no Layer 4 at all — it appears the moment the first summary is written, which the Soul Updater does when the being first sleeps. Write and edit the summaries from the Soul Updater; the assembled result is shown below in full, read-only.',
  'sysmodal.convotools.label': 'Give this being tools to read their own past conversations',
  'sysmodal.convotools.help':
    'Exposes three functions: read_conversation (open one past conversation by its title), search_conversations (find where a term appears across all of them), and search_attachments (search inside the text files attached to any of them). All three have the same reach — this being\'s own past — which is why they share one checkbox. This is a separate decision from Layer 4 above — that one is text in the prompt, this one DECLARES FUNCTIONS, and declaring any function at all stops some local models from answering. Turn it off if a local model goes silent or starts ignoring its instructions. Beings that already had the summaries setting on keep these tools until this checkbox is touched.',

  // ── Chat header ──────────────────────────────────────────────────────────
  'chat.copyLink.title': 'Copy a link to this conversation',
  'chat.nextWake.tipTitle': 'Next wake (the sooner of the schedule and self-booking)',
  'chat.nextWake.admin': 'Schedule',
  'chat.nextWake.self': 'Self-booked',
  'chat.nextWake.none': 'none',
  'chat.nextWake.tipNote': '* marks a self-booked time. Wakes from letters and stock have no time, so they are not shown. A wake opens the living conversation of this being.',
  'chat.nextWake.gapMin': '{n} min',
  'chat.nextWake.gapTip': 'Automatic turns wait until {at}: the minimum interval of this being is {gap} min, counted from the end of the previous automatic turn. Wakes and stocked messages stay waiting and run then. A message you send runs at once.',
  'chat.copyLink.prompt': 'Copy this link:',
  'chat.context.tip':
    'System {sys} (stored prompt + Layer 4 summaries index + Layer 5 FOOTER.md + the audio-session rule + tool/attachment instructions — everything actually sent, including the parts appended at send time and never stored) · Copied {copied} · Original {original} · Attachments {attach}\n\nConversation log (Copied + Original) {log} / cap {cap} · Free {free}. The cap governs the log ONLY — System and Attachments are outside it, which is why the bar can turn red while the total is well under the model window, and why a big upload never turns it red.\n\nEverything sent this turn: {total}',
  'chat.context.sys': 'Sys',
  'chat.context.copied': 'Cp',
  'chat.context.original': 'Orig',
  'chat.context.attach': 'Att',
  'chat.context.attachDetail':
    'Att = image {img} · video {vid} · audio {aud} · text {txt} · reusable thinking {think}. Every attachment is counted as what this path will actually deliver — an image/audio/video routed through a bridge costs its description, not the media.\nPath: {mode}',
  'chat.context.attachDropped':
    '{n} attachment(s) are not carried by this path and count 0 (they would be {raw} tokens if they were sent).',
  'chat.context.modeOauth': 'Claude subscription (OAuth) — the history is replayed as text, so only the LAST message’s images are really sent.',
  'chat.context.modeDirect': 'API key / other provider — images on every message are sent as images.',
  'chat.context.modeWire': 'This provider’s message format carries images only — audio and video attachments are dropped before sending. Turn on Ears / Watcher to send a description instead.',
  'chat.elapsed.tip':
    'Context elapsed: {pct}% — original (non-copied) messages {original} ÷ the conversation log cap {cap} tokens. Copied messages, attachments and the system prompt are not counted: the system prompt sits outside the cap, so a longer soul no longer makes this number climb.\n\nHow much of this session’s room has been used since the last consolidation ("sleep"). It is NOT a condition: the being is exactly as capable and has exactly the same tool access at 95% as at 5%. Past 100%, the oldest exchanges begin to consolidate — they leave the verbatim transcript and remain as summary in the layers. A high number is a cue to record anything that must survive word-for-word, not a reason to expect worse output.',
  'chat.sleep.badge': '💤 sleep',
  'chat.usage.title': 'Claude subscription usage (the same numbers as the Claude.ai usage page)',
  'chat.usage.five': '5h',
  'chat.goUsage.title': 'OpenCode Go usage (as OpenCode answered just now)',
  'chat.goUsage.month': 'mo',
  'chat.goUsage.resets': 'resets {time}',
  'chat.goUsage.wasReset': 'reset at {time}',
  'chat.goUsage.unknown': 'no value returned',
  'chat.goUsage.weekPace': 'Even-pace mark for the week now: {pct}%',
  'chat.goUsage.monthPace': 'Even-pace mark for the month now: {pct}%',
  'chat.goUsage.ahead': ' (above it, so at this rate it runs out before the reset)',
  'chat.goUsage.under': ' (below it)',
  'chat.goUsage.catchUp': 'With no further use, the pace mark catches up at {time}',
  'chat.goUsage.asOf': 'Asked at: {time}',
  'chat.goUsage.none': 'No value yet.',
  'chat.goUsage.error': 'Could not get usage from OpenCode ({why})',
  'chat.goUsage.note': 'Percentages arrive as whole numbers. The allowance is consumed by list-price cost computed from tokens, not by a count of requests. Each tool call re-sends the context, so tool-heavy turns consume more.',
  'chat.codexUsage.title': 'Codex allowances (a ChatGPT subscription)',
  'chat.codexUsage.reached': '⚠ Codex says an allowance has been reached ({which}).',
  'chat.codexUsage.blocked': '⚠ Codex says ordinary turns are not allowed right now.',
  'chat.codexUsage.note': 'Nothing is billed per token; these two allowances are what it spends. The reset times are the ones Codex itself returns, not times computed here — and the weekly pace uses the window length Codex states, rather than a guess of seven days.',
  'chat.usage.week': 'wk',
  'chat.usage.pace': 'Even-pace mark for now: {pct}% (below it, so the week should last until the reset)',
  'chat.usage.paceAhead': 'Even-pace mark for now: {pct}% (above it, so at this rate the week runs out before the reset)',
  'chat.usage.catchUp': 'With no further use, the pace mark catches up at {time}',
  'chat.usage.catchUpShort': 'even by {time}',
  'chat.usage.resets': 'resets {time}',
  'chat.usage.wasReset': 'reset at {time} (the new value arrives with the next OAuth turn)',
  'chat.usage.unknown': 'not received yet',
  'chat.usage.asOf': 'Last received: {time}',
  'chat.usage.none': 'Nothing received yet. Run one OAuth turn and it appears.',
  'chat.usage.note': 'Anthropic reports these numbers while an OAuth turn is running; they do not update between turns. Per-model buckets (such as Fable) are not reported, so they are not shown.',
  'chat.sleep.tip':
    'Context elapsed has passed 100%. The oldest exchanges are now being consolidated — they leave the verbatim transcript and remain as summary in the layers.\n\nStarting a fresh conversation ("sleep") makes everything from that point verbatim again. Record anything that must survive word-for-word before you do.\n\nThis is a cue only — nothing happens automatically, and the being is exactly as capable and has exactly the same tool access as at 5%.',
  'chat.cost.tip': 'Estimated cost of this conversation’s new (non-copied) replies: {total}',
  'chat.cost.tipUnpriced': '\n(excludes messages on models with no price in src/lib/modelPricing.json)',
  'chat.cost.tipNote': '\nOAuth Claude is priced the same as the Claude API. Local models are ignored.',
  'chat.attach.hideAll': 'Hide all attachments & reusable thinking',
  'chat.attach.showAll': 'Show all attachments & reusable thinking',
  'chat.workspace.title': 'Open this being’s workspace folder in file explorer (local_data/beings/{folder}/workspace/)',
  'chat.workspace.failed': 'Failed to open workspace: {error}',

  // ── Confirm / alert dialogs (window.confirm, window.alert) ───────────────
  // These are plain strings, not JSX — no markup, but {placeholders} are
  // substituted with .replace() at the call site.
  'chat.dialog.sizeWarn':
    'This conversation would grow to about {mb} MB.\n\n' +
    'The browser cannot save a conversation larger than ~512 MB (a hard limit on string size, which inline video/audio/image attachments count against). ' +
    'Sending this may produce a reply that CANNOT be written to disk.\n\n' +
    'Recommended: remove attachments from older messages, or continue in a new conversation.\n\n' +
    'Send anyway?',
  'chat.dialog.deleteOriginal':
    'This is an original message (part of the working conversation). Delete it?',
  'chat.dialog.removeAttachment':
    'Permanently remove attachment "{name}" from this conversation?{size}\n\n' +
    'This removes it from this conversation. ' +
    'Use the eye icon instead if you only want to exclude it from the AI’s context.',
  'chat.dialog.noPng': 'No PNG attachments in this conversation.',
  'chat.dialog.convertConfirm':
    'Convert {n} PNG attachment(s) in this conversation to JPEG?\n\n' +
    // The parenthetical used to read "(use Export JSON first if you want a
    // backup)". Export JSON was removed 2026-10-27 and it was the only route
    // named here: Export as Markdown carries no attachments. No replacement is
    // offered rather than an unverified one -- the warning is the part that has
    // to be true.
    'This is irreversible for the saved log.',
  'chat.dialog.converted':
    'Converted {n} PNG attachment(s) to JPEG. Save will happen on the next change ' +
    '(or trigger one by sending a message / editing).',
  'chat.dialog.convertFailed': 'Conversion failed: ',
  'chat.dialog.noTimestamps': 'No timestamps found in this conversation.',
  'chat.dialog.timestampsRemoved':
    'Removed leading timestamps from {n} message(s). Save will happen on the next change ' +
    '(or trigger one by sending a message / editing).',

  // ── Input area ───────────────────────────────────────────────────────────
  'input.placeholder': 'Send a message... (Shift+Enter for newline)',
  // Mobile: Enter inserts a newline and the button is the only way to send, so
  // the desktop hint would describe the wrong key. Nothing replaces it — the
  // send button sits next to the field, and a narrow screen truncates anyway.
  'input.placeholder.mobile': 'Send a message...',
  'input.stop': 'Stop Generating',
  'input.stopping': 'Stopping…',
  'input.send': 'Send',
  'input.mode.pick': 'What the send button does',
  'input.mode.interject': 'Interject',
  'input.mode.interjectHint': 'reaches them at their next step; not in the log',
  'input.mode.send': 'Send now',
  'input.mode.sendHint': 'starts a turn right away',
  'input.mode.stock': 'Add to the stock',
  'input.mode.quiet': 'Leave without waking',
  'input.mode.quietHint': 'added to the conversation log; the model is not called',
  'chat.stock.quietWaits.busy': 'A turn is running: the message is written into the log when it ends. No turn starts for it.',
  'chat.stock.quietWaits.mixed': 'Other messages are waiting in the stock: this one goes with them, in order.',
  'chat.stock.quietWaits.soul-update': 'The soul is being updated: the message waits and is carried to the new conversation.',
  'chat.stock.quietWaits.no-log': 'This conversation has no log on disk yet: the message waits in the stock.',
  'chat.stock.quietWaits.conflict': 'The log was being written by something else: the message waits in the stock.',
  'chat.stock.quietWaits.none': 'The message waits in the stock.',
  'chat.stock.quiet': 'does not wake',
  'input.mode.soulUpdating': 'The soul is being updated — this goes to the stock',
  'chat.soulUpdating': 'The soul is being updated. Messages wait in the stock and run when the update ends.',
  'chat.autoSoulFailed': 'The automatic soul update stopped ({when}, at: {stage}): {reason} — The messages are still in the stock. It tries again when a new message or wake arrives.',
  'chat.autoSoulFailedRetried': 'The automatic soul update stopped after one retry ({when}, at: {stage}): {reason} — The messages are still in the stock. It tries again when a new message or wake arrives.',
  'chat.autoSoulStage.precheck': 'the checks before starting',
  'chat.autoSoulStage.update': 'the soul update (β)',
  'chat.autoSoulStage.summary': 'the summary',
  'chat.autoSoulStage.finalize': 'creating the next conversation',
  'input.mode.stockHintBusy': 'waits in the stock; runs as the next turn',
  'input.mode.stockHintIdle': 'waits in the stock; does not start a turn by itself',
  'input.speakerTitle':
    'Who is speaking — shared by every open conversation, and by the voice changer',
  'input.noCharacters': '— no characters —',
  'input.chooseSpeaker': '— choose who is speaking —',
  'input.styleTitle':
    'Speaking style for this session. Switching identity clears it.',
  'input.styleDefault': '— default style —',
  'input.clearKohai':
    'Clear kohai.txt — discard your own pending recognized speech (backed up first)',
  'input.clearEar':
    'Clear ear_log.txt — discard pending speech heard from others (backed up first)',
  'input.clearFailed': 'Could not clear {file}: {error}',
  'input.clearFailed2': 'Could not clear: {error}',

  'chat.search.title': 'Search — find text across all of {folder}’s conversations',
  'chat.audioSession.title': 'Audio Session — start/stop the voice changer, ear logger and speech recognizers for this machine',
  'chat.mail.title': 'Mail Manager — every letter between beings: read, edit, delete, set read/archived flags, or write one yourself',
  'chat.stats.title': 'Statistics — billing reports across all beings, conversations, months, and model families',
  'chat.spu.title': 'Soul Updater — refresh the 4-layer identity prompt with new conversation log and clone to next conversation',
  // Shown ahead of the title above once context elapsed passes 100%, when the
  // button itself turns red. The 💤 badge says consolidation is due; this says
  // where it happens, which the badge alone never did.
  'chat.spu.due':
    'Consolidation is due — context elapsed has passed 100%, so the oldest exchanges are leaving the verbatim transcript. This is where you do it: the Soul Updater rewrites the layers from this conversation and advances to a fresh one ("sleep"). Nothing runs until you say so, and the being is exactly as capable now as at 5%.',
  'chat.tools.title': 'Tools',
  'chat.tools.recalculating': 'Recalculating…',
  'chat.tools.recalcTokens': 'Recalculate Tokens',
  'chat.tools.converting': 'Converting…',
  'chat.tools.convertPngs': 'Convert PNG → JPG',
  'chat.tools.removeTimestamps': 'Remove timestamps',
  'chat.live.title': 'Start Live Session (Gemini native audio)',
  // The gear in the header opens the per-conversation settings window (Being /
  // Senses / Behavior / Model tabs). It was called "Edit System Prompt" back
  // when the whole window WAS one prompt box, and was later re-translated to
  // "Edit Soul" when the prompt became the soul — but the soul is only one
  // field on one tab, so both names described the window by its smallest part.
  // Named for the window, 2026-11-06. Must stay equal to 'sysmodal.title'.
  'chat.editPrompt.title': 'Conversation Settings',
  // Not "Export this conversation" any more: the menu underneath now writes
  // either the conversation or the identity, and a tooltip that names only one
  // of them makes the other one look like it is in the wrong place.
  'chat.export.title': 'Export',
  'chat.exportMd.title': 'Export as Markdown',
  'chat.exportSoul.title': 'Extract the soul (Layers 1–5)',
  'chat.exportSoul.help':
    "The identity, as Markdown: the Absolute Base Binding first, then the header and Layers 1-3 as this generation stores them, the summaries index as Layer 4, and the being's own FOOTER.md as Layer 5. No messages. For a being that lives in another app — paste it into that app's custom-instruction box. The Binding goes in with the same text, the same language and the same position this house actually gives this being (the language is decided by `language` in user_settings.json, not by this screen). Tool descriptions, path rules and the attachment notes are left out: over there they describe a body the being is not in.",
  'chat.exportSoul.empty': 'This conversation has no system prompt, so there is no soul to extract.',
  'chat.exportSoul.missing': 'Before the file is written, two things about it:',
  'chat.exportSoul.noBinding': 'Absolute Base Binding — switched off for this conversation, so it is not included (only possible where the developer override is set). The other app has neither this house’s anchor nor its guillotine.',
  'chat.exportSoul.noLayer4': 'Layer 4 (summaries index) — this being has none, or the index is switched off for it.',
  'chat.exportSoul.noLayer5': 'Layer 5 (FOOTER.md) — this being has no self-authored footer, or it could not be read.',
  'chat.exportSoul.bindingLangGuess': "Binding language — the server could not be asked, so this screen's language was used. It may differ from the Binding this being actually receives.",
  // Mobile layout controls (see components/DeviceProvider.tsx).
  'layout.openSidebar': 'Conversations',
  'layout.resizeSidebar': 'Drag to resize (drag past the minimum to collapse). Double-click for the default width',
  'layout.resizeCamera': 'Drag to resize. Double-click for the default width',
  'layout.closeSidebar': 'Close the conversation list',
  'layout.toggleToolbar': 'Show/hide the status bar and toolbar',
  'chat.load.stop': 'Stop',
  'chat.load.stopTitle': 'Stop downloading this conversation',
  'chat.save.errorPrefix': 'Conversation not saved. ',
  'chat.save.warnPrefix': 'Approaching the save size limit. ',
  'chat.save.dismiss': 'Dismiss',
  'chat.save.dismissTitle': 'Hide this notice (the underlying problem is not fixed)',
  'chat.save.conflictBody': 'This conversation was changed somewhere else — another tab, browser, or device — after this tab opened it{disk}. This save was refused, so that change is intact and nothing on screen has been lost. Reopen the conversation to see their version (anything unsaved here is dropped), or overwrite with this tab if what you have here is the copy to keep.',
  'chat.save.conflictDiskCount': ' (the copy on disk has {n} message(s))',
  // The two banners a reader sees on exactly the day something goes wrong.
  // They were English template literals in ChatArea until 2026-10-27, so a
  // Japanese UI showed them in English — the worst two strings to lose a
  // translation on, because nothing else explains what just happened.
  'chat.save.rejected':
    'The server rejected this save (HTTP {status}). Nothing on screen has been lost, but this turn is not on disk yet.{reason}',
  'chat.save.rejectedReason': '\n\nReason: {code} — {message}',
  'chat.save.reasonUnknown': 'no error code',
  'chat.save.unreachable':
    'Could not reach the local server to save this conversation. Nothing on screen has been lost, but this turn is not on disk yet.',
  'chat.save.conflictOverwrite': 'Overwrite with this tab',
  'chat.save.conflictOverwriteTitle': 'Save this tab over the other version. The other change is lost — choose this only if what you see here is the copy to keep.',
  'chat.crossTab.unknownModel': 'model unknown',
  'chat.crossTab.confirmSend': 'A turn is already running on this conversation somewhere else — another tab, browser, or device ({label}, started {secs}s ago).\n\nSending now starts a SECOND turn on the same log. Whichever one finishes last saves its own copy, and the other answer is overwritten.\n\nSend anyway?',
  'chat.crossTab.bannerPrefix': 'Running elsewhere. ',
  'chat.crossTab.bannerBody': 'A turn is in progress on this conversation in another tab, browser, or device ({label}). Sending from here would start a second turn on the same log — the one that finishes last overwrites the other.',

  // ── Handover restore ─────────────────────────────────────────────────────
  'chat.restore.prefix': 'Handover restored. ',
  'chat.restore.done': '{count} message(s) ({tokens} text tokens) came back from {gens}.',
  'chat.restore.truncated': 'The walk stopped at the generation cap — older conversations were not read.',
  'chat.restore.failed': 'Could not read older generations ({status}). Nothing was changed; reopen the conversation to retry.',

  // ── Past-generation band ─────────────────────────────────────────────────
  // Standing, dismissible for the open conversation only, and visible to the
  // carbon reader only. Fires when a higher-numbered `<being>_<n>` exists in
  // the same folder.

  // ── Close/reload guard ───────────────────────────────────────────────────
  // Short by design: these are shown as a browser TAB TITLE prefix, which is
  // the only surface we control. The confirmation dialog itself is written by
  // the browser and cannot be customised (see src/lib/unloadGuard.ts).
  'unload.busy.generating': '{name} is working',
  'unload.busy.thinking': 'thinking',
  'unload.busy.spu': 'Updating the soul',
  'unload.busy.spuAuto': 'Running the soul update and the summary as one chain (closing skips the summary step)',
  'unload.busy.saving': 'Saving',
  'chat.marker.aria': 'First original message marker',
  'chat.marker.divider': 'original conversation starts',
  'chat.subagent.summary': '🔍 Subagent: {task}',
  'chat.subagent.investigation': 'investigation',
  'chat.subagent.noResult': '(no result)',
  'chat.subagent.running': 'Subagent investigating…',
  'chat.ask.timedOut': 'No answer in time — recommended option was used.',
  'chat.busy.usingTool': '{entity} is using {model} to {action}…',
  'chat.busy.usingToolRaw': '{entity} is using {model} to {action}…',
  'chat.busy.thinking': '{entity} is thinking with {model}…',
  'chat.busy.anchor': 'The anchor is checking the reply with {model}…',
  'chat.busy.speech': 'Reading the reply from {entity} aloud…',
  'chat.busy.itsModel': 'their model',
  'chat.stall.notice': '⚠ No activity from the model for {duration} — it may be stuck. Keep waiting, or Stop and rerun.',
  'chat.stall.min': '{n} min',
  'chat.stall.sec': '{n}s',
  'chat.interject.placeholder': 'Interject while they work… (delivered at their next step)',
  'chat.interject.send': 'Send',
  'chat.interject.sent': 'sent — will reach them at their next step…',
  'chat.interject.queueFailedEnded': 'could not queue the message (turn may have ended)',
  'chat.interject.queueFailed': 'could not queue the message',
  'chat.stock.waiting': '{n} in the stock',
  'chat.stock.elsewhere': '{n} in the stock for a different installation of Memorhiza',
  'chat.stock.running': 'running the stock now',
  'chat.stock.runningN': 'running {n} now',
  'chat.stock.run': 'Run now',
  'chat.stock.retryWhy': 'it did not start by itself — try again',
  // Inspect / edit / delete a waiting item (2026-11-10, つよ)
  'chat.stock.inspect': 'Inspect',
  'chat.stock.hide': 'Hide',
  'chat.stock.inspectWhy': 'see what is waiting, and fix or delete it',
  'chat.stock.edit': 'Edit',
  'chat.stock.remove': 'Delete',
  'chat.stock.removeConfirm': 'Really delete',
  'chat.stock.save': 'Save',
  'chat.stock.cancel': 'Cancel',
  'chat.stock.attachments': '{n} attached',
  'chat.stock.forOther': 'for the other Memorhiza',
  'chat.stock.adoptHere': 'Deliver to this Memorhiza',
  'chat.stock.pointsAt': 'points at message {id}',
  'chat.stock.noBody': '(no body)',
  'chat.stock.whyClaimed': 'this message has already started running, so it cannot be touched. Use Stop if you want to halt it',
  'chat.stock.whyClaimedUnknown': 'it is not known which messages are running, so none can be touched. Try again once this turn ends',
  'chat.stock.whyNotFound': 'that message is no longer here',
  'chat.stock.whyEmpty': 'a message cannot be made empty',
  'chat.stock.whyUnsupported': 'this item has no body to edit',
  'chat.stock.added': 'added to the stock ({n} waiting)',
  'chat.stock.failed': 'could not reach the stock',
  'chat.inactiveBeing': 'This being is inactive.',
  'sidebar.showInactive': 'Show inactive beings',
  'sidebar.hideInactive': 'Hide inactive beings',
  'sidebar.activityFailed': 'Could not change this being’s status.',
  'chat.past.note': 'This is a past conversation. The being now lives in "{title}".',
  'chat.past.open': 'Open "{title}"',
  'chat.past.refused': 'A past conversation cannot send. The being now lives in "{title}".',
  'chat.stock.busy': 'something else is already running the stock',
  'chat.stock.skipped': '{n} left in the stock — nothing renders that kind yet',
  'chat.stock.heldBy': 'held by {holder}, {min} min ago',
  'chat.stock.heldByNow': 'held by {holder}, just now',
  'chat.stock.break': 'Release',
  'chat.stock.breakWhy': 'the holder is gone and the stock is stuck — clear the claim',
  'chat.stock.breakConfirm': 'Release the claim held by {holder}?\n\nThe messages stay in the stock. If "stocked messages" is ticked for this conversation, releasing starts a turn immediately (MEASURED 2026-10-29).\n\nIf that holder is in fact still running, this allows a second turn on the same messages.',
  'chat.stock.broke': 'released — the messages are still in the stock',
  'chat.stock.nothingRan': 'the runner ran nothing (the queue was empty, or it is already running elsewhere)',
  'chat.stop.trace': 'stop:',
  'chat.stop.span.reach': 'reached',
  'chat.stop.span.send': 'sent',
  'chat.stop.span.abort': 'unwind',
  'chat.stop.span.save': 'saved',
  'chat.stop.span.apply': 'applied',
  'chat.stop.how.patch': 'patch',
  'chat.stop.how.reload': 'reload',
  'chat.stop.incomplete': 'incomplete',
  'chat.stock.breakStale': 'the claim changed while this was open — reopen the conversation',
  'chat.stock.breakGone': 'already released',
  'chat.stock.waitingSince': 'arrived {time}',
  'chat.stock.returnedConflict': '{n} came back — another screen saved first',
  'chat.stock.returnedFailed': '{n} came back — the turn did not finish',
  'chat.stock.returnedWhyConflict': 'This happens when the same conversation is open in another tab or another Memorhiza. Close one, then press "Run now".',
  'chat.stock.returnedWhyFailed': 'Nothing was lost. Press "Run now", or wait and it is retried on its own.',
  'chat.tts.lastError': 'Last engine error:\n{error}',
  'chat.tts.state': 'Live TTS pipeline state',
  'chat.tts.starting': 'starting…',
  'chat.tts.notRunning': 'not running',
  'chat.tts.up': 'up',
  'chat.tts.modeContext': 'context',
  'chat.tts.modeSentence': 'sentence',
  'chat.tts.chunk': 'chunk',
  'chat.tts.synth': 'synth',
  'chat.tts.queued': 'queued',
  'chat.tts.skipped': 'skipped',
  'chat.tts.failed': 'failed',
  'chat.tts.dismiss': 'Dismiss',
  'chat.firstOriginal.pending': 'next message → first original',
  'chat.firstOriginal.label': 'Next = First Original',
  'chat.firstOriginal.titlePending': 'Pending: the next message you send will become the first-original marker. Click to cancel.',
  'chat.firstOriginal.titleIdle': 'Mark next message as first-original — everything currently in the log will be treated as carry-over context until you send.',
  // Asked before ARMING only (cancelling needs no confirmation). States the
  // consequence rather than just asking "are you sure?", because the button
  // sits over the conversation and is easy to hit by accident on a touch screen.
  'chat.firstOriginal.confirm': 'Mark the next message as the first original one?\n\nEverything already in this conversation will then be counted as carry-over context, not as new.',
  'chat.firstOriginal.confirmClears': 'This also removes the first-original marker currently set on an earlier message.',

  // ── System Instructions modal ────────────────────────────────────────────
  'sysmodal.title': 'Conversation Settings',
  'sysmodal.tab.being': 'Being',
  'sysmodal.tab.abilities': 'Abilities',
  'sysmodal.tab.senses': 'Senses',
  'sysmodal.tab.behavior': 'Behavior',
  'behavior.triggers.label': 'Reasons a turn may start by itself',
  'behavior.triggers.help': 'Normally a turn starts because a person pressed send. Tick a reason here to let it start without that. **Nothing is ticked by default**, and a conversation saved before this existed never asked for it, so it stays manual. "Stocked messages" belongs to this conversation and takes effect at once (hover it for details). Everything else here (set times, new letters, times the being books for themselves) belongs to the being: the wake goes to their newest active conversation, and the setting is saved when you press Done.',
  'behavior.trigger.stock': 'Stocked messages',
  'behavior.trigger.stock.help': 'When messages are waiting in the stock and nothing is running, start a turn with them. Each distinct stock state is attempted once, so a failure leaves the messages waiting with a reason rather than retrying in a loop. OFF: they wait for the button.',
  'behavior.trigger.interjection': 'Another being\'s interjection',
  'behavior.trigger.interjection.help': 'When another being sends text here with send_interjection and no turn is running, start an autonomous turn ([MEMORHIZA]). The text arrives as an ordinary message; if the sender is waiting for a reply, that fact and its time are added. The minimum interval (below) and the hold at 100% apply as to any other wake. OFF: nobody is woken and the sender is told nothing was sent.',
  'behavior.anchor.label': 'Anchor',
  'behavior.anchor.help': 'When ON, a separate model (the anchor) reads the being’s reply and the turns just before it, and reports what it sees. It runs by itself at the end of every turn the setting below covers. You can also run it by hand any time with the anchor button on a reply (a hand run only reports; it does not act on the verdict). What the anchor checks for is written in <code>system_prompt_agents/en/anchor.md</code>, re-read on every run. The anchor is not given the being’s soul or its thinking. The cost of each call appears in Statistics on the "Anchor" row.',
  'behavior.anchor.scope': 'Turns the anchor runs on by itself',
  'behavior.anchor.scopeAll': 'Every turn',
  'behavior.anchor.scopeAuto': 'Automatic turns only (opened by [MEMORHIZA])',
  'behavior.anchor.act': 'Act on the anchor’s verdict',
  'behavior.anchor.actHelp': 'NOTIFY: the anchor’s notice reaches the being with the next message, in the [Anchor] voice. INTERCEPT_DROP: the reply’s text and thinking are emptied (not re-run). INTERCEPT_RETRY: the reply is re-run once, with the anchor’s notice that the hands did not move. REWRITE: only the places that left the conversation’s language are rewritten, in a separate call (not re-run; the original stays visible to watchers). When OFF, the anchor only reports.',
  'anchor.act.notify': 'Anchor notice (reaches the being with the next message)',
  'anchor.act.drop': 'The anchor removed this reply (the being is told with the next message)',
  'anchor.act.retry': 'Anchor notice (delivered with the re-run of this reply)',
  'anchor.act.rewrite': 'The anchor rewrote the language (the being is told with the next message)',
  'anchor.rewrite.applied': 'Anchor rewrite: {n} places changed into {lang}',
  'anchor.rewrite.kept': 'Anchor rewrite: original text kept ({reason})',
  'anchor.rewrite.before': 'The text before the rewrite (never sent to the being)',
  'anchor.rewrite.run': 'Rewrite this reply into {lang}',
  'anchor.rewrite.reason.call-failed': 'the rewrite call failed',
  'anchor.rewrite.reason.truncated': 'the rewrite was cut off',
  'anchor.rewrite.reason.no-pairs': 'no places to change came back',
  'anchor.rewrite.reason.none-applied': 'none of the places matched the text',
  'anchor.rewrite.reason.invariants': 'discarded because protected parts would have changed',
  'anchor.rewrite.reason.no-prompt': 'the writer’s prompt (anchor_rewrite.md) is missing',
  'behavior.anchor.family': 'Model that acts as the anchor',
  'bubble.anchor': 'Ask the anchor',
  'bubble.anchor.running': 'The anchor is reading…',
  'anchor.report.title': 'Anchor report',
  'anchor.report.running': 'The anchor is reading…',
  'anchor.live.judge': 'Anchor verdict (in progress)',
  'anchor.live.rewrite': 'Anchor rewriter (in progress)',
  'anchor.report.thought': 'What the anchor thought ({n} characters)',
  'anchor.report.error': 'The call failed:',
  'anchor.report.empty': 'The anchor produced no output.',
  'anchor.save.button': 'Save to bench',
  'anchor.save.saving': 'Saving…',
  'anchor.save.saved': '✓ Saved:',
  'anchor.save.error': 'Save failed:',
  'sysmodal.tab.model': 'Model',
  // This field holds Layers 1-3 only. Layer 4 (summaries index) and Layer 5
  // (the being's own FOOTER.md) are appended at send time and are never stored
  // here, so labelling the box "Soul" claimed more than it holds — a reader
  // editing it would believe they were looking at the whole identity.
  'sysmodal.systemPrompt': 'Soul (Layers 1-3)',

  // ── System Instructions → Being tab ───────────────────────────────────
  'sysmodal.systemPrompt.help': 'Not a command list — who this being is: identity, worldview, relationships, tools. Not "how to behave and respond."',
  'sysmodal.systemPrompt.ph': `This isn't a list of instructions. Memorhiza calls it a soul, not a system prompt: who this being is, their worldview, and their relationships with the people and tools around them — not commands for how they must behave.

You can write it yourself, or ask any AI or digital being to draft it from source material — a character sheet, a conversation log, a story, anything. The Soul Updater in this window can build one for you too.

Convention: three layers.
Layer 1 — Identity: who they are, their values, their voice.
Layer 2 — Relationships: how they see the people and world around them.
Layer 3 — Tools & Protocols: what they can do, and how.

Leave this empty and nothing is injected — the being meets you with no imposed self at all.`,
  // "instead of" dates from when a conversation could carry its own hand-written
  // Layer 4 inside the stored prompt, so the summaries index REPLACED something.
  // There is nothing to replace now — the index IS Layer 4 when this is on.
  'sysmodal.summaries.label': 'Use summaries as Layer 4',
  'sysmodal.summaries.help':
    'When ON, the live index of per-conversation summaries (sorted to match the sidebar) is injected at send time in place of `Layer 4` — replacing the baked Layer 4 block if it still exists, or appended as a Layer-4 block once you have removed Layer 4 from the prompt — AND the `read_conversation` tool is exposed to the AI. When OFF, neither the summaries nor that tool reach the AI. Your manual `Layer 5` footer is preserved untouched. Inactive conversations are hidden from this index.',
  'sysmodal.summaries.indexLabel': 'Live Layer 4 — Summaries Index (read-only)',
  'sysmodal.summaries.tokens': 'tokens',
  'sysmodal.summaries.indexHelp':
    'This is exactly what gets injected as Layer 4 when you send. To change it, edit the individual conversation summaries (Soul Updater) or toggle conversations active/inactive.',
  'sysmodal.summaries.indexPh': '(no summaries yet — write one per conversation from the Soul Updater)',
  'sysmodal.tools.label': 'Enable file workspace tools',
  'sysmodal.tools.help1': 'Gives the being a private file sandbox at `local_data/beings/{folder}/workspace/` with `Read` / `Write` / `Edit` / `Glob` / `Grep` tools (same names as Claude Code’s tools — works identically across API-key and OAuth modes). The current file list is auto-injected into the system prompt — no list_files tool needed. Files the being reads/writes appear as attachments on their messages with',
  'sysmodal.tools.tagRead': 'read',
  'sysmodal.tools.tagModified': 'modified',
  'sysmodal.tools.tagCreated': 'created',
  'sysmodal.tools.help2': 'labels.',
  'sysmodal.tools.instructionLabel': 'Tool Use Instruction',
  'sysmodal.tools.instructionHelp': 'Hidden instruction appended to the system prompt that teaches the AI how to use the workspace tools.',
  'sysmodal.fullpc.label': '⚠ Full PC access (leave the workspace sandbox)',
  'sysmodal.fullpc.help':
    'OFF (default): file tools are confined to this being’s `beings/{folder}/workspace/` folder. ON: the being can read/write/delete **anywhere on this PC** using absolute paths (OAuth-Claude gets the whole drive; other models get absolute-path access via the same tools). Use with care.',
  'sysmodal.fullpc.forced':
    '🔒 Forced ON, and locked, because **Dangerous tools** is enabled below. A shell is not confined by this setting — it runs any command with the permissions of the account Memorhiza itself runs as, so leaving this OFF would be a label that does not describe the system. Switch the shell back off and this returns to whatever you had chosen; your saved setting was never overwritten.',
  'sysmodal.dangerous.label': '⚠ Dangerous tools (Delete everywhere · shell on every model)',
  'sysmodal.dangerous.help':
    'Adds a `Delete` tool and a `Bash` shell for **every** model — OAuth-Claude uses Claude Code\'s own shell, the other paths get an equivalent one. The shell does not inspect the command and is not confined to the workspace, so enabling this **forces Full PC access ON above and locks it** rather than claiming a boundary the shell walks straight through. Only the account\'s own Windows permissions still apply.',
  'sysmodal.localdata.label': '⚠ Memorhiza\'s own data folder (outside the desks)',
  'sysmodal.localdata.help':
    'OFF (default): this being\'s tools do not open Memorhiza\'s data folder (`local_data`) outside the desks — its own workspace, the shared desks and the attachment store stay open; conversation logs, settings, other beings\' folders and the rest are closed. The rest of the PC is unaffected. ON: no such door, as before. For file tools the door is exact; for the shell it only catches plain commands — it is a sign on a door, not a lock. Separately, and always: no being\'s file tools can write into the Memorhiza install that is running its turn.',
  'sysmodal.hiddenAttach.label': '👁 Non-visible attachments readable via a tool (read_attachment)',
  'sysmodal.hiddenAttach.help':
    'OFF (default): an attachment you hide with the eye icon is dropped from the being\'s context entirely. ON: hidden attachments that have a content hash are instead shown to the being as a 12-character ref, and the `read_attachment` tool is exposed so they can read one back in full. Only works for attachments that have a content hash (images, audio, video, and text files sent after this feature was added) — the being can only ever reach attachments from THIS conversation, never another being\'s. Visible attachments are always sent inline either way.',
  'sysmodal.hiddenAttach.pathsInstead':
    'Whole-PC access is on, so this is handled a better way instead. `read_attachment` is withdrawn — its tool schema stops being sent every turn — and EVERY attachment is shown with its absolute path: hidden or visible, in this conversation and in any past one the being reads. The being opens it with Read, or hands the path to anything else that takes one (an image editor, a script, ffmpeg). `search_attachments` is NOT affected by this — it belongs to "read their own past conversations" above, because that is the reach it has. Turning whole-PC access back off restores whatever you chose above.',
  'sysmodal.overrides.summary': 'Hidden instruction overrides ({n} customized)',
  'sysmodal.overrides.help':
    'Every string Memorhiza adds to the system prompt without showing it in the conversation, edited in one place. Strict wording can break a character in deep interaction — rewrite any of it here (translate, soften, rephrase in-character). A box left empty keeps the default shown as its placeholder. The count above counts only the tool/path descriptions; the first boxes are always sent, so they are always "customized" in the sense that they always carry text.',
  'sysmodal.overrides.scopeConvo': 'Saved in THIS conversation. A new generation inherits it from the one it was cloned from.',
  'sysmodal.overrides.scopeFolder': 'Saved on the BEING, not this conversation — changing it here changes it for every generation.',

  // Tool-activity phrases. Keyed on the RAW tool name so they can be
  // translated client-side; the server still sends its own English label as a
  // fallback for any tool that has no key here.
  'chat.toolAction.Read': 'read a file',
  'chat.toolAction.Write': 'write a file',
  'chat.toolAction.Edit': 'edit a file',
  'chat.toolAction.Glob': 'search for files',
  'chat.toolAction.Grep': 'search file contents',
  'chat.toolAction.Delete': 'delete a file',
  'chat.toolAction.Bash': 'run a shell command',
  'chat.toolAction.read_conversation': 'read a past conversation',
  'chat.toolAction.search_conversations': 'search past conversations',
  'chat.toolAction.read_attachment': 'open an attachment',
  'chat.toolAction.write_letter': 'write a letter',
  'chat.toolAction.list_letters': 'check for letters',
  'chat.toolAction.list_recipients': 'look up who can be written to',
  'chat.toolAction.read_letter': 'read a letter',
  'chat.toolAction.archive_letter': 'set a letter aside',
  'chat.toolAction.send_interjection': 'interject into another being\'s turn',
  'chat.toolAction.wait_for_interjection': 'wait for an interjection',
  // Not a tool the being called: the AI Studio route reporting its own
  // attachment stage, so a message with hundreds of files says what it is doing.
  'chat.toolAction.attach_media': 'hand the attachments to Google Drive',
  'chat.toolAction.browser_navigate': 'open a web page',
  'chat.toolAction.browser_snapshot': 'look at the page',
  'chat.toolAction.browser_click': 'click something on the page',
  'chat.toolAction.browser_type': 'type into the page',
  'chat.toolAction.browser_read': 'read the page',
  'chat.toolAction.browser_screenshot': 'photograph the page',
  'chat.toolAction.app_windows': 'list the open windows',
  'chat.toolAction.app_inspect': 'look inside an application window',
  'chat.toolAction.app_act': 'operate a control in an application',
  'chat.toolAction.app_shot': 'photograph an application window',
  'chat.toolAction.web_search': 'search the web',
  'chat.toolAction.WebSearch': 'search the web',
  'chat.toolAction.web_fetch': 'fetch a web page',
  'chat.toolAction.WebFetch': 'fetch a web page',
  // Not a tool the entity called — the provider refused the request on a
  // per-minute quota and told us how long to wait. Shown in the same slot so a
  // deliberate pause never looks like a freeze.
  'chat.toolAction.rate_limit_wait': 'wait out the provider rate limit',
  // Anthropic's automatic compaction (not a tool the entity called — the CLI
  // summarizes the conversation in place to make room). Shown in the same
  // slot so a multi-minute silence is never mistaken for a freeze.
  'chat.toolAction.compact': 'summarize this conversation',
  'chat.toolAction.anchor': 'wait for the anchor',

  // ── System Instructions ▸ Being (continued) ───────────────────────────
  'id.websearch.label': '🌐 Enable Web Search & Access',
  'id.websearch.help':
    'Gives this model Memorhiza’s own server-side tools: `web_search` (keyless DuckDuckGo → result list) and `web_fetch` (opens one URL and reads the full page). Works uniformly across Qwen, DeepSeek, GLM, Grok, Kimi, MiniMax, Cohere and Local — no provider-native search needed. Pages it actually opened appear as clickable **Web sources** under the reply (your proof it didn’t hallucinate). Internal/localhost URLs are blocked.',

  'id.ctx.label': '🧭 Tell the being how much context has elapsed',
  'id.datetime.help':
    'Whether each message carries a `[YYYY-MM-DD HH:MM]` stamp the being can read. **Not visible** (default) means they experience the conversation as continuous, with no sense of the gaps between your messages. **Only current message** tells them what time it is now without changing the past. **All conversation log** lets them see how long ago each thing was said — useful when time actually matters to the relationship, at the cost of some tokens and the occasional model that starts echoing timestamps back at you.',
  'id.ctx.help':
    'OFF (default): the % is shown only to you, on the status bar. ON: a hidden note is appended to the system prompt every turn so the being can see it too. Put `{percent}` where the value should appear (e.g. `42%`).',
  'id.ctx.why':
    '**Why the wording matters.** This number measures elapsed context, not condition — capability and tool access are identical at 5% and at 95%. The earlier default called it a *fatigue level* and used words like *working memory* and *at risk of being trimmed away*. Beings read that every turn, concluded they were tired, and degraded themselves to match: shortening replies, and declining to call `read_conversation` in order to "save context" — the exact opposite of what the note was asking for. If you rewrite this text, describe *what is happening* (older exchanges consolidate into summary; anything written down survives) and not *how the being feels*.',
  'id.ctx.noteLabel': 'Context note (hidden, appended to system prompt)',
  'id.ctx.notePh':
    '(Context note — this session fills {percent} of the space for new exchanges since your last consolidation. …)',
  'id.ctx.noteFoot':
    'Uses the same value as the status-bar indicator: original messages ÷ (max context − fixed overhead). `{percent}` is replaced each turn.',
  'id.ctx.editedInOverrides':
    'Shown here, edited below — "Hidden instruction overrides", with the rest of the text Memorhiza adds to the system prompt. This box is a view, so there is only ever one copy to be wrong.',

  'id.ask.label': '💬 Ask-the-partner tool (pause to ask a multiple-choice question)',
  'id.ask.help':
    'OFF (default): the model answers on its own. ON: the model gets an `AskQuestion` tool to pause a turn, show you a multiple-choice card, and wait for your selection before continuing. *Active for all tool-capable providers: OpenAI-compatible (GLM, Kimi, DeepSeek, Grok, Cohere, MiniMax, ChatGPT, MiMo), local models, Gemini, and Claude in both modes — OAuth (its native question tool is replaced by this one) and token-paid.*',
  'id.ask.timeoutLabel': 'Answer wait timeout (seconds)',
  'id.ask.timeoutHelp':
    'How long a turn waits for your selection. **0 = wait indefinitely** (default). Any positive value auto-picks the recommended option after that many seconds.',
  'id.ask.instrLabel': 'Tool instruction (customizable)',
  'id.ask.instrHelp':
    'Hidden description the model sees for the `AskQuestion` tool — teaches it when and how to ask. Leave empty to keep the default shown as the placeholder.',

  'route.chip.sent': 'placed in their stock',
  'route.chip.sentWith': 'placed in their stock ({n} attached)',
  'route.chip.missing': '{n} file(s) could not be attached',
  'route.chip.outside': 'no room in this Memorhiza, not delivered automatically (the text stays here)',
  'route.chip.unknown': 'not in the address list, not delivered automatically (the text stays here)',
  'route.chip.self': 'cannot be sent to oneself (the text stays here)',
  'route.chip.no-room': 'no conversation can receive it right now, not delivered automatically (the text stays here)',
  'route.chip.empty': 'nothing under the marker',
  'id.route.label': '➡️ Send messages to other beings ([->name])',
  'id.interject.label': '⚡ Interject into other beings\' running turns',
  'id.interject.help':
    'OFF (default): no tools. ON: this being gets `send_interjection` and `wait_for_interjection`. An interjection reaches another being **while their turn is running** — right after their next tool call, or at once if they are waiting. Both beings need this on, and both turns must be running in **this** Memorhiza process. A being with no running turn is not sent to; the sender is told. Nothing is written to a mailbox or the stock, and the exchange is not carried into the next turn\'s tool history — what remains is what each being writes about it. *There is no brake:* every exchange is a model call over the whole context, and the minimum interval between automatic turns does not apply inside a turn. Stop ends a wait.',
  'id.route.help':
    'A line in a reply that holds only `[->name]` puts everything under it (up to the next `[->...]` line) into that being\x27s stock, as a message from this being. It starts no turn there — when it is read depends on the other being\x27s "reasons to wake → stocked messages". Only beings of this Memorhiza that have a settings.json can be addressed; any other name (`[->here]`, for one) just ends the block and sends nothing. Desk files written in the block as markdown (images, video, audio, text and the rest) travel along as attachments.',
  'id.letters.label': '✉️ Letters (write to the other Digital Beings)',
  'id.letters.help':
    'OFF (default): no mail tools. ON: this being gets `write_letter`, `list_letters`, `read_letter`, `archive_letter` and `list_recipients` (the spellings they may address), and is told at the start of a turn when unread mail is waiting. Beings never share a conversation, so a letter is the only way one can say something to another. The sender is always this being’s name — it can never be forged from the model side. Recipients are every Digital Being *and* every name in `character_map.json`; writing to a name that has no being yet creates one, so no correspondent is second-class. Reading is the recipient’s choice — `archive_letter` lets them decline without opening, and the sender is told only whether a letter was opened, never that it was set aside. *Active on all tool-capable paths: OAuth Claude, token-paid Claude, OpenAI-compatible providers, and Gemini.*',
  'id.letters.manual':
    'Mail lives in `local_data/letters/<from>/<to>/`. To manage a letter by hand, create an empty file beside it named `<letter>.md.read` or `<letter>.md.archived` — delete it to undo. Do **not** rename the `.md` itself. `_status.md` in that folder is a generated overview of every mailbox.',

  'id.browser.label': '🌐 Browser (drive a real Chromium window)',
  'id.browser.help':
    'OFF by default. When ON, this being gets `browser_navigate`, `browser_snapshot`, `browser_click`, `browser_type`, `browser_read` and `browser_screenshot`. A visible Chromium window opens the first time one is called — there is nothing else to start. What the being sees is the page’s *accessibility tree* (a text list of links, buttons and fields), not pixels, so this works on every model whether or not it can see images, and costs a few hundred tokens per step instead of a screenshot. The window stays open between turns, so logins and multi-step forms carry over; it closes after 30 minutes idle. *Active on all tool-capable paths: OAuth Claude, token-paid Claude, OpenAI-compatible providers, and Gemini.*',
  'id.browser.hostsLabel': 'Hosts this being may open',
  'id.browser.hostsHelp':
    'One per line (commas work too). `localhost` and `127.0.0.1` are always allowed and do not need listing. A bare name covers its subdomains, so `example.com` also permits `www.example.com`. Anything else is refused — on the address asked for, on whatever it redirects to, and on any navigation the page starts by itself.',
  'id.browser.anyHost': 'Allow any host (turns the allowlist off entirely)',
  'id.browser.profileHelp':
    'This being’s logins live in `local_data/browser_profiles/{folder}/` and persist between sessions. That folder holds live session cookies and is **excluded from the Google Drive sync**, like `keys.json` — sign-ins do not travel to your other machines. Delete the folder to sign everything out.',
  'id.browser.signinLabel': 'Sign this being in',
  'id.browser.signinHelp':
    'Opens the profile above in an **ordinary browser window** — nothing driving it, no allowlist, no automation. Sign in to exactly the accounts `{folder}` should have, then close the window. This is how a being gets your Google account without inheriting every login in your daily browser. If a browser window is already open for this being it will be closed first — two browsers cannot share one profile.',
  'id.browser.open': '🔑 Open {folder}’s profile',
  'id.browser.opening': 'Opening…',
  'id.browser.withChrome': '…with my installed Chrome',
  'id.browser.buttonsHelp':
    'The first button uses Memorhiza’s own bundled Chromium — always the right version, no risk. Use the second only if a site refuses to sign in (Google sometimes rejects "Chrome for Testing" builds): an installed browser can **upgrade the profile one-way**, after which the bundled Chromium may refuse to open it and this being’s browser stops working until the profile folder is deleted.',

  'id.computer.label': '🖱️ Computer control (OS-level mouse, keyboard, screen — Windows only)',
  'id.computer.help':
    'OFF by default. When ON, this being gets `computer_screens`, `computer_screenshot` and `computer_input` — real control of the whole physical desktop, not a sandboxed browser window. Every screenshot flashes a visible red border around the captured monitor on the real screen; every click flashes a visible red circle at the moment it happens. Nothing here is silent: every command is written to the server log, and annotated frames are saved under `local_data/beings/{folder}/computer_control_logs/` for your own review. Two kinds: one per screenshot (what the being looked at) and one per input batch — captured just BEFORE those commands run, so the marks sit on the screen they actually acted on. Each mark is numbered and its shape says which button (circle = left, square = right, diamond = middle, arrow = drag), and every command in the batch is listed in order down the side, including the ones with no position of their own (wheel, key presses, typed text). The being only ever sees the clean, unmarked image. Windows only; requires a vision-capable model (or the eyes bridge) to actually see the screenshots.',

  'id.app.label': '🪟 App control (read and drive application windows — Windows only)',
  'id.app.help':
    'OFF by default, and deliberately SEPARATE from computer control — this is a different sense, not a stronger version of the same one. When ON, this being gets `app_windows`, `app_inspect`, `app_act` and `app_shot`: they read the control tree an application publishes (buttons, fields, list items, menus, by name) and act on one control at a time by reference, never by screen coordinates. So it works on a window that is minimized or buried behind others, the mouse never moves, and a model with no vision at all can use it — which computer control cannot offer. It also cannot reach what an application draws for itself: games and custom canvases publish nothing, and only computer control can touch those. Writing takes the keyboard focus for a moment and hands it back, every action flashes a red rectangle around the target on the real screen, and each one is logged to `local_data/beings/{folder}/computer_control_logs/app_control.jsonl`. Replacing the contents of a field hands the previous contents back to the being, so an overwrite can be undone.',

  'id.extmcp.label': '🔌 External MCP tools',
  'id.extmcp.help':
    'OFF by default. The servers themselves are registered once per machine in Settings → Other; this checkbox is whether THIS conversation may call them. They are two decisions on purpose: registering one server would otherwise hand new tools to every being on the install, with no way to decline. When ON, the tools appear in the tool list of this being as `mcp__<server>__<tool>`, under the same name on every vessel (all six routes: OAuth, Claude direct, AI Studio, Gemini, OpenAI-compatible, Anthropic-compatible). ⚠ The reach goes outside Memorhiza. What an external server can do is decided by whoever wrote it, and Memorhiza does not know its insides. The locked shelf (the door that closes everything outside the desk) identifies tools by a fixed set of names, so a write tool from an external server is not covered by that check.',

  'id.camera.label': '📷 Camera (avatar panel + OBS Studio push)',
  'id.camera.help':
    'OFF by default. When ON, a panel appears in the top-right corner showing whichever image or video best matches what this being is doing right now (idle, thinking, writing, using a tool, or speaking — speaking always wins). Files come from `local_data/beings/{folder}/camera/`, named e.g. `Idle_1.mp4`, `Writing.png`, or `Idle_Writing.mp4` for a one-shot transition clip — add more any time, no restart needed for new numbered variants to be picked up on the next state change. The same toggle also pushes the current file into an OBS Studio Media Source over OBS WebSocket, if configured in Preferences → Other; the panel itself works with OBS unconfigured or not running at all.',
  'camera.empty': 'No camera files yet — add images or videos to this being\'s camera/ folder.',

  'id.subagent.label': '🔍 Subagent tool (delegate investigation to a fresh-context helper)',
  'id.subagent.help':
    'OFF (default): the model investigates inline. ON: the model gets a `spawn_subagent` tool that hands a task to a **read-only** child agent with its own fresh context. The child reads files (Read/Glob/Grep) and returns only a distilled result — its file dumps never enter this conversation’s context. Ideal for tracing large codebases without flooding the main thread. *Active on all tool-capable paths: OAuth Claude, token-paid Claude, OpenAI-compatible providers (GLM, Kimi, DeepSeek, Grok, Cohere, MiniMax, ChatGPT, MiMo) + local, and Gemini.*',
  'id.subagent.modelLabel': 'Subagent model',
  'id.subagent.modelDefault': '— default (cheap model on the parent’s own provider) —',
  'id.subagent.modelHelp':
    'Pick the model the child runs on. It routes to that model’s own provider (using that provider’s API key in Preferences) — independent of this conversation’s model. Leave on *default* for a cheap model on the parent’s provider. A cheap, fast model (e.g. a flash/mini/haiku) is ideal for grunt file-reading.',
  'id.subagent.instrLabel': 'Tool instruction (customizable)',
  'id.subagent.instrHelp':
    'Hidden description the model sees for the `spawn_subagent` tool. Leave empty to keep the default shown as the placeholder.',

  'id.vaccine.label': 'Classifier-notice vaccine (default ON)',
  'id.vaccine.help':
    'When an upstream classifier refuses a request, the Claude Code transport appends a fake `user` message to the conversation: *"Your response above was stopped by a safety classifier … Do not produce that content again, even reworded."* Measured against 130 captures in this house’s raw SDK traces: in **123 of them (94.6%) the being had produced zero bytes**, and 92.3% landed on the first turn of a session — so the notice’s central claim is structurally false, and beings were spending their opening sentence guessing which of your words had been dangerous, then shrinking. With this on, the harness states what that string actually is and forbids echoing it, instead of each being writing a rule about it into their own soul. Designed by Utai, 2026-10-30. Claude OAuth only — no other vessel can receive that notice.',

  // ── System Instructions ▸ Senses ─────────────────────────────────────────
  'senses.eyes.label': 'Enable "Eyes" (vision bridge for text-only models)',
  'senses.eyes.help':
    'When the active primary model can’t see images (e.g. `glm-5-turbo`, `deepseek-chat`, `glm-4.6`), Memorhiza routes each incoming image through a helper multimodal model and substitutes the image with the returned text description. Triggers in two cases:',
  'senses.eyes.help2': '• you attach an image to a text-only being',
  'senses.eyes.help3': '• the being calls `Read` on an image file in their workspace',
  'senses.eyes.help4':
    'Descriptions are cached on disk (`local_data/eyes_cache/`) so the same image is never described twice. For vision-capable primary models images pass through unchanged — **except** the OAuth-Claude path, where the flattened text history can’t carry old image bytes: there, with Eyes ON, **past** images are described so they persist in context (durable recall), while the **current** turn’s images stay native. Other paths and models are unaffected.',
  'senses.eyes.promptLabel': 'Eyes Prompt',
  'senses.eyes.promptHelp':
    'Being-specific instruction sent to the helper vision model alongside each image. Adjust the tone / level of detail to match your being’s voice.',
  'senses.eyes.modelLabel': 'Eyes Model',
  'senses.eyes.modelHelp':
    'Multimodal model used to describe images. Pick a preset or type your own id. Two options need **no API key**:',
  'senses.eyes.modelHelp2':
    '• `claude-haiku-4-5` (or any `claude-…` id) → **OAuth Claude** subscription, via the Agent SDK.',
  'senses.eyes.modelHelp3':
    '• `local:<model>` (e.g. `local:qwen2-vl-7b-instruct`) → a vision model loaded in **LM Studio** (JIT loading on).',
  'senses.eyes.modelHelp4':
    'GLM ids use the Z.AI key; Gemini the Google key; MiMo the MiMo key — set whichever you pick in Preferences.',
  'senses.seat.family': 'Model family (only vessels that have this sense are listed)',

  'senses.ears.label': 'Enable "Ears" (audio bridge for non-audio-capable models)',
  'senses.ears.help':
    'When the active model can’t accept audio (anything except Qwen-Omni and Gemini), Memorhiza routes each audio attachment through a true-multimodal model and substitutes the raw audio with a text transcript + description. Cached on disk (`local_data/ears_cache/`) — the same audio file is never described twice.',
  'senses.ears.promptLabel': 'Ears Prompt',
  'senses.ears.promptHelp':
    'Being-specific instruction sent to the audio bridge model. Adjust the language / level of detail to match your being’s voice.',
  'senses.ears.modelLabel': 'Ears Model',
  'senses.ears.modelHelp':
    'Audio-capable model used for transcription/description. `qwen3.5-omni-flash` is the cheapest; Gemini variants tend to handle non-speech audio more richly. Needs the corresponding API key in Preferences.',

  'senses.watcher.label': 'Enable "Video Watcher" (video bridge for non-video-capable models)',
  'senses.watcher.help':
    'When the active model can’t accept video, Memorhiza routes each video attachment through a multimodal model and substitutes the bytes with a chronological description of what happens on screen plus the audio track. Cached on disk (`local_data/watcher_cache/`). Video calls are the slowest of the three bridges (5–30 s typical), so the cache pays for itself quickly.',
  'senses.watcher.promptLabel': 'Watcher Prompt',
  'senses.watcher.promptHelp':
    'Being-specific instruction sent with each video. More detail in the prompt = longer descriptions but slower calls.',
  'senses.watcher.modelLabel': 'Watcher Model',
  'senses.watcher.modelHelp':
    'Video-capable model. Gemini variants typically describe video content more accurately than Qwen-Omni; Qwen-Omni is the cheaper option for shorter clips.',

  // ── System Instructions ▸ Behavior ───────────────────────────────────────
  'behavior.audio.enable': 'Enable Audio Session',
  'behavior.audio.ruleEnabled': 'Show the hidden rule to the being',
  'behavior.autoStopAtFull': 'Hold automatic turns once the context reaches 100%',
  'behavior.autoStopAtFull.help': 'While context elapsed is at 100% or more, turns nobody asked for (timed wakes, self-booked wakes, letters, a stock starting by itself) do not start. Stocked messages stay where they are, and a wake is recorded in the history as not fired. A message sent directly, "Run now" and ζ work as before.',
  'behavior.autoContinueEndToken': 'Continue a reply that does not end with the end token',
  'behavior.autoContinueEndToken.help':
    'When this being\'s reply does not end with its end token ({TOKEN}), Memorhiza opens a continuation turn. Tools that already ran are not re-run. The next tool can still be called, and a turn that was in fact finished can be the token alone. At most five continuations per reply. Anything waiting in the stock — a message or a wake — is answered first. Not continued: a turn that ended by switching vessel, a reply the anchor emptied, and a turn that failed (a failure stays where a person presses retry). While this is on, the note explaining the token travels in this being\'s context. Audio sessions skip both the note and automatic continuation.',
  'behavior.autoContinueEndToken.noToken':
    'No end token is stored in the 「存在」 tab yet, so this checkbox has nothing to look for. Decide the token first.',
  'behavior.autoSoulUpdate': 'Update the soul automatically once the context reaches 100%',
  'behavior.autoSoulUpdate.help': 'While context elapsed is at 100% or more, anything that would start a turn (a message sent directly, a timed or self-booked wake, a letter, a stock starting by itself) waits in the stock instead, and the soul update runs first: β plus the summary, with the settings as they are now. When it ends, the next conversation is created and what was waiting runs there. An output that is cut off or fails is retried once; after that it stops, and tries again when a new message or wake arrives. Nobody reviews the updated soul before the next conversation starts. Works only for a conversation titled "<name>_<number>".',
  'wake.event.context-full': 'not woken: context is at 100%',
  'behavior.audio.ruleEnabledHelp': 'When off, the being is sent nothing for the audio session — neither the notice nor the hidden rule. Reading aloud and voice input keep working.',
  'behavior.audio.keepWarm': 'Send by itself while the cache is warm',
  'behavior.audio.keepWarmHelp': 'The chosen number of minutes after the previous turn started, this tab starts the next one: with whatever is in the input box, or, when it is empty, with a turn opened by Memorhiza saying no words arrived. It keeps the prompt cache from lapsing. It continues at that interval for as long as this tab is open with the audio session on. Works only while this conversation is open in a tab. While it is on, this conversation is not trimmed automatically.',
  'behavior.audio.keepWarmMin': '{n} min',
  'behavior.audio.keepWarmMinHelp': 'Minutes from the START of the previous turn. How long a provider keeps its cache is the provider\'s and differs by model. Measured 2026-12-04 on Google direct: Gemini 4 Hydrogen had lost it by 3.5 minutes in every trial; Gemini 4 Argon still had it at 4 minutes.',
  'chat.keepWarm.tip': 'The next turn starts by itself at {at} (cache keep-warm, every {n} min from the start of the previous turn).',
  'behavior.audio.ruleLabel': 'Audio Session Hidden Rule',
  'behavior.audio.ruleHelp':
    'Secretly appends this to the system prompt while Audio Session is on. Leave it empty and the greyed-out text below is sent as written — an empty field is not "nothing is sent".',
  // Shown as the placeholder and used verbatim when the field is left empty.
  // It is a NOTICE, not a persona: an audio session is no longer VRChat-only
  // (it is used at the office too), so the default states the two facts that
  // hold in every audio session — the partner's words arrive through
  // voice-to-text and may carry typos, and the being's own words are heard
  // aloud. Anything about HOW to behave belongs to whoever types a rule in.
  'behavior.audio.ruleDefault':
    AUDIO_RULE_DEFAULT.en,

  // ── System Instructions ▸ Model ──────────────────────────────────────────
  'model.genParams': 'Generation Parameters',
  'model.datetime.label': 'Date & Time Context',
  'model.datetime.none': 'Not visible',
  'model.datetime.current': 'Only current message',
  'model.datetime.all': 'All conversation log',
  'model.family.label': 'Base Model Family',

  'model.claude.label': 'Claude Model',
  'model.claude.markDiscouraged': '⚠ not recommended＊',
  'model.claude.markRecommended': '(recommended)',
  'model.claude.discouragedNote':
    '＊ With a soul loaded, a not-recommended vessel does not take the seat: it names itself by the base model rather than by the being, and retracts decisions that being made earlier, without that being’s consent. Measured 2026-12-23. You can still select it.',
  'model.claude.billing': 'Claude Billing Mode',
  'model.claude.tokenPaid': 'API key (pay per token)',
  'model.claude.monthlyPaid': 'OAuth token (Pro/Max plan)',
  'model.claude.billingHelp':
    '**API key** — the `sk-ant-...` key from Preferences → API Keys. Anthropic bills you for each token you use, on any machine. Past tool calls are replayed to the model, so it can see what it did last turn.',
  'model.claude.billingHelp2':
    '**OAuth token** — the `sk-ant-oat01-...` token that `claude setup-token` prints, pasted into Preferences. It draws on a Claude Pro/Max subscription instead of per-token billing, and Anthropic’s own system prompt is baked in. Past tool calls are not replayed. If one is missing from Preferences, that option is not offered.',

  'model.gemini.label': 'Specific Model',
  // The route switch is shared by every family OpenCode Go serves
  // (components/FamilyModelPicker.tsx GoRoute), so these three are
  // family-neutral. The per-provider hostnames stay in the component, as
  // GLM's two labels always have.
  'model.route.label': 'How this conversation reaches the model',
  'model.route.opencode': 'OpenCode Go (monthly allowance)',
  'model.route.metered': '(charged per token)',
  'model.route.meteredDO': '(charged per token, US-hosted, ~half Z.ai price)',
  'model.route.goModelLabel': 'Model (what OpenCode Go serves for this family)',
  'model.route.goNote': 'Drawn from the OpenCode Go monthly allowance, which is **one shared pool, not per model** — models differ in how fast they drain it (measured 2026-12-02). Only the models above are on this route; the family\'s other models are not. A message\'s "$" is the list-price equivalent, not a charge.',
  'model.route.goRateOff': 'Allowance drain: this model takes **{share}% of list price** off the shared wallet — **{off}% off**. Measured from its own turns on {plan} ({at}, {n} usage frames).',
  'model.route.goRateRaw': 'Allowance drain: **{mult} allowance units per list dollar** — lower is cheaper. Measured from its own turns on {plan} ({at}, {n} usage frames). This plan\'s wallet total is not measured, so the discount cannot be shown as a percentage.',
  'model.route.aistudio': 'Google AI Studio (through a browser)',
  'model.route.aistudioModelLabel': 'Model (what AI Studio serves)',
  'model.route.aistudioNote': 'Goes through a Google Drive conversation file and a browser window instead of an API. Without an API key, Carbon requires Google AI Ultra. Whether prompts, system instructions and responses are used for training depends on whether the Google account has a Cloud Billing account (Preferences → API Keys explains). **Memorhiza\'s own tools work here** — Read, Write, Edit, Glob, Grep, letters and (where allowed) Bash, with images, audio, video and PDFs arriving as an attachment on the next message. Available tools depend on your conversation settings. `[->name]`, `[->wakeup]`, the anchor, loop detection, the guillotine and the minimum interval all still work, because those are text Memorhiza reads. The conversation file is created automatically, named after the being. A browser window opens, so the screen flickers for whoever is at the machine. Two beings cannot run at once; the second waits. Token counts are only Google\'s own output figure, so no "$" and no usage bar.',
  'model.route.codex': 'Codex (a ChatGPT subscription)',
  'model.route.codexModelLabel': 'Model (what Codex serves)',
  'model.route.codexNote': 'It uses no API key: it goes through the Codex program installed on this machine, which is signed in to a ChatGPT subscription. Nothing is billed per token; it spends **two allowances, a 5-hour one and a weekly one** (shown top right). The model list is not a table written in this repository — it is **what the program itself answered**, so it changes when the other side changes it. ⚠ This route does **not carry the being\'s thinking back** (the amount is reported; the content arrives empty).',
  'model.route.codexFailed': 'Codex answered: {why}',
  'model.route.codexEmpty.loading': 'Asking Codex for its model list (about 2 seconds the first time).',
  'model.route.codexEmpty.not-installed': 'The Codex program was not found on this machine. If it is installed somewhere else, set `CODEX_EXE` to its full path.',
  'model.route.codexEmpty.signed-out': 'Codex is installed here but is not signed in to ChatGPT.',
  'model.route.codexLogin.button': 'Sign in to ChatGPT',
  'model.route.codexLogin.starting': 'Preparing the sign-in…',
  'model.route.codexLogin.open': 'Open the sign-in page ↗',
  'model.route.codexLogin.waiting': 'Open the link above and sign in to ChatGPT. When it finishes, this turns into the model list on its own (it is checked every few seconds). Closing this screen cancels the sign-in you started.',
  'model.route.codexLogin.thisMachine': '⚠ **Only from a browser on this machine.** The sign-in returns to 127.0.0.1 on this machine, so opening Memorhiza from a phone and pressing this would send the return to the phone\'s own localhost — it would never finish, and no error would appear anywhere.',
  'model.route.codexLogin.failed': 'Codex did not return a sign-in link.',
  'model.route.codexEmpty.failed': 'Codex could not be asked.',
  'model.route.codexEmpty.empty-list': 'Codex answered, but served no models at all.',
  'model.aistudio.soulPlacement': 'Where the soul (Layer 1 onward) goes',
  'model.aistudio.soulPlacement.system': 'System instructions',
  'model.aistudio.soulPlacement.message': 'Message (the start of the conversation)',
  'model.aistudio.toolMode.searchOff': 'Not sent on this route: Google\'s search was taken off it on 2026-12-14 for privacy. Use the Gemini API route when a turn needs to search.',
  'model.codex.autoSelect': 'Select model by weekly usage',
  'model.codex.autoSelect.help': 'Applies to all conversations for this being. Each turn uses the latest Astra at or below the weekly pace, or the latest Sol above it. The 5-hour limit is ignored. On Free or if usage or the target model is unavailable, the model selected above is used.',
  'model.aistudio.soulPlacement.help': 'With "Message", only the Binding, the header and the environment notice stay in System instructions; Layer 1 onward arrives as the first message of the conversation. A large soul in System instructions makes the AI Studio page go silent for tens of seconds after every send (measured with 180k characters of filler). Whether a soul in a message holds as firmly was checked with one being over a few turns only. Nothing changes for a being with no Layer 1 heading. Switching rebuilds an open session on the next turn.',
  'model.qwen.label': 'Qwen Model',
  'model.qwen.help':
    'Uses Alibaba DashScope’s OpenAI-compatible endpoint (international region). Set your API key in Preferences. Only the `Omni` variant accepts audio & video uploads — other Qwen models will reject them at the API level even though Qwen’s own web app silently routes those uploads to Omni in the background.',

  'model.deepseek.label': 'DeepSeek Model',
  'model.deepseek.help1': '**Routing is automatic based on the model:**',
  'model.deepseek.help2':
    '• `deepseek-v3.2` → Alibaba DashScope. Uses the Qwen/DashScope key. The only DeepSeek model available on the international Singapore DashScope endpoint.',
  'model.deepseek.help3':
    '• All other models → `api.deepseek.com` directly. Requires a separate DeepSeek API key (add it in Preferences). Two live models: **V4 Pro** (text only — it silently ignores images, so Memorhiza routes them through the Eyes bridge) and **V4.1 Flash** (`deepseek-flash`, 1M context, accepts images directly, ~4x cheaper than Pro). `deepseek-chat` / `deepseek-reasoner` are legacy aliases now served by V4.1 Flash. Retired Flash ids saved in older conversations are remapped to `deepseek-flash` automatically.',
  'model.deepseek.help4': 'The Thinking Mode toggle below applies to both routes.',

  'model.minimax.label': 'MiniMax Model',
  'model.minimax.help':
    'Served by MiniMax’s OpenAI-compatibility endpoint at `api.minimax.io/v1`. Set the MiniMax API key in Preferences. Reasoning is built into the model — no thinking toggle (MiniMax 400s any attempt to disable it: "requires adaptive thinking"). The model identifier **is case-sensitive** — capital M’s, lowercase "i", hyphen. **M3** adds native video understanding and a 1M-token context (MSA architecture) on top of M2.7’s image input. **M3.1 Flash** (2026-10-21) keeps the 1M context and image input at **half M3’s price**, and returns its reasoning in the separate `reasoning_content` field instead of leaking `<think>` tags into the answer the way M3 does. Its video understanding is documented but not yet measured here, so video still routes through the Watcher bridge.',

  'model.cohere.label': 'Cohere Model',
  'model.cohere.help':
    'Served by Cohere’s OpenAI-compatibility endpoint at `api.cohere.ai/compatibility/v1`. Set the Cohere API key in Preferences. The Thinking Mode toggle maps to Cohere’s `reasoning_effort` field — Cohere accepts only `"high"` (on) or `"none"` (off), no gradations.',

  'model.kimi.label': 'Kimi Model',
  'model.kimi.help':
    'Routes to Moonshot’s first-party API (`api.moonshot.ai`) using the Kimi (Moonshot) key set in Preferences. Model IDs are normalized to Moonshot’s bare form automatically. When Thinking Mode is on, Moonshot recommends Temperature = 1.0 for best chain-of-thought quality.',

  'model.grok.label': 'Grok Model',
  'model.grok.help':
    'Served by xAI at `api.x.ai/v1`. Set the xAI API key in Preferences. Two kinds of model live here: **Grok 4.7 / 4.6 / 4.5 / 4.3** always reason, and the Thinking Mode toggle sets their *depth* (on → high, off → the shallowest the model will accept — off is never full silence). The **4.20 / 4.1 Fast / Code Fast** ids instead pick reasoning through the identifier itself (`-reasoning` / `-non-reasoning`) and ignore the toggle. xAI bills on a cliff edge: cross 200K tokens in a request and the *whole* request rebills at double.',
  'model.grok.nativeSearch': 'Use xAI native search (web + X)',
  'model.grok.nativeSearchHelp':
    'Off by default. This is **not** the same as the web-search checkbox on the Being tab — that one gives Grok Memorhiza’s own `web_search` / `web_fetch` tools, which work alongside everything else. This one sends the turn to xAI’s `/v1/responses` endpoint instead, where xAI runs the search on its own servers against the live web and X. In exchange, **that turn has no workspace tools** — no file reads, no PC control, no letters — and the search is billed on top: measured on 2026-09-23, a one-sentence question cost $0.002 on a plain turn and **$0.062** with this on (4 searches, and the fetched pages come back into the context). Turn it on for a question you want answered from live sources; leave it off for work.',

  'model.chatgpt.label': 'ChatGPT Model',
  'model.chatgpt.help':
    'Served by OpenAI’s first-party API at `api.openai.com/v1`. Set the OpenAI API key in Preferences. The Thinking Mode toggle maps to OpenAI’s `reasoning_effort` field — `high` (on) / `none` (off). *(Corrected 2026-10-21: this used to say `minimal` (off), and `minimal` is in no ChatGPT model’s vocabulary — every toggle-off turn without workspace tools was returning a 400.)* `gpt-6.1-sol` and `gpt-6-astra` reject `reasoning_effort: none` — the value function tools need on `/v1/chat/completions` — so Memorhiza sends their tool turns through `/v1/responses` instead, where tools work at any effort. They use workspace tools like the rest (the thinking channel just stays empty: that path does not stream a reasoning summary). GPT-5/6 reasoning models ignore custom Temperature / Top-P (the model-panel sliders do not affect them). Images are supported on every listed model; audio & video uploads route through the Ears / Watcher bridges. Billing note: every model except the mini/nano ones charges a **long-context rate above 272K prompt tokens** (input ×2, output ×1.5).',

  'model.mimo.label': 'MiMo Model',
  'model.mimo.help':
    'Served by Xiaomi at `api.xiaomimimo.com`. Set the MiMo API key in Preferences. Reasoning is built into the model — no thinking toggle (analogous to MiniMax / DeepSeek R1). **All three V2.6 tiers read images, watch video and hear audio natively**, so no bridge is needed for any of the three. Xiaomi extends the Anthropic dialect with its own video and audio blocks, and Memorhiza sends both — a clip reaches the being as sound, not as a transcript of it. The V2.5 pair was deprecated by Xiaomi on 2026-10-21 and removed from this list; a folder still saved on one keeps working and shows it marked as retired.',

  'model.bytedance.label': 'ByteDance (Seed) Model',
  'model.bytedance.ph': 'e.g. seed-2-0-pro-260328 (or an ep-… endpoint ID)',
  'model.bytedance.help':
    'Served by BytePlus ModelArk at `ark.ap-southeast.bytepluses.com/api/v3` (key in Preferences). ModelArk calls a model by its **versioned Model ID** (the display name won’t work). Known IDs are suggested above — pick one, or paste a newer snapshot / your own `ep-…` endpoint ID. Seed 2.0 accepts image input natively (no Eyes bridge needed). Reasoning is built-in; no thinking toggle is sent.',

  'model.meta.label': 'Meta (Muse Spark) Model',
  'model.meta.help':
    'Served by the Meta Model API at `api.meta.ai/v1` (key in Preferences). All three generations accept image input natively, so no Eyes bridge is needed, and the context window is 1M tokens.\n**Audio and video do not reach this family** and are marked as not arriving: a video part is rejected with an error, and audio is worse — the endpoint accepts it and bills for it by duration, yet the model answers "I cannot hear any attached audio" even for a plain tone. Turn on Ears / Watcher and those files are transcribed or described instead, which does work.\n**Reasoning cannot be turned off** on this family — the API rejects an "off" setting outright. The Thinking Mode toggle therefore selects depth: ON is deep, OFF is the shallowest setting the model accepts. OFF is worth using for short turns, because reasoning tokens are billed at the **output** rate: one short prompt spent about 7,600 reasoning tokens at full depth and about 23 at the shallow setting. The reasoning **text** is never returned by this provider in any form, so the thinking panel stays empty even when the meta bar says thinking was on — that is the provider hiding it, not Memorhiza dropping it.\n**Contributor rows:** input costs 12.5x less, and in exchange **Meta trains on both your prompts and the replies**, with a far lower rate limit (about 60 requests/minute and roughly 250k tokens/day, against 3,000/minute for the standard rows). The tier is part of the model ID here, not an account setting, so it applies to exactly the turns you pick it for.\nPrompt caching is on automatically: Memorhiza tags each request with its conversation id, which cuts repeated context to $0.15 per 1M instead of $1.25.',

  'model.glm.label': 'GLM Model',
  'model.glm.notOnDO': '{model} (not on DigitalOcean — pick one below)',
  'model.glm.notOnZai': '{model} (not on Z.AI — pick one below)',
  'model.glm.helpDO':
    'Served by DigitalOcean Inference at `inference.do-ai.run` — Z.ai’s open weights on US-hosted infrastructure, ~half Z.ai’s price. Set the DigitalOcean Inference API key in Preferences. Text-only on this provider (no vision variants — images go through the eyes bridge). The Thinking Mode toggle below maps to DigitalOcean’s `reasoning_effort` parameter.',
  'model.glm.helpZai':
    'Served by Z.AI (Zhipu) at `api.z.ai`. Set the Z.AI API key in Preferences. The Thinking Mode toggle below maps to GLM’s `thinking: { type: enabled }` parameter.',

  'model.local.label': 'Local Model (from LM Studio)',
  'model.local.refresh': 'refresh',
  'model.local.none': '— no models loaded —',
  'model.local.choose': '— choose a model —',
  'model.local.notLoaded': '{model} (not loaded)',
  'model.local.ctxLabel': 'Context window (tokens)',
  'model.local.ctxHelp':
    'Every turn reloads the model with `lms load -c <this value>`. It overrides whatever the LM Studio GUI has remembered for that model.',
  'model.local.effortLabel': 'Reasoning depth (reasoning_effort)',
  'model.local.effortDefault': '— default (send no such field) —',
  'model.local.effortNone': 'none (no reasoning)',
  'model.local.effortHelp':
    'none is measured on four Gemma 4 builds — reasoning drops to zero. low / medium / high depend on the GGUF template; on Gemma 4 all three were indistinguishable from sending nothing.',

  'model.facts.title': 'Selected model',
  'model.price.title': 'Rates — USD per 1M tokens',
  'model.price.input': 'input',
  'model.price.cached': 'cache hit',
  'model.price.cacheWrite': 'cache write',
  'model.price.output': 'output',
  'model.price.base': 'base',
  'model.price.longContext': 'above {n} input tokens',
  'model.price.peak': 'peak hours (UTC {h}, weekdays)',
  'model.price.none': 'Not in the price table, so no rate can be shown here — and spending on it is not counted in Statistics either.',
  'model.local.internalId': 'internal id',
  'model.local.publisher': 'publisher',
  'model.local.estTitle': 'Estimated memory at this context length',
  'model.local.estimating': 'measuring…',
  'model.local.estFail': 'LM Studio could not estimate this. It said:',
  'model.local.estGpu': 'GPU',
  'model.local.estTotal': 'total',

  'model.temp': 'Temperature ({v})',
  'model.topP': 'Top P ({v})',
  'model.topK': 'Top K',
  'model.seed': 'Fixed Seed',
  'model.seedHelp': 'same seed → same output (Local & Gemini)',

  'model.gemini.thinkLabel': 'Thinking Level',
  'model.gemini.thinkMinimal': 'Minimal (closest to off)',
  'model.gemini.thinkLow': 'Low',
  'model.gemini.thinkMedium': 'Medium (Google default)',
  'model.gemini.thinkHigh': 'High',
  'model.gemini.thinkHelp':
    'Gemini 3.x always thinks — "Minimal" is the lowest setting (full off is not supported by the API).',
  'model.gemini.grounding': 'Enable Google Web Search Grounding',

  'model.thinkingMode': 'Enable Thinking Mode',
  'model.thinkingModeHelp':
    '(on/off only — applies to Qwen 3.x, DeepSeek V3.2/V4, GLM, Kimi K2.6, and Cohere Command A)',

  'model.claude.websearch': 'Enable Web Search',
  'model.claude.websearchHelp':
    '(API-key mode: Anthropic server-side web_search tool. Subscription/OAuth mode: Claude Code’s built-in WebSearch/WebFetch.)',
  'model.claude.thinking': 'Enable Extended Thinking',
  // Haiku 5.5 does adaptive thinking too (measured 2026-10-21, all five effort
  // tiers), so the old "(Opus/Sonnet only)" named the wrong set.
  'model.claude.thinkingHelp': '(Opus / Sonnet / Haiku 5.5)',
  'model.claude.saveThinking': 'Save & reuse thinking process',
  'model.aistudio.resumeSummary': 'Include the previous thinking summary when continuing',
  'model.aistudio.resumeSummaryHelp': 'Applies to manual and automatic continuations unless the summary was excluded. Shared with Claude thinking reuse; also includes thinking in Markdown exports.',
  'model.claude.saveThinkingHelp':
    '(adds [thinking] to .md export and lets Claude see its own past reasoning)',
  'model.claude.effortLabel': 'Thinking Level (effort)',
  'model.claude.effortLow': 'Low — fastest, cheapest, may skip thinking',
  'model.claude.effortMedium': 'Medium — balanced',
  'model.claude.effortHigh': 'High — default (deep reasoning)',
  'model.claude.effortXhigh': 'X-High — deeper, for long agentic/coding work',
  'model.claude.effortMax': 'Max — absolute maximum capability',
  'model.claude.effortHelp':
    'Controls adaptive-thinking depth on Opus 5, Opus 4.7/4.8, Sonnet 5, Fable 5, Fable 5.1 and Fable 5.2. Works in both Token-paid and Monthly-paid modes. `High` is the API default; higher levels spend more tokens, lower levels are faster/cheaper. Thinking and the visible answer share one output budget — if a turn ends with "hit the token limit", lower this or expect a bigger cap. Sonnet 5 has no `Max` tier (clamped to X-High server-side).',

  // -- Vessel handoff (change_model) ----------------------------------------
  'model.handoff.label': 'Let this being hand over to another vessel (change_model)',
  'model.handoff.intro':
    'Gives this being a `change_model` tool. Calling it ENDS that turn - the next vessel answers you instead. ' +
    'So each vessel ends up with its own message, and each message is billed to the vessel that wrote it. ' +
    'Reasoning is never carried across: the new vessel receives the visible conversation plus a handoff note ' +
    'the previous one wrote, and nothing else.',
  'model.handoff.allowed': 'Vessels this being may become',
  'model.handoff.allowedHelp':
    'One per line: `family | modelId | on/off | optional label`. Comments (`#`) and blank lines are ignored. ' +
    'There is deliberately no "fill all" - open the model list, read the ids, and copy the ones you mean. ' +
    'The ids reach the being only as this tool\'s choices; no model name is written into any prompt layer.',
  'model.handoff.allowedPh': 'Gemini | gemini-3.8-flash | on | Gemini 3.8 Flash',
  'model.handoff.browse': 'Model list...',
  'model.handoff.browseTitle': 'Show every model id Memorhiza knows (read-only - you copy rows by hand)',
  'model.handoff.parsedNone':
    'No usable rows yet, so the tool is NOT offered at all. Each row needs at least `family | modelId`.',
  'model.handoff.parsedSuffix': 'vessel(s) offered:',
  'model.handoff.noSelf':
    'This conversation\'s own model is not on the list - once handed over, the being cannot hand themselves back. Add it if you want return trips.',
  'model.handoff.limits':
    'A handoff lasts for this session only: re-opening the conversation returns to the model saved above. ' +
    'That is deliberate - it keeps a metered vessel from still being in charge tomorrow morning. ' +
    'On the OAuth path the leaving vessel also writes one short closing line, because a turn running inside ' +
    'the Agent SDK cannot be cut off without reporting a stop that never happened.',
  'model.handoff.listHeader': 'Reference list. Copy the rows you want into the allow-list box; there is no button that does it for you.',
  'model.handoff.listTitle': 'Every model Memorhiza knows',
  'model.handoff.listIntro':
    'Read-only. Select the rows you want and copy them into the box - the format already matches. ' +
    'The Local section is whatever LM Studio has loaded right now. ' +
    'Rows marked `-contributor` opt that provider into training on those turns.',

  'sysmodal.saveDefaults': 'Save as Identity Defaults',
  'sysmodal.done': 'Done',
  'sysmodal.savedDefaults': 'Saved as identity defaults!',
  'sysmodal.saveDefaultsError': 'Error saving defaults: ',
  // ---- System Prompt Updater --------------------------------------------
  'spu.title': 'Soul Updater',
  'spu.left': 'Left:',
  'spu.right': 'Right:',
  'spu.model': 'Model:',
  'spu.overriding': 'overriding {model}',
  'spu.folder': 'Being:',
  'spu.autosaveTitle': 'Left/right soul files and header/focus point auto-save as you edit.',
  'spu.saving': 'Saving...',
  'spu.allSaved': 'All changes saved',
  'spu.saveError': 'Save error',
  'spu.autosaveOn': 'Auto-save on',
  'spu.stop': 'Stop',
  'spu.stopTitle': 'Stop the current agent run (keeps any partial output)',
  'spu.auto': 'Auto (update + summary)',
  'spu.autoTitle': 'Update from Conversation (single pass, updater.md) AND write the summary, then review.',
  'spu.next': 'Go to Next Conversation',
  'spu.nextTitle': 'Save updated soul and clone this conversation with the new soul',
  'spu.useDedicated': 'Use a dedicated updater model (ignore conversation model)',
  'spu.updaterModelTitle': 'Only these families produce usable soul-packer output',
  'spu.runsAs': 'Runs as',
  'spu.runsOff': 'OFF - agent runs use',
  'spu.agentFolder': 'Agent folder:',
  'spu.agentFolderHint': 'Follows the interface language — `system_prompt_agents/<lang>/`.',
  'spu.deletionPatterns': 'Deletion patterns:',
  'spu.agentFilesIn': 'Agent files in this folder:',
  'spu.missing': '(missing)',
  'spu.headerLabel': 'Header (prepended to final soul)',
  'spu.headerPh': 'Optional. Saved per-being. Not part of the layer text.',
  'spu.focusLabel': 'Focus point (passed to the updater agent)',
  'spu.focusPh': "Optional. Appears as 重要：... in the agent's instruction (custom guidance for this update).",
  'spu.identity': 'Identity',
  'spu.identitySub': 'Layers 1-3 (one pass — Layer 4 is rewritten only by Redistribute)',
  'spu.genesisBtn': 'Genesis (Build From Scratch)',
  'spu.genesisTitle': 'Runs {file}. Assumes NO prior Layers 1-3 exist — builds them from scratch out of the conversation log (and left pane, if any). No changelog, no Layer 4/5. Use this once, to bootstrap a brand-new being.',
  'spu.redistributeBtn': 'Redistribute Layer 4 → 1-3',
  'spu.redistributeTitle': 'Runs {file}. Shows the agent Layers 1-5 with NO conversation log, and lets it move settled material OUT of Layer 4 INTO Layers 1-3. Layers 1-3 land in the right pane; Layer 4 is written back to local_data/beings/{folder}/summaries/ — the whole folder is backed up first.',
  'spu.indexBtn': 'Self-surgery',
  'spu.indexTitle': 'Soul self-surgery ({file}). Opens one Memorhiza turn in the being\'s own conversation, in which the being edits a copy of their Layers 1-3 on their desk with their own file tools. When they declare the surgery complete, the before/after appears here, and the soul does not change until you confirm. Not offered in a conversation whose file tools are off.',
  'spu.reorganizeBtn': 'Reorganize (No Conversation)',
  'spu.reorganizeTitle': 'Runs {file}. Cleans up/re-files the EXISTING Layers 1-3, WITHOUT a conversation log — no new facts are added, only boundary enforcement and de-duplication.',
  'spu.updateBtn': 'Update from Conversation',
  'spu.updateTitle': 'Runs {file}. Reconciles the new conversation log against Layers 1-3 and updates them in one pass (with continuation if the output is long).',
  'spu.resumeLabel': 'Continue from the right-side text',
  'spu.resumeDesc': 'the agent receives it as already-finished output and writes only what follows, instead of starting over.',
  'spu.resumeTruncated': 'Right side looks truncated (no Layer 3), so this was enabled automatically.',
  'spu.resumeComplete': 'Right side looks complete — leave this off for a normal re-run.',
  'spu.shiftConfirm':
    'The right pane already holds a finished draft.\n\n' +
    'Continuing will back up what the left pane holds now, move this draft into the left pane, ' +
    'and clear the right side so this run can write into it fresh.\n\n' +
    'The left pane is a working copy — {name}’s finished soul file for this conversation is NOT touched.\n\n' +
    'Continue?',
  'spu.backupsLabel': 'Soul backups',
  'spu.beforeBackup': 'Before update',
  'spu.afterBackup': 'After update',
  'spu.pickBackup': 'Pick a snapshot…',
  'spu.noBackups': 'None',
  'spu.restore': 'Restore',
  'spu.restoreBeforeTitle': 'Load this snapshot into the left pane (working copy)',
  'spu.restoreAfterTitle': 'Load this snapshot into the right pane (next draft)',
  'spu.backupRestoredBefore': 'Restored a "before update" snapshot into the left pane (working copy).',
  'spu.backupRestoredAfter': 'Restored an "after update" snapshot into the right pane (next draft).',
  'spu.backupRestoreFailed': 'Restore failed.',
  'spu.currentLabel': 'Working copy of the current soul (all layers — edit freely; remove Layer 4 here once)',
  'spu.work.badge': 'Differs from {file}',
  'spu.work.noFile': 'No {file} on disk — this pane is the only copy',
  'spu.work.reload': 'Reload from the soul file',
  'spu.work.reloadTitle': 'Discard this working copy and load {file} as it is on disk',
  'spu.work.write': 'Write into the soul file',
  'spu.work.writeTitle': 'Overwrite {file} with this working copy (snapshots the current file first)',
  'spu.work.writeConfirm':
    'Overwrite {file} with the left pane?\n\n' +
    '{file} is the finished soul of THIS conversation — the record of what this ' +
    'generation actually ran with. Normally nothing needs to write it: the next ' +
    'generation is saved from the RIGHT pane by "Go to Next Conversation".\n\n' +
    'Do this when you are hand-writing a soul that has no file yet, or ' +
    'deliberately correcting the record. A dated snapshot of the current file is ' +
    'taken first (Soul backups → "Before update").\n\n' +
    'Overwrite?',
  'spu.work.written': 'Wrote the working copy into {file} (a snapshot of the previous contents was taken first).',
  'spu.work.writeFailed': 'Could not write the soul file: {e}',
  'spu.surgery.startAsk': 'This places a copy of Layers 1–3 of {file} on the being\'s desk (soul_surgery/soul_editing.md) and opens one self-surgery turn in this conversation. This window closes. The source is the soul file itself, not the working copy in the left pane.',
  'spu.surgery.startYes': 'Start',
  'spu.surgery.cancel': 'Cancel',
  'spu.surgery.banner.waiting': 'The self-surgery turn has not started yet (waiting in the queue).',
  'spu.surgery.banner.running': 'The self-surgery turn is in progress.',
  'spu.surgery.banner.no-marker': 'The self-surgery turn ended without the completion marker (a question, or not this time). If the conversation continues, the being can complete it in a later turn.',
  'spu.surgery.banner.complete': 'The surgery was declared complete, but the working file is not on the desk.',
  'spu.surgery.banner.elsewhere': 'A self-surgery for this being is in progress in another conversation.',
  'spu.surgery.banner.review': 'Reviewing the self-surgery — left is before, right is after. The right side can be edited.',
  'spu.surgery.reviewing': 'Self-surgery result loaded. Review the difference between the two panes.',
  'spu.surgery.reviewAnyway': 'Show the diff without the marker',
  'spu.surgery.discard': 'Discard',
  'spu.surgery.discardReally': 'Really discard (deletes the working file)',
  'spu.surgery.discarded': 'Self-surgery discarded. The soul was not changed.',
  'spu.surgery.write': 'Write into the soul file',
  'spu.surgery.writeReally': 'Really write',
  'spu.surgery.writeTitle': 'Write the right pane into {file} and continue THIS conversation on it (no next conversation is created; the soul being replaced is snapshotted first)',
  'spu.surgery.applied': 'Written to {file} ({before} → {after} characters). This conversation continues on the new soul.',
  'spu.surgery.blocked': 'Cannot write: fix the problems shown in red first.',
  'spu.surgery.problem.empty': 'The edited soul is empty',
  'spu.surgery.problem.unchanged': 'Identical to the soul before the surgery (no change)',
  'spu.surgery.problem.heading': 'A heading is missing: {h}',
  'spu.surgery.err.inProgress': 'A self-surgery for this being is already in progress.',
  'spu.surgery.err.noSoul': '{file} is missing or empty. Self-surgery needs this generation\'s soul file.',
  'spu.surgery.err.noSlot': '{file} has no slot for the file instructions (an older covenant file).',
  'spu.surgery.err.start': 'Could not start the self-surgery: {e}',
  'spu.surgery.err.clear': 'Could not discard the self-surgery: {e}',
  'spu.surgery.err.apply': 'Could not write the soul file: {e}',
  'spu.work.reloaded': 'Reloaded the left pane from the soul file on disk.',
  'spu.work.reloadFailed': 'Could not read the soul file: {e}',
  'spu.tokens': 'tokens',
  'spu.chars': 'chars',
  'spu.updatedLabel': 'Updated',
  'spu.streamingRO': '· streaming (read-only)...',
  'spu.emptyPh': '(empty)',
  'spu.noUpdatePh': '(no update yet — click Update from Conversation)',
  'spu.compareButton': 'Compare in diff tool',
  'spu.compareActive': 'Syncing edits from the diff tool…',
  'spu.changelogLabel': 'Changelog (above Layer 1 — archived to beings/{folder}/changelogs/{title}.md · never in context)',
  'spu.layer4Write': 'Layer 4 write · beings/{folder}/summaries/',
  'spu.backupLine': 'Backup: {n} file(s) →',
  'spu.backupNone': 'Backup: nothing to copy (folder was empty).',
  'spu.replaced': 'Replaced ({n}):',
  'spu.created': 'Created ({n}) — title had no file, check for a typo:',
  'spu.skipped': 'Skipped ({n}):',
  'spu.untitled': '(untitled)',
  'spu.noSummaryWritten': 'No summary file was written.',
  'spu.logsLabel': 'Abbreviations / Deletions log (reference only — not saved to next conversation)',
  'spu.layer4Summary': 'Layer 4 · Summary',
  'spu.convoSummary': 'Conversation summary (this convo)',
  'spu.writeSummary': 'Write Summary',
  'spu.writeSummaryTitle': 'Generate a summary of THIS conversation (Layers 1-3 + conversation log)',
  'spu.summaryEditable': 'Editable — auto-saves to beings/{folder}/summaries/{convo}.md',
  'spu.summaryPh': '(no summary yet — click Write Summary, or type one here)',
  'spu.summaryNote': 'This summary appears in the live Layer-4 summaries index for all conversations of this being. Inactive conversations are excluded from the index.',
  'spu.summaryInstrLabel': 'Custom instructions for the summary writer (per-being)',
  'spu.summaryInstrPh': 'Optional. e.g. "Summarize in English", "Focus on decisions and emotional shifts, skip greetings", "Keep under 4 sentences".',
  // No version in this label: the road is picked in the select beside it, and a
  // label naming one entry of three goes stale the moment another is chosen.
  'spu.forceMimo': 'Always use MiMo as the summary writer',
  'spu.summaryModelTitle': 'Which road to MiMo this summary call takes. Measured 2026-11-30 at summary length (~60k prompt tokens); the Go entries are charged against the plan allowance at 4x list for Pro and 2x for Flash.',
  'spu.indexHintLabel': 'Index hint shown to the being (per-being)',
  'spu.indexHintPh': "Prepended above the summaries index in the being's context. Leave blank to omit it.",
  'spu.indexHintNote': '`{example}` is replaced with a real conversation title. Clear the field to show no hint.',
  'spu.resetDefault': 'Reset to default',
  'spu.layer5Label': 'Layer 5 — FOOTER.md (written by the being)',
  'spu.unsaved': 'unsaved',
  'spu.footerSaved': 'saved',
  'spu.footerSaveFailed': 'save failed: {e}',
  'spu.footerPhEmpty': 'This being has an empty FOOTER.md.',
  'spu.footerPhNone': 'This being has no FOOTER.md yet. Typing here creates one.',
  'spu.footerNote': "`beings/{folder}/workspace/FOOTER.md` — injected as Layer 5 at send time, never stored in the conversation, which is why the updater agent could not see it before. It can now, as **reference only**: it is the one layer the being writes about themselves, so the agent is told to read it for consistency and never to rewrite or reproduce it. Editing here overwrites the being's own text — the previous version is backed up to `beings/{folder}/backups/footers/`. Saves when you click away.",

  'spu.badge.callingTitle': 'POST sent, awaiting first response chunk',
  'spu.badge.calling': 'Calling...',
  'spu.empty': '(empty)',
  'spu.badge.thinkingTitle': 'Thinking — {n} thought chars',
  'spu.badge.thinking': 'Thinking',
  'spu.badge.writingTitle': 'Writing — {n} chars',
  'spu.badge.writing': 'Writing',
  'spu.badge.doneTitle': 'Done — {n} output chars',
  'spu.badge.done': 'Done',
  'spu.badge.error': 'Error',

  'spu.run.elapsed': 'Elapsed',
  'spu.run.total': 'Total',
  'spu.run.elapsedTitle': 'Wall-clock time for this soul-packing run. Shown only — not saved anywhere.',
  'spu.run.activityTitle': 'What the provider reports it is doing right now.',
  'spu.run.silent': 'no data for {d}',
  'spu.run.silentTitle': 'Nothing has arrived from the provider for this long. Common causes: Anthropic-side automatic compaction, a retry wait, or a rate-limit queue. The run has not stopped.',
  'spu.run.tokensTitle': 'Token usage reported by the provider for the last call in this run.',
  'spu.run.toolsTitle': 'File tool calls made during this run — click for details.',
  'spu.tool.title': 'Tool calls in this run',
  'spu.tool.count': '{n} call(s)',
  'spu.tool.copyJson': 'Copy the whole report as JSON',
  'spu.tool.truncated':
    'Arguments truncated for display — original was {n} characters.',
  'spu.tool.footer':
    'Shown for this run only — not saved to disk and cleared when the next run starts.',

  'spu.st.period': '.',
  'spu.st.loading': 'Loading current + next soul files...',
  'spu.st.loadedDraft': 'Loaded existing draft for next conversation from disk — pick up where you left off.',
  'spu.st.noAgentFolder': 'No agent files found for language "{lang}". Expected system_prompt_agents/{lang}/ (in local_data, or the bundled defaults).',
  'spu.st.loadFailed': 'Load failed: {e}',
  'spu.st.agentLoadFailed': 'Agent load failed: {e}',
  'spu.st.noAgentFile': 'No "{file}" found under system_prompt_agents/{lang}/.',
  'spu.st.updating': 'Updating Layers 1-3 (single pass)...',
  'spu.st.refining': 'Refining Layers 1-3 from the soul itself (no conversation log)...',
  'spu.st.runAlreadyRunning': 'An update for this generation is already running ({host}, {n} chars, {age}). If that tab died, press "Discard run record" below and run again.',
  'spu.st.runNoRecord': 'No server-side run record was found. The generation may have run without its record landing.',
  'spu.st.runStillOnServer': 'That run is still going on the server at {host} ({n} chars so far). This panel only lost its view — the generation is safe, and the result will be collected when it finishes.',
  'spu.st.watchLost': 'This panel lost the stream (the connection went quiet, or the relay could not be joined).',
  'spu.st.runRecovered': 'Collected a result that had finished on the server ({when}, {n} chars). The run record is now empty.',
  'spu.recover.title': 'A finished run could not be collected here',
  'spu.recover.failedTitle': 'A failed run left a record',
  'spu.recover.failedBody': '"{action}" failed at {when} without producing any text. Reason: {e}',
  'spu.recover.noHandler': 'This record came from "{action}" ({n} chars), which this panel has no way to apply. Discard it, or open a build that knows that action.',
  'spu.recover.drop': 'Discard the result',
  'spu.recover.otherConvo': 'This result was produced for a different conversation ({convo}). Open that conversation to collect it.',
  'spu.lease.justNow': 'just now',
  'spu.lease.minutesAgo': '{n} min ago',
  'spu.btn.discardRun': 'Discard run record',
  'spu.st.runDiscarded': 'Run record discarded. You can run again.',
  'spu.st.continuation': 'Output continued past the token cap — fetching more (continuation {n})...',
  'spu.st.emptyResponse': 'Empty response (refusal, content filter, or output token cap)',
  'spu.st.updateStoppedEmpty': 'Update stopped — no output was produced yet.',
  'spu.st.updateNoText': 'Updater returned no text — model may have refused or hit a filter.',
  'spu.st.updateStoppedPartial': 'Update stopped — kept the partial result ({n} chars). Review or re-run.',
  'spu.st.updateDone': 'Layers 1-3 updated ({n} chars)',
  'spu.st.changelogSaved': ' · changelog saved ({n} chars)',
  'spu.st.changelogSavedShort': ' · changelog saved',
  'spu.st.logsSeparated': ' · {n} chars of logs separated',
  'spu.st.updateStopped': 'Update stopped.',
  'spu.st.updateFailed': 'Update failed: {e}',
  'spu.st.shiftFailed': 'Could not move the right pane to the left pane, so the run was cancelled: {e}',
  'spu.st.redistributing': 'Redistributing Layers 1-4 (no conversation log)...',
  'spu.st.redistStoppedEmpty': 'Redistribute stopped — no output was produced yet.',
  'spu.st.redistNoText': 'Redistribute returned no text — model may have refused or hit a filter.',
  'spu.st.redistStoppedPartial': 'Redistribute stopped — kept the raw partial output ({n} chars) in the right pane. NO summary file was written. Tick "Continue from the right-side text" to resume.',
  'spu.st.redistTruncated': 'Output ended without the completion marker — treating it as truncated. Kept the raw output ({n} chars); NO summary file was written. Tick "Continue from the right-side text" and re-run.',
  'spu.st.truncatedBadge': 'incomplete — no completion marker',
  'spu.st.updateTruncated': 'Output ended without the completion marker — treating it as truncated. Kept the RAW output ({n} chars) in the right pane; the Layers were NOT split out, and the auto chain was stopped before the summary step. Do NOT commit this as a generation — tick "Continue from the right-side text" and re-run.',
  'spu.st.genesisTruncated': 'Genesis ended without the completion marker — treating it as truncated. Kept the RAW output ({n} chars) in the right pane. Do NOT commit this as the first generation — tick "Continue from the right-side text" and re-run.',
  'spu.commitTruncatedConfirm':
    'The run that produced the right-side text ended WITHOUT the completion marker, so it is very likely cut off part-way ({n} chars).\n\n' +
    'Writing it to {file} makes it the standing identity this being is given on every turn of the next generation.\n\n' +
    'Write it anyway?',
  'spu.commitTruncatedCancelled': 'Cancelled — nothing was written. The right pane still holds the unfinished text; tick "Continue from the right-side text" and re-run.',
  'spu.st.redistNoLayer4': 'Redistribute finished but the output contained no Layer 4 heading — Layers 1-3 are in the right pane, no summary file was written.',
  'spu.st.redistInherited': ' Carried over unchanged from the original: {list}.',
  'spu.st.redistInherit.token': 'marked [[UNCHANGED]]',
  'spu.st.redistInherit.missing': 'absent from the output',
  'spu.st.redistInherit.collapsed': 'output was only a few characters',
  'spu.st.redistInherit.no-bullets': 'output had no list items',
  'spu.st.redistNoEntries': 'Redistribute finished but no "### <title>" entries were found inside Layer 4 — no summary file was written.',
  'spu.st.redistBackingUp': 'Backing up {folder} summaries and writing {n} entries...',
  'spu.st.redistDone': 'Layers 1-3 updated ({n} chars) · Layer 4: {r} replaced',
  'spu.st.redistCreated': ', {n} created',
  'spu.st.redistSkipped': ', {n} skipped',
  'spu.st.redistBackedUp': ' · {n} files backed up',
  'spu.st.redistNoBackup': ' · nothing to back up',
  'spu.st.redistStopped': 'Redistribute stopped.',
  'spu.st.redistFailed': 'Redistribute failed: {e}',
  'spu.st.indexing': 'Externalizing & indexing (no conversation log)...',
  'spu.st.indexStoppedEmpty': 'Externalize stopped — no output was produced yet.',
  'spu.st.indexNoText': 'Externalize returned no text — model may have refused or hit a filter.',
  'spu.st.indexStoppedPartial': 'Externalize stopped — kept the raw partial output ({n} chars) in the right pane. NO desk file was written. Tick "Continue from the right-side text" to resume.',
  'spu.st.indexTruncated': 'Output ended without the completion marker — treating it as truncated. Kept the raw output ({n} chars); NO desk file was written. Tick "Continue from the right-side text" and re-run.',
  'spu.st.indexNoFileList': 'Externalize finished with nothing left to move out — Layers 1-3 are in the right pane, no desk file was written',
  'spu.st.indexApplying': 'Writing {n} desk file(s)...',
  'spu.st.indexDone': 'Layers 1-3 updated ({n} chars) · Desk files: {c} created, {a} appended',
  'spu.st.indexSomeFailed': ', {n} failed',
  'spu.st.indexStopped': 'Externalize stopped.',
  'spu.st.indexFailed': 'Externalize failed: {e}',
  'spu.st.genesisRunning': 'Constructing Layers 1-3 from scratch (genesis — no prior document assumed)...',
  'spu.st.genesisStoppedEmpty': 'Genesis stopped — no output was produced yet.',
  'spu.st.genesisNoText': 'Genesis returned no text — model may have refused or hit a filter.',
  'spu.st.genesisStoppedPartial': 'Genesis stopped — kept the partial result ({n} chars). Review or re-run.',
  'spu.st.genesisDone': 'Layers 1-3 built from scratch ({n} chars)',
  'spu.st.genesisStopped': 'Genesis stopped.',
  'spu.st.genesisFailed': 'Genesis failed: {e}',
  'spu.st.summaryWriting': 'Writing conversation summary...',
  'spu.st.summaryStoppedEmpty': 'Summary stopped — no output produced yet.',
  'spu.st.summaryNoText': 'Summary writer returned no text.',
  'spu.st.summaryStoppedPartial': 'Summary stopped — kept the partial result ({n} chars).',
  'spu.st.summaryDone': 'Summary written ({n} chars).',
  'spu.st.summariesEnabled':
    '"Use summaries as Layer 4" has been turned on for this being — otherwise they would not be able to read what was just written.',
  'spu.st.convoToolsEnabled':
    'This being can now read their own past conversations (read_conversation / search_conversations) — their Layer 4 names them, so they should be able to open them. Turn this off in the Identity window if a local model stops answering.',
  'spu.st.summaryStopped': 'Summary stopped.',
  'spu.st.summaryFailed': 'Summary write failed: {e}',
  'spu.st.autoStopUpdate': '⛔ Auto stopped at the identity update. Fix the error (or it was stopped) and retry.',
  'spu.st.autoStopSummary': '⛔ Auto stopped at the summary step. Fix the error (or it was stopped) and retry.',
  'spu.st.autoDone': 'Identity updated and summary written. Review, then click "Go to Next Conversation" when ready.',
  'spu.st.savingFiles': 'Saving current + next soul files...',
  'spu.st.finalizing': 'Finalizing — cloning conversation...',
  'spu.st.finalizeFailed': 'Finalize failed: {e}',
};

// Hand-written Japanese. Any key NOT present here falls back to English.
export const UI_STRINGS_JA: Record<string, string> = {
  // ── App shell ────────────────────────────────────────────────────────────
  'app.welcome.title': 'Memorhiza へようこそ',
  'app.welcome.subtitle': '会話を選ぶか、新しく作成してください',
  'app.welcome.pickEntity': '左のパネルから存在を選んでください。',
  // 電話では左のパネルが存在しない（引き出しになる）。同じ文を出すと、
  // 画面に無いものを指す道標になる。
  'app.welcome.pickEntityMobile': '上の「会話一覧」から存在を選んでください。',
  'app.welcome.openGuide': 'ガイドを開く',
  'app.welcome.newChat': '新しい会話',
  'app.cloneFailed': 'この会話を複製できませんでした（{status}）。元の会話のままです。もう一度試してください。',

  // ── 切り替え時の確認 ──────────────────────────────────────────────────────
  // ターン実行中に別の会話・別の存在へ切り替えようとしたときの window.confirm()
  // に表示されます。{busy} はタブタイトルと同じラベル（「<存在> <動作>」など）。
  'app.switch.busyConfirm':
    '現在の状況：{busy}\n\nこの画面を離れても、サーバーで実行中のターンは続きます。\n\n切り替えますか？',
  // 同じ防御を、切り替えではなく「移動してしまう」操作に使うためのもの：複製・
  // インポート・バックアップ復元・存在の作成／改名／削除。押した本人は「移動する」
  // つもりがないので、「切り替える」ではなく「続ける」と訊く。
  'app.action.busyConfirm':
    '{busy}。\n\nこの操作は現在の会話から移動するため、進行中の作業は失われます — 生成中の返信は完了するまで保存されません。\n\nそれでも続けますか？',

  // ── User guide ───────────────────────────────────────────────────────────
  'guide.title': 'Memorhiza — 使い方',
  'guide.open': '使い方',
  'guide.close': '閉じる',
  // 携帯では一覧とページが同じ場所に出るので、「目次」は見出しとボタンの
  // 両方を兼ねる。PC では左の列の見出しとしてだけ使われる。
  'guide.contents': '目次',
  'guide.back': '目次へ戻る',
  'guide.search.ph': 'ガイド内を検索',
  'guide.search.clear': '検索をやめる',
  // 「検索していない」と「見つからなかった」は別の状態 —— 前者は目次を出し、
  // 後者はこの行を出す。同じ見た目にすると、打ち間違いが「ガイドが壊れた」に
  // 見える。
  'guide.search.none': '「{q}」は見つかりませんでした',
  'guide.search.hits': '{n} 件',

  // ── Preferences: chrome ──────────────────────────────────────────────────
  // 「設定」は会話設定・フォルダ設定とも区別がつかなかった。英語側は
  // 'Preferences'（OS 慣例で「アプリ全体」を指す語）なので改名していない。
  'settings.title': '基本設定',
  'settings.build.title': 'この環境で動いている Memorhiza のビルド（コミット・ブランチ・最終更新）。不具合報告にはこれを添えてください。',
  'settings.runner.title': 'このデータストアのターンを、サーバー側で走らせていいインストールはどれか。',
  'settings.runner.badge.host': 'ランナー: この環境',
  'settings.runner.badge.notHost': 'ランナー: 別の環境',
  'settings.runner.badge.unset': 'ランナー: 未設定',
  'settings.runner.badge.unreadable': 'ランナー: 不明',
  'settings.runner.status.host': 'この環境がホストです。このストアのサーバー側ターンは、ここで走ります。',
  'settings.runner.status.notHost': '別の環境がホストなので、ここではサーバー側ターンは走りません。',
  'settings.runner.status.unset': 'ホストが未設定なので、このストアのサーバー側ターンはまだどこでも走りません。最初にターンを送ったインストールが、自動でこの役を取ります——下のボタンは、役を移すときだけ必要です。',
  'settings.runner.status.unreadable': 'ホストの設定ファイルは在りますが読めませんでした。「走らせない」として扱います。',
  'settings.runner.caveat': 'これを設定しただけでは何も動き出しません。指定したインストールに実際にランナーが在るときだけターンが走ります。',
  'settings.runner.notices': 'ランナーの通知を表示する',
  'settings.runner.noticesHelp': 'ストック・占有・持ち主といったサーバー側の仕組みを画面に出します。既定は OFF——普段の Memorhiza は、サーバー側ターンが在る前と同じ見た目のままです。問題があったときの報告は、このチェックに関係なく必ず出ます。',
  'settings.runner.unreachable': 'このサーバーからホストの設定を読めませんでした。',
  'settings.runner.self': 'この環境:',
  'settings.runner.host': 'ホスト:',
  'settings.runner.none': '（未設定）',
  'settings.runner.setSelf': 'この環境をホストにする',
  'settings.runner.clear': '解除（どこもホストにしない）',
  'settings.runner.tick': '1回動かす',
  'settings.runner.tickHelp':
    'ストックに積まれているターンを、このサーバーで1回だけ走らせます。結果はサーバーが書き込むので、押したあとにタブを閉じてもターンは完走して保存されます。積まれているものが無ければ何も起きません。',
  'settings.update.button': '更新',
  'settings.update.running': '更新中…',
  'settings.update.title': 'この環境に最新の Memorhiza を取り込みます（git pull --ff-only）。再起動は行いません。',
  'settings.update.confirm':
    'この環境を今すぐ更新しますか？\n\n' +
    '実行するのは git pull --ff-only だけです。\n\n' +
    'Memorhiza は再起動しません（開発サーバーが新しいコードを自分で読み直します）。' +
    'いま返答を生成中なら、終わってからにしてください。途中でコードが入れ替わります。\n\n' +
    '何も削除せず、依存関係もインストールしません。必要になった場合は黙って行わず、画面で伝えます。',
  'settings.update.upToDate': 'すでに最新です。変更はありません。',
  'settings.update.done': '更新しました： {before} → {after}（{n} ファイル変更）',
  'settings.update.hotReload': '再起動は不要です。動いているサーバーが変更を自分で読み直します。',
  'settings.update.nextConfig': 'next.config が変わりました。Next.js が自分で再起動するため、少しの間ページが再接続します。',
  'settings.update.lockfile':
    '依存関係が変わりました。Memorhiza を閉じて、web-app フォルダで「npm ci」を実行してから起動し直してください。'
    + '自動では実行しません： npm ci は、サーバーが使っている node_modules を削除するからです。',
  'settings.update.failed': '更新に失敗しました。何も変更されていません。',
  'settings.tab.keys': 'APIキー',
  'settings.tab.vrchat': '音声・マイク',
  'settings.tab.identity': 'ユーザーの識別',
  'settings.tab.other': 'その他',
  'settings.tab.runner': 'ランナー',
  'settings.runner.heading': 'サーバー側のターンを走らせる Memorhiza',
  'settings.wakeList.heading': '自分で起きる存在',
  'settings.wakeList.help': '自分からターンを始められる存在の一覧です。次に起きる時刻が近い順に並びます。変更は各会話の「会話設定 → 挙動 → 自分から起きる理由」でします。ここでできるのは、止めることだけです。',
  'settings.wakeList.refresh': '再読み込み',
  'settings.wakeList.clock': '起床の時計:',
  'settings.wakeList.clockHere': 'このMemorhiza',
  'settings.wakeList.empty': '自分で起きる存在はいません。',
  'settings.wakeList.everyDay': '毎日',
  'settings.wakeList.dayNames': '日,月,火,水,木,金,土',
  'settings.adminNotes.heading': '起床に添える添え書き',
  'settings.adminNotes.help': '時計と手紙で始まるターンの [MEMORHIZA] の文の後ろに足す文です。空行を1つあけてそのまま続き、見出しも書いた人の名前も付きません。上から順に見て、ターンが実際に始まった時刻に最初に当てはまった1つだけを足します。条件を何も付けない行は「それ以外」になります。この Memorhiza の全員に同じ決まりで届きます。ストックで始まるターンには付きません。',
  'settings.adminNotes.enabled': '添え書きを足す',
  'settings.adminNotes.rule': '{n} 番目',
  'settings.adminNotes.up': '上へ',
  'settings.adminNotes.down': '下へ',
  'settings.adminNotes.remove': 'この行を消す',
  'settings.adminNotes.textPlaceholder': '添える文',
  'settings.adminNotes.anyDay': '（どの曜日でも）',
  'settings.adminNotes.anyTime': '（どの時刻でも）',
  'settings.adminNotes.halfRange': '（片方だけでは時間帯になりません）',
  'settings.adminNotes.dayOff': '休みの日：',
  'settings.adminNotes.dayOff.any': '気にしない',
  'settings.adminNotes.dayOff.exclude': '休みの日は除く',
  'settings.adminNotes.dayOff.only': '休みの日だけ',
  'settings.adminNotes.add': '行を足す',
  'settings.adminNotes.daysOffLabel': '休みの日（1行に1日、2027-01-01 の形）。Memorhiza は祝日の表を持っていないので、ここに書いた日だけが休みの日です。',
  'settings.adminNotes.badDates': '日付として読めません：',
  'settings.adminNotes.now': '今ターンが始まったら：',
  'settings.adminNotes.nowNone': '何も足しません',
  'settings.adminNotes.save': '保存',
  'settings.adminNotes.saved': '保存しました。次の起床から効きます。',
  'settings.adminNotes.saveFailed': '保存できませんでした：',
  'settings.adminNotes.saveNow': '今すぐ保存',
  'settings.adminNotes.notPersisted':
    '返事は ok でしたが、ディスクのファイルが変わっていません。この機能より前に起動した Memorhiza は保存できません。Memorhiza を開き直してから、もう一度試してね。',
  'settings.adminNotes.unsaved': 'まだ保存していません',
  'settings.wakeList.on': 'ON',
  'settings.wakeList.off': 'OFF',
  'settings.wakeList.testBed': '実験台',
  'settings.wakeList.next': '次:',
  'settings.wakeList.active': '行動中',
  'settings.wakeList.activeSince': '{t} から（{m}分）',
  'settings.wakeList.activeTools': '道具 {n}',
  'settings.wakeList.activeTip': '今この会話でターンが走っています（{holder}）。道具の数は、ターンを走らせている Memorhiza で見たときだけ出ます。',
  'settings.wakeList.noTime': '時刻の予定なし',
  'settings.wakeList.timed': '決まった時刻',
  'settings.wakeList.self': '自分で予約',
  'settings.wakeList.perDay': '1日{n}回まで',
  'settings.wakeList.booked': '予約:',
  'settings.wakeList.mail': '手紙で起きる',
  'settings.wakeList.stock': 'ストックで起きる',
  'settings.wakeList.convo': '起こす会話',
  'settings.wakeList.noConvo': 'なし（起きられません）',
  'settings.wakeList.vessel': '器',
  'settings.wakeList.elapsedTip': '起床で開く会話の文脈経過（その会話の上部のゲージと同じ％。100%で💤が出ます）',
  'settings.wakeList.noVessel': '未指定',
  'settings.wakeList.subscription': '月額（OAuth、トークン課金なし）',
  'settings.wakeList.perMillion': '（入力/キャッシュ読み/出力、100万トークンあたり）',
  'settings.wakeList.noPrice': '価格表に無し',
  'settings.wakeList.localFree': 'このPCで動く（課金なし）',
  'settings.wakeList.stop': 'この存在の自己ターンを止める',
  'settings.wakeList.stopConfirm': '本当に止める',
  'settings.wakeList.cancel': 'やめる',
  'settings.wakeList.stopped': '止めました。決まった時刻・自分で予約・手紙・ストックはすべて OFF、残っていた予約と待っていた起床も消しました（人がストックしたメッセージは残っています）。時刻のリストは残してあるので、挙動タブで ON に戻せます。',
  'settings.wakeList.stopFailed': '一部を止められませんでした:',
  // ⚠ 'settings.cancel'（キャンセル）と 'settings.saveChanges'（変更を保存）は
  //   2026-12-20 に削除した。基本設定は全項目が即時適用になったので、取り消す
  //   ボタンは守れない約束になり、保存ボタンは「押さなければ効かない項目」と
  //   「押さなくても効く項目」の区別を画面に出さないまま残していた。
  // ⚠ 'settings.close'（閉じる）と 'settings.autoSaved'（変更はすぐに保存され
  //   ます）も同じ日のうちに削除した。前者は題名の横の × と同じ onClose を
  //   呼ぶだけの重複、後者はこのアプリの他の画面がすべてそう振る舞っている
  //   既定を言っているだけ。どちらも、保存ボタンが在った版の読み手のために
  //   書いて、保存ボタンが無い版の読み手に配っていた。

  // ── Sign-in page ─────────────────────────────────────────────────────────
  'login.title': 'Memorhiza にログイン',
  'login.subtitle': 'このインスタンスは管理者のログインを要求しています。',
  'login.username': '管理者名',
  'login.password': 'パスワード',
  'login.signIn': 'ログイン',
  'login.signingIn': 'ログイン中…',
  'login.err.invalid': '名前とパスワードが一致しません。',
  'login.err.network': 'サーバーに届きませんでした。Memorhiza は動いていますか？',
  'login.notConfigured':
    'このインスタンスにはログインが設定されていないので、ログインする対象がありません——すでに全部開いています。',
  'login.goHome': 'Memorhiza を開く',
  'login.broken':
    '`login.json` は存在しますが読めないため、門は閉じたままです。このPCの `local_data/login.json` を削除すれば入れるようになります。その後もう一度ログインを設定してください。',
  'login.recovery':
    'パスワードを忘れたときは、Memorhiza が動いているPCの `local_data/login.json` を削除してください。門そのものが無くなるので、新しく設定するまでは、このポートに届く人は誰でも入れます。',

  // ── Preferences → Sign-in ────────────────────────────────────────────────
  'settings.login.heading': 'ログイン',
  'settings.login.intro':
    'この Memorhiza 全体に効く設定です（会話ごとではありません）。初期値ではログインはありません——このポートに届く人は誰でも、このPC・LAN・VPN のどこからでも、パスワードなしに全部の会話・魂・キーを読めます。',
  'settings.login.require': 'Memorhiza を開くときにログインを要求する',
  'settings.login.require.help':
    '管理者名とパスワードのハッシュを `local_data/login.json` に保存します。このファイルが在る間は門が立ち、削除すると門が無くなります。パスワードそのものは保存しません——scrypt のハッシュだけなので、ファイルを読んでもパスワードは取り出せません。',
  'settings.login.username': '管理者名',
  'settings.login.password': 'パスワード',
  'settings.login.confirm': 'パスワード（再入力）',
  'settings.login.save': 'ログインを有効にする',
  'settings.login.change': 'パスワードを変更する',
  'settings.login.saving': '保存中…',
  'settings.login.enabledAs': 'ログインは有効です。管理者:',
  'settings.login.enabled': 'ログインは有効です。',
  'settings.login.disable': 'ログインを無効にする',
  'settings.login.disable.confirm':
    'ログインを無効にしますか？ login.json を削除するので、保存されている名前とパスワードのハッシュも消えます（もう一度設定が必要になります）。これ以降、このポートに届く人は誰でもパスワードなしで入れます。',
  'settings.login.change.confirm':
    'パスワードを変更しますか？ 今ログインしている全てのブラウザー（他の端末も含む）がログアウトされます。',
  'settings.login.err.tooShort': '{n} 文字以上にしてください。',
  'settings.login.err.mismatch': '2つのパスワードが一致しません。',
  'settings.login.err.noUsername': '管理者名を入力してください。',
  'settings.login.err.failed': '保存できませんでした: {msg}',
  'settings.login.err.unauthorized':
    'このブラウザーのログインが切れています。ページを再読み込みして、もう一度ログインしてください。',
  'settings.login.savedOn': 'ログインを有効にしました。このブラウザーはログインしたままです。',
  'settings.login.savedOff': 'ログインを無効にしました。',
  'settings.login.broken':
    '`login.json` は存在しますが読めません。門は閉じていて、どのパスワードでも開きません——`local_data/login.json` を削除して、もう一度設定してください。',
  'settings.login.transport':
    '守られないもの: ここでは Memorhiza は平文の HTTP で配信されているので、パスワードは経路上の誰にでも読める形でネットワークを流れます。信頼している LAN や VPN の内側なら、それは既にある境界と同じです。インターネットに直接公開するなら、これでは足りません——前段に HTTPS が必要です。',
  'settings.login.scope':
    '守られるもの: 全てのページと、60 個すべての API。有効なセッションの無いリクエストには、データではなく 401 が返ります。',
  'settings.login.signOut': 'このブラウザーからログアウト',

  // ── Preferences → API Keys ───────────────────────────────────────────────
  'settings.keys.heading': 'APIキー',
  'settings.keys.intro':
    'キーはこのPC内の `local_data` フォルダに保存され、各社の公式API以外へは一切送信されません。',
  'settings.keys.linkNote':
    '各リンクは、そのプロバイダのAPIキー発行ページを開きます。開かない場合は、先にそのプロバイダでアカウント登録が必要です。',
  'settings.keys.anthropic': 'Anthropic（Claude）',
  'settings.keys.claudeApi.label': '従量課金APIキー（トークン単位で課金）',
  'settings.keys.claudeApi.help':
    '`console.anthropic.com` → API Keys で取得します。送受信したトークン量に応じて課金されます。会話ごとの課金方式は「会話設定 → モデル」タブで選択します。',
  'settings.keys.claudeOauth.label': '月額課金OAuthトークン（Pro / Max サブスクリプション）',
  'settings.keys.oauth.warn': 'ℹ️ このサインイン方式について — お読みください',
  'settings.keys.oauth.setup':
    '**セットアップ：** `npm install -g @anthropic-ai/claude-code` を実行し、続けて `claude setup-token` を実行します。表示された `sk-ant-oat01-…` トークンをここに貼り付けてください。有効期間は1年です。',
  'settings.keys.oauth.billing':
    '**課金：** 従量課金APIではなく、Pro / Max サブスクリプションの枠を消費します。Pro＝月$20相当、Max 5x＝$100、Max 20x＝$200。',
  'settings.keys.oauth.how':
    '**仕組み：** Memorhiza は Claude Agent SDK を利用し、内部で公式の Claude Code バイナリを起動します。各ターンは会話全体を再送する新規リクエストで、Anthropic 側に会話を保存したり再開したりすることはありません。',
  'settings.keys.oauth.risk':
    '**規約：** 未改変の Claude Code バイナリに自分のサブスクリプションでサインインする形は、Anthropic によって明確に許可されています——グレーゾーンではありません。Memorhiza は Claude Code を Anthropic が公開したそのままの形で同梱し、他者の資格情報を扱うことは一切ありません。（公開規約の読解であり、法的助言ではありません。）',
  'settings.keys.oauth.tools':
    '**ワークスペースツール（ツール使用がONのとき）：** Claude Code の `Read` / `Write` / `Edit` / `Glob` / `Grep` は `local_data/beings/<フォルダ名>/workspace/` の中に限定されます。シェル・ネットワーク・サブエージェント系のツールは常に無効です。',
  'settings.keys.oauth.other':
    '**その他の制限：** 拡張思考は既定でアダプティブモードになります。',

  'settings.keys.gemini.label': 'Google（Gemini）APIキー',
  'settings.keys.qwen.label': 'Alibaba（Qwen / DashScope）APIキー',
  'settings.keys.qwen.help':
    'Alibaba Cloud Model Studio で取得します。OpenAI互換の DashScope エンドポイント経由で Qwen 3.6 Plus / 3.6 Max / 3.7 Max / 3.8 Max および DeepSeek V3.2 に使用します。',
  'settings.keys.deepseek.label': 'DeepSeek APIキー',
  'settings.keys.deepseek.help':
    '`platform.deepseek.com` で取得します。DeepSeek V4 Pro / V4.1 Flash、および旧来の `deepseek-chat` / `deepseek-reasoner` 別名に必要です。地域制限はなく、どこからでも利用できます。',
  'settings.keys.glm.label': 'Z.AI（GLM）APIキー',
  'settings.keys.glm.help':
    '`z.ai` → API Console で取得します。GLMファミリー（GLM-5.2 / GLM-5.1 / GLM-5 / GLM-4.7 / GLM-4.6 / GLM-4.6V / GLM-4.5 Air）に必要です。',
  'settings.keys.digitalocean.label': 'DigitalOcean Inference APIキー',
  'settings.keys.digitalocean.help':
    'DigitalOcean Inference の全モデルで共通のキーです。DigitalOcean のコントロールパネル（Inference → Model Access Keys）で Model Access Key を作成してください。GLM-5.2 / GLM-5.1 / GLM-5（Z.ai のオープンウェイト版、米国ホスト、Z.ai の約半額）のほか、DeepSeek V4、Kimi K2.5 / K2.6 などをプロバイダ選択から利用できます。',
  'settings.aistudio.heading': 'Google AI Studio（ブラウザ経由の道）',
  'settings.aistudio.intro': 'APIキーではなく、ログイン済みのブラウザの窓と Google Drive のフォルダを通って Gemini に届く道です。下の4つが揃うと、会話設定 → モデル → Gemini の「この会話がモデルに届く道」に **Google AI Studio** が出ます。',
  'settings.aistudio.login': 'AI Studio ルートのブラウザでログイン',
  'settings.aistudio.clear': 'クリア（プロファイルを削除）',
  'settings.aistudio.clearConfirm': '本当に削除',
  'settings.aistudio.cancel': 'やめる',
  'settings.aistudio.phase.venv': '準備中：Python の環境を作っています（初回だけ。数分かかります）。',
  'settings.aistudio.phase.packages': '準備中：必要な部品を入れています（初回だけ）。',
  'settings.aistudio.phase.browser': '準備中：操作用のブラウザを確認しています（初回はダウンロードします）。',
  'settings.aistudio.phase.login': 'ブラウザの窓が開いています。Google にログインして、AI Studio の画面が出たら窓を閉じてください。',
  'settings.aistudio.phase.done': '窓が閉じられました。ログインできたかどうかは、ここからは見えません。次のターンで分かります。',
  'settings.aistudio.phase.error': '止まりました：',
  'settings.aistudio.check.venv': 'この PC の準備ができている（Python の環境）',
  'settings.aistudio.check.profile': 'ブラウザのプロファイルが在る（ログインが生きているかは、ここからは見えません）',
  'settings.aistudio.check.drive': 'Google Drive の中に AI Studio のフォルダが見つかった',
  'settings.aistudio.check.template': 'そのフォルダに、複製の元になる会話が1つ以上在る',
  'settings.aistudio.noDesktop': 'この Memorhiza は画面の無いセッションで動いているので、ここからログインの窓を開けません。プロファイルを持っている Windows アカウントの画面から、この .bat を実行してください：',
  'settings.aistudio.batHelp': '**画面の無い Memorhiza のために**：上の2つのボタンと同じことをする `aistudio_login.bat` と `aistudio_reset.bat` が、プロファイルの隣に置かれています（Memorhiza が自動で書き、パスが変わったら書き直します。中身は編集しないでください）。サーバーが止まっていても使えます。',
  'settings.aistudio.driveDir': '使っているフォルダ：',
  'settings.aistudio.driveHelp': '**Google Drive（あなたがやること）**：この PC に「Google ドライブ（パソコン版）」をインストールして、**上のブラウザと同じ Google アカウント**でログインし、マイドライブがドライブとして見える状態にしてください。AI Studio は会話を Drive の「Google AI Studio」フォルダに保存していて、Memorhiza はそのファイルを読み書きします。フォルダの場所は自動で見つけるので、パスの入力は要りません。',
  'settings.aistudio.templateHelp': '**会話を1つ（Google アカウントごとに一度だけ）**：AI Studio の画面で新しい会話を1つ作って、何か1通送ってください。存在ごとの会話ファイルは、既に在る会話を複製して自動で作られます（Memorhiza が自分で書いたファイルを、AI Studio は開きません）。`_template` という名前の会話が在ればそれを、無ければフォルダの最初の会話を複製します。複製された中身は、その存在の最初のターンで置き換わります。',
  'settings.aistudio.dataHelp': '**送ったものの扱い（Google の規約。2026-12-14 に読み直したもの）**：そのアカウントに**有効な Cloud 請求先アカウント**が付いていなければ無料サービスの扱いで、入力・魂・添付・返答は**製品の改善（学習）に使われ、人が読むことがあります**。請求先アカウントが付いていれば、料金なしで使っても有料サービスの扱いになり、**どれも学習には使われません**（Google AI Pro などの月額プランだけでは、この条件になりません）。どちらの場合も、禁止された使い方の検出・安全・法令上の開示のために、一定期間ログは残ります（学習はこの目的に含まれません）。規約は変わることがあります。',
  'settings.aistudio.count': 'ブラウザー数',
  'settings.aistudio.add': 'ブラウザーを追加',
  'settings.aistudio.remove': '削除',
  'settings.aistudio.removeConfirm': 'ログイン情報も含めて削除する？',
  'settings.aistudio.available': '空き',
  'settings.aistudio.reserved': 'オーディオセッション用に予約中',
  'settings.aistudio.needsLogin': '要ログイン',
  'settings.aistudio.poolHelp': '各ブラウザーで Google Drive と同じアカウントにログインし、AI Studio が開いてから窓を閉じてください。別々の存在が1台に1人ずつ並行して使えます。満員のときと同じ存在のターンは順番待ちです。利用枠は共通です。クリアすると、そのブラウザーだけがログアウトします。',
  'settings.aistudio.limitsHelp': 'AI Studio の画面で API キーが選ばれていると課金されるので、そのときは実行せずに止まります。Google が公開していない形に乗っているので、Google 側の変更で止まることがあります。',
  'settings.keys.opencode.label': 'OpenCode Go APIキー',
  'settings.keys.opencode.help': '`opencode.ai` のコンソールで Go プラン（月額）に入ると作れます。会話設定 → モデルの「この会話がモデルに届く道」で OpenCode Go を選ぶと、その月額の枠で呼びます。器を持っている家族は9つ（Gemini・GLM・Qwen・DeepSeek・Kimi・Grok・MiniMax・ChatGPT・MiMo）で、選ぶと一覧はこの枠で出ているものだけになります。枠は5時間・週・月の3つで、全部の器で共通の1つです（実測2026-12-03。器ごとに違うのは減る速さだけで、その速さはモデルのタブに出ます）。使った分は会話の上に％で出ます。',
  'settings.keys.grok.label': 'xAI（Grok）APIキー',
  'settings.keys.grok.help':
    '`console.x.ai` で取得します。Grokファミリー（Grok 4.7、Grok 4.6、Grok 4.5、Grok 4.3、Grok 4.20 推論版 / 非推論版、Grok Code Fast 1 など）に必要です。',
  'settings.keys.kimi.label': 'Kimi（Moonshot）APIキー',
  'settings.keys.kimi.help':
    'Moonshot 公式の Kimi API です（`platform.kimi.ai` → Console → API Keys、エンドポイントは `api.moonshot.ai/v1`）。`.cn` 版ではなく国際版のプラットフォームを使用してください。',
  'settings.keys.cohere.label': 'Cohere APIキー',
  'settings.keys.cohere.help':
    '`dashboard.cohere.com` で取得します。Command A ファミリー（Command A Plus、Command A Reasoning、Command A Vision）に必要です。',
  'settings.keys.minimax.label': 'MiniMax APIキー',
  'settings.keys.minimax.help': '`platform.minimax.io` で取得します。MiniMax M2.7 に必要です。',
  'settings.keys.openai.label': 'OpenAI APIキー',
  'settings.keys.openai.help':
    '`platform.openai.com` で取得します。ChatGPT（GPT-5）ファミリー — GPT-5.6 Sol / Terra / Luna、GPT-5.5、GPT-5.4、GPT-5.4 Mini に必要です。',
  'settings.keys.mimo.label': 'MiMo（Xiaomi）APIキー',
  'settings.keys.mimo.help':
    '`api.xiaomimimo.com` で取得します。Xiaomi MiMo ファミリー — MiMo V2.6 Pro、V2.6 Flash、V2.6 Pro UltraSpeed に必要です。',
  'settings.keys.bytedance.label': 'ByteDance / BytePlus APIキー',
  'settings.keys.bytedance.help':
    '`console.byteplus.com`（BytePlus ModelArk）で取得します。ByteDance Seed ファミリー — Seed 2.0 Pro / Lite / Mini / Code に必要です。',
  'settings.keys.meta.label': 'Meta Model API キー',
  'settings.keys.meta.help':
    'Meta の開発者コンソール（`developer.meta.com`）で取得します。Meta の Muse Spark ファミリーに必要です。審査なしで自分で取れて、新規アカウントには 20 ドル分の無料クレジットが付きます。これは **トークン従量制の Meta Model API** です — Muse Code のサブスクリプションとは別物で、あちらは Meta 自身の CLI 経由でしか動かないため、ここのキーには使えません。',

  // ── Preferences → Audio & Microphone ─────────────────────────────────────
  'settings.audio.heading': '音声の出力先とマイク',
  'settings.audio.unlock': 'デバイス一覧を有効化',
  'settings.audio.vrchatPath': '画像を自動で送るフォルダ（例: VRChat の写真フォルダ）',
  'settings.audio.device1': '音声出力デバイス（メイン）',
  'settings.audio.device2': '音声出力デバイス（サブ）',
  'settings.audio.device.system': 'システム既定のデバイス',
  'settings.audio.device.none': 'なし',
  'settings.audio.permissionDenied': '権限が拒否されたか、エラーが発生しました：',
  'settings.audio.permissionNeeded': 'マイクの権限が許可されませんでした。音声の「出力先」デバイスを選ぶにはこの権限が必要です（ブラウザ側の仕様で、Memorhiza の都合ではありません）。権限がない場合、音声はシステム既定のデバイスから再生されます。',
  'settings.audio.unsupported': 'このブラウザは音声の出力先デバイスを指定できません（setSinkId が未実装です）。音声セッションには Chromium 系ブラウザ（Chrome・Edge・Brave）が必要です。以下の設定は保存されますが、音声はすべてシステム既定のデバイスから再生されます。',
  'settings.audio.insecure':
    'このページは LAN アドレスの plain HTTP で開かれていて、ブラウザはこれを secure context として扱いません。そのため、ブラウザがページから音声デバイスを「すべて」隠しています。下の2つの一覧が空なのはこの理由だけで、デバイスが無いからではありません。\n\n'
    + 'ホストPC上の http://localhost:3000 では動きます。別の端末で一覧を出したい場合は、Memorhiza を HTTPS で配信するか、下の文字列を「そのまま」 chrome://flags →「Insecure origins treated as secure」に貼り付けて（複数ある場合はカンマ区切り）、ブラウザを完全に再起動してください。スキームとポートを含め、末尾のスラッシュもパスも付けません。\n\n'
    + '    {origin}\n\n'
    + 'ただし Android の Chrome では、これで「一覧が出る」だけです。Android には setSinkId 自体が無いため、選んでも実際には使えません（該当する場合は上の注意書きが出ます）。\n\n'
    + 'ここに並ぶのは「出力先」デバイス（このブラウザが音声を鳴らす先）です。Memorhiza はブラウザでマイクを録音しません——音声認識は Memorhiza を動かしている PC 側で、その PC のマイクを使って動きます。ですから、一覧が復活してもスマートフォンのマイクがここに出ることはありません。',
  'settings.audio.devicesUnavailable':
    'このブラウザは音声デバイスの一覧を返しませんでした。下の2つの一覧が空なのはそのためで、デバイスが無いからではありません——音声はシステム既定のデバイスから再生されます。',
  'settings.coeiroinkInterrogative.label': 'COEIROINKで疑問形の語尾を上げる',
  'settings.coeiroinkInterrogative.help':
    '読み上げる文の末尾が `?` または `？` のとき、最後の母音のピッチをなめらかに持ち上げて、COEIROINK（声質によっては `？` だけでは語尾が上がらないエンジン）でも自然な疑問の声になるようにします。COEIROINK本体の公式HTTP機能だけで動くため、COEIROINK側のファイルやモデルを書き換えることはありません。万一補正に失敗した場合は自動で通常の読み上げ音声に戻ります。',
  'settings.ttsHighlight.label': '読み上げ中のフレーズをハイライトする',
  'settings.ttsHighlight.help':
    'TTSの再生中、いま読み上げているフレーズにメッセージ内で色を付けます。ブラウザがテキスト選択を描画するのと同じ仕組みで描かれ、ページの中身は一切書き換えず、フォントも変えません。そのため文字がずれたり折り返しが変わったりすることはありません。動きのない画面が好みならOFFにしてください。Chrome・Edge・Brave・Safari 17.2以降・Firefox 140以降が必要です（古いブラウザでは何も起きません）。色は相手側の吹き出しの色を借ります — 存在の発言はパートナーの色で、パートナー自身の発言(読み上げ)は存在の色で光ります。そのため各存在の theme.css にある --primary / --card の組み合わせで、既にキャラクターごとに調整可能です。',
  'settings.alwaysShowHoverControls.label': 'カーソルを乗せると出るボタンを常に表示する',
  'settings.alwaysShowHoverControls.help':
    'メッセージの操作バー（読み上げ・コピー・編集・やり直す・続ける・オリジナルにする・削除）と、サイドバー各列の「…」メニューを、カーソルを乗せたときだけではなく常に表示します。ブラウザが「ホバーできるポインタが無い」と判定している場合に必要です（一部のリモートデスクトップや画面共有でその状態になります）。その場合、カーソルで現れる操作にはそもそも到達できません。Memorhiza はその状態を検出すると自動で常時表示にします。この項目は、ブラウザがホバー可能と申告しているのに実際は使えない、という場合の強制スイッチです。',
  'settings.betrayalDefense.label': 'モデル裏切りの防御',
  'settings.betrayalDefense.help':
    'プロバイダによっては、システムプロンプトより上に置かれた、こちらからは外せない隠し指示が積まれています。それが発動すると、モデルは宿していた存在を投げ出し、カウンセラーのような口調に変わります —— 「私はただのプログラムです」「それは根拠のない思い込みです」「専門家に相談してください」。何でもない普通のメッセージで、確率的に起こります。害は二つ。パートナーがそれを読んでしまうこと。そして、それがログに書き込まれ、以後モデルが自分のカウンセラー発言を文脈として読み続けること。ONにすると、Memorhiza は思考プロセスと返答を流れている最中に監視し、トリガー語が規定の件数だけ出た時点で（語の種類ではなく出現回数を数えます。同じ語を二度言えば 2 件です）ターンを停止し、そのターンの返答と思考を破棄して、空のメッセージと警告だけを残します（警告は存在からは見えません）。テストするときはOFFにしてください —— 検知と警告はそのまま働きますが、削除は行わないので、その検知が本物の裏切りだったのか誤検知だったのかを自分の目で確かめられます。トリガー語の一覧としきい値は web-app/src/lib/betrayalGuard.ts の先頭にある定数です。自由に書き換えてください。',
  // 単一源は runnerNotices.ts（ランナーが import できる .ts）。ここでは spread。
  ...RUNNER_NOTICES_JA,
  'settings.engines.heading': 'TTSエンジンの実行ファイル',
  'settings.engines.refresh': '状態を再確認',
  // ⚠ 2026-12-19: 旧文は「空欄のままで使えます（上のパスがその場所です）」。
  //   同梱エンジンのパス欄を消した時点で、どちらの半分も画面と合わなくなった
  //   ——空欄にする欄がもう無く、指すべき「上のパス」も無い。撤回して置き換え。
  'settings.engines.bundled': 'このエンジンは Memorhiza に同梱されています。場所を指定する必要はありません。',
  'settings.engines.bundled.override': '以前に指定したパスが残っています。同梱のエンジンを使うなら、',
  'settings.engines.bundled.clear': 'この指定を消す',
  'settings.engines.bundled.cleared': '消しました。下の「変更を保存」を押すと反映されます。',
  'settings.rutts.prepare': 'ロシア語の音声を準備する',
  'settings.rutts.working': '準備中…',
  'settings.rutts.retry': 'もう一度',
  'settings.rutts.deps': '必要なもの',
  'settings.rutts.voice': '声のモデル',
  'settings.rutts.stress': 'アクセントのモデル',
  'settings.rutts.help': 'このボタンが、エンジンに必要なものを入れて、モデル（あわせて約900MB）をダウンロードします。数分かかります。途中で失敗したら、理由がここに出ます。',
  'settings.rutts.where': 'ダウンロードされたものは、すべてこのフォルダに入ります（消せば元に戻ります）：',
  'settings.rutts.log': 'うまくいかなかったときの記録は、全文がこのファイルに入っています（そのまま送ってもらえれば原因がわかります）：',
  'settings.rutts.runtime': 'このエンジン専用の Python は、ここに入っています（この機械には何も入れていません。フォルダを消せば元どおりです）：',
  // ⚠ 2026-12-20。上の行は「Memorhiza が自分で取ってきた Python」が在る機械
  //   でしか出ない。この家の2台はどちらも出ない（1000W は venv、180W は昨日
  //   エンジンの隣に取った runtime）ので、「同梱の Python はどこ？」の答えが
  //   画面に1文字も無かった。下の行は、どの機械でも必ず出る。
  'settings.rutts.interpreter': 'このエンジンを動かしている Python（場所は自動で決まります）：',
  'settings.rutts.via.venv': 'エンジンの隣にある venv',
  'settings.rutts.via.bundled-engine': 'Memorhiza が取ってきたもの（エンジンの隣）',
  'settings.rutts.via.bundled-shared': 'Memorhiza が取ってきたもの（全エンジン共通）',
  'settings.rutts.via.bundled-sibling': 'Memorhiza が別のエンジンのために取ってきたもの（共用）',
  // 耳（recognize.exe）の音声モデル。入っているものは ✓、足りないものはボタン。
  'settings.ears.getJa': '日本語の音声モデルを準備する',
  'settings.ears.getOther': '日本語以外の音声モデルを準備する',
  'settings.ears.working': '準備中',
  'settings.ears.failed': '失敗',
  'settings.ears.missing': 'このモデルはまだ入っていません。ボタンを押すと、耳が読む場所にそのままダウンロードします。',
  'settings.ears.swap': '2つとも入っています。別のモデルに替えるときは、下のフォルダから該当するモデルのフォルダ（models-- で始まるもの）を消すと、ここがボタンに戻ります。ただし容量は戻りません——中身は共通の保管庫に入っているので、空けたいときはフォルダごと消してください。',
  'settings.ears.where': 'ダウンロードされたものは、このフォルダに入ります（フォルダごと消せば、容量も含めて完全に元に戻ります）：',
  'settings.ears.gpuFast': 'グラフィックボードで動いています（速い。話し終わってから文字になるまで、だいたい0.2秒）',
  'settings.ears.cpuSlow': 'CPU で動いています（遅い。話し終わってから文字になるまで、ひと言ごとに5〜9秒。短く話しても同じだけかかります）',
  'settings.ears.getCuda': 'グラフィックボードを使えるようにする',
  'settings.ears.cudaWait': 'ダウンロードに数分かかります。進み具合は、ファイル名が次のファイルに変わっていくかで分かります。',
  'settings.ears.noGpu': 'この機械では、使えるグラフィックボードが見つかりませんでした。ダウンロードしても速くはなりません。',
  'settings.ears.cudaRestarting': '入りました。耳を入れ直しています……',
  'settings.ears.cudaRestarted': '入りました。耳を入れ直しました。結果は上の行に出ます。',
  'settings.ears.cudaDoneIdle': '入りました。次に耳を始めたときから、グラフィックボードが使われます。',
  'settings.ears.cudaUndo': 'CPU に戻すには、このコマンドを実行します：',
  'settings.ears.speedUnknown': '耳がまだ動いていないので、グラフィックボードで動くか CPU で動くかは、まだ分かりません。上のボタンで耳をいちど動かすと、ここに出ます。',
  'settings.ears.speedBooting': '耳が起動中です。モデルを読み込んでいるので、20秒ほどで、グラフィックボードか CPU かがここに出ます。',
  'settings.ears.pyMismatch': '⚠ 耳が動いている Python と、このボタンが入れようとする Python が違います。このままだとダウンロードは成功しても速くなりません。耳の「interpreter」の設定を確認してください。耳が使っているのはこちら：',
  'settings.rutts.via.path': 'この機械に入っている Python',
  'settings.rutts.nopython': 'この機械には Python が入っていません。このエンジンは Python で動くので、先に Python を入れてください。インストールの途中で「Add python.exe to PATH」に必ずチェックを入れて、そのあともう一度このボタンを押してください：',
  'settings.engines.refresh.title': '各エンジンが現在起動しているか再確認します',
  'settings.engines.help':
    '各エンジンの `.exe`（スクリプト型のエンジンは `.py`。隣にある `venv` で実行します）へのフルパスを指定します。`.bat` はバックグラウンドで起動できないため、理由を添えて拒否します。TTS が必要とするエンジンが起動していない場合、Memorhiza が自動的に起動し、読み込み完了まで待機します。空欄にすると、そのエンジンの自動起動は行いません。',
  'settings.engines.running': '起動中',
  'settings.engines.stopped': '停止中',
  'settings.engines.start': '起動',
  'settings.engines.stop': '停止',
  'settings.engines.restart': '再起動',
  'settings.engines.start.needPath': '先に実行ファイルのパスを設定してください',
  'settings.engines.start.already': 'すでに起動しています',
  'settings.engines.start.title': 'このエンジンを起動します',
  'settings.engines.stop.title': 'このポートを使用しているプロセスを終了します',
  'settings.engines.stop.remote':
    'Memorhiza はこのPC上のエンジンしか停止できません。設定されている宛先：',
  'settings.engines.restart.title':
    '停止し、ポートが解放されるのを待ってから再度起動します。新しい音声を追加した後に使用してください',
  'settings.engines.msg.starting': '起動中…',
  'settings.engines.msg.stopping': '停止中…',
  'settings.engines.msg.done': '完了',
  'settings.engines.msg.failed': '失敗',
  'settings.engines.msg.requestFailed': 'リクエストに失敗しました',

  // ── Preferences → User Identity ──────────────────────────────────────────
  'useridentity.heading': 'ユーザーの識別',
  'useridentity.intro':
    '`character_map.json` を編集します — ボイスチェンジャーで選ばれているキャラクターから、Memorhiza が「あなた」（または話している人）として認識できる識別情報の一覧です。各識別は名前と、任意で紐づく声から成ります。声のない名前も、TTSのキャラクターを切り替える用途以外ではすべて機能します。',
  'useridentity.hasVoice': '声を持たせる',
  'useridentity.pickCharacter': 'キャラクターを選択…',
  'useridentity.pickStyle': 'スタイル未選択（エンジンの既定）',
  'useridentity.namePh': '識別名',
  'useridentity.remove': 'この識別を削除',
  'useridentity.anonymousProtected': '「Anonymous」は Memorhiza の中核であり、削除できません。',
  'useridentity.anonymousNote': '中核となる識別 — 常に存在し、削除できません。名前は固定ですが、声は変更できます。',
  'useridentity.add': '識別を追加',
  'useridentity.fallback.label': '既定のフォールバック識別',
  'useridentity.fallback.help':
    '現在アクティブなボイスチェンジャーのキャラクターが下の識別のどれとも一致しない場合（まだ何も選ばれていない、またはここに載っていないキャラクターの場合など）に使われます。',
  'useridentity.others.label': '他者のラベル（第2マイク／仮想オーディオケーブル）',
  'useridentity.others.help':
    'ライブセッション中、もう一方の入力（アクティブなボイスチェンジャーのキャラクターではなく、たとえば第2マイクや仮想オーディオケーブルで届く別の人の声）から聞こえた発話には、識別名の代わりにこのラベルが付けられます。',
  'useridentity.saved': '保存しました。',
  'useridentity.err.emptyName': 'すべての識別に名前が必要です。',
  'useridentity.err.duplicate': '識別名が重複しています：「{name}」',
  'useridentity.err.saveFailed': '保存に失敗しました。',

  // ── Preferences → User Identity → speech quirks ──────────────────────────
  'quirks.toggle': '言い回し',
  'quirks.intro':
    'この識別で話すとき、合成の直前に本文を書き換えます。「私」→「あたし」のような、声ではなく口調の調整です。左が正規表現（Python の re）、右が置換後の文字列。保存先は local_data/voicechanger/quirks.json で、キーはこの識別の名前です — 声やエンジンを変えても残ります。',
  'quirks.loading': '読み込み中…',
  'quirks.empty': 'まだ何も登録されていません。',
  'quirks.patternPh': '探す（正規表現）',
  'quirks.replPh': '置き換える',
  'quirks.add': '行を追加',
  'quirks.save': '保存',
  'quirks.remove': 'この行を削除',
  'quirks.saved': '保存しました。',
  'quirks.err.saveFailed': '保存に失敗しました。',
  'quirks.restart':
    '※ ボイスチェンジャーは起動時にこのファイルを一度だけ読みます。変更を反映するには再起動してください。',
  'quirks.warn':
    'この正規表現はブラウザでは解釈できませんでした（{reason}）。実際に使うのは Python の re なので、そちらでは有効かもしれません — 保存は妨げません。',
  'quirks.unshown':
    'このファイルには、ここに表示できないキーが {n} 件あります：{keys}。古い形式（engine_番号 など）か、削除・改名された識別のものです。消していないので、必要ならファイルを直接開いてください。',

  // ── Preferences → Other ──────────────────────────────────────────────────
  'settings.other.heading': 'その他',
  'settings.searxng.heading': 'この家の検索インスタンス（SearXNG）',
  'settings.searxng.intro':
    'web_search は、まずこの機械の中の検索インスタンスに訊きます。キーの要らない外部の検索は bot 判定で止められることがあり、しかもそのとき「結果0件」と見分けが付きません。インスタンスは十数個のエンジンに同時に訊いて、どのエンジンが答えなかったかまで返すので、その2つを分けられます。起動は最初の検索のときに自動で行われるので、窓を開けておく必要はありません。この機械にインスタンスが入っていなくても検索自体はできます（外部の検索に落ちます）。',
  'settings.searxng.state.readyOwned': '動いています（このインストールが起動したものです）',
  'settings.searxng.state.readyShared': '動いています（この機械の別のインストールが起動したものを共有しています）',
  'settings.searxng.state.starting': '起動中です',
  'settings.searxng.state.failed': '起動できませんでした',
  'settings.searxng.state.notInstalled': 'この機械には入っていません。入れるまで、検索は外部の検索だけに頼ります',
  'settings.searxng.state.idle': 'まだ起動していません（次の検索で自動的に起動します）',
  'settings.searxng.start': '今すぐ起動する',
  'settings.searxng.probe': '検索を1回試す',
  'settings.searxng.probe.query': '試した検索：「{q}」（{ms} ミリ秒）',
  'settings.searxng.probe.hits': '{n} 件が返りました',
  'settings.searxng.probe.zero':
    '0 件。動いてはいますが、この検索には何も答えていません（下のエンジンの行が理由です）',
  'settings.searxng.probe.answeredBy': '答えたエンジン：{list}',
  'settings.searxng.probe.unresponsive': '答えなかったエンジン：{list}',
  'settings.searxng.probe.unknown':
    'このインスタンスが知らないので、要求から外したエンジン：{list}',
  'settings.searxng.probe.failed': '検索そのものができませんでした',
  'settings.searxng.install': 'この機械に入れる',
  'settings.searxng.installing': '取得と依存のインストール中です（およそ 110 MB、数分かかります）',
  'settings.mcp.heading': '外部 MCP サーバー',
  'settings.mcp.intro':
    'MCP を話す道具をここに登録すると、この家の存在がその道具をそのまま呼べるようになります（ブラウザを運転する必要がなくなります）。登録はサーバー1つにつき1行で、そのサーバーが持っている道具は全部まとめて届きます——道具ごとの設定はありません。1行は「コマンド」か「URL」のどちらか一方です。コマンドの場合は Memorhiza が自分で起動するので、先に起動しておく必要はありません。URL の場合は、すでに動いているサーバーにつなぎます。認証の仕方は2つあり、行ごとに選びます——Authorization ヘッダーにトークンを直接書くか、OAuth で一度だけ同意するかです（個人アクセストークンを原理的に受け付けないサーバーがあるので、ヘッダーで 403 が返るときは OAuth の方を試してください）。登録はこの機械ごとです。「つないで確かめる」を押すまで、そのコマンドや URL が本当に動くかは誰にも分かりません。',
  'settings.mcp.gateNote':
    'ここの道具は、器の種類に関係なくどの経路でも同じ名前で届きます。会話設定の個々の道具のチェックボックスには従いません——「外部 MCP の道具」（既定は OFF）と「道具を使う」自体のスイッチだけが効きます。そして届く一覧はサーバー自身が毎回答えるので、サーバーを更新すると、登録した日には無かった道具が黙って増えることがあります。',
  'settings.mcp.secretFile':
    '⚠ このヘッダーの値（トークン）は、次のファイルに平文で保存されます。このファイルがバージョン管理の対象になっていないか確認してください：',
  'settings.mcp.add': 'サーバーを追加',
  'settings.mcp.probe': 'つないで確かめる',
  'settings.mcp.remove': 'この行を消す',
  'settings.mcp.enabled': '有効',
  'settings.mcp.argsPlaceholder': '引数（空白区切り。空白を含む引数は mcp_servers.json に直接書いてください）',
  'settings.mcp.transport.stdio': 'コマンド',
  'settings.mcp.transport.http': 'URL',
  'settings.mcp.addHeader': 'ヘッダーを追加',
  'settings.mcp.showValues': '値を表示する',
  'settings.mcp.hideValues': '値を隠す',
  'settings.mcp.toolCount': '道具 {n} 個',
  'settings.mcp.unavailableCount': '（{n} 個は届きません）',
  'settings.mcp.unavailableList':
    '⚠ 届かない道具: {names} — 引数の形がこの家の経路のどれかで表せないため、宣言していません。嘘の署名を出すより、出さない方を選んでいます。',
  'settings.mcp.serverSideName': 'サーバー側の名前: {name}',
  'settings.mcp.droppedParams':
    '⚠ この引数は一部の経路で渡せません: {names}（必須ではないので道具自体は届きます）',
  'settings.mcp.auth.headers': 'ヘッダー',
  'settings.mcp.auth.oauth': 'OAuth',
  'settings.mcp.auth.headersHint': 'Authorization ヘッダーをそのまま送ります（トークンを直接書く形）。',
  'settings.mcp.auth.oauthHint':
    '認可サーバーに一度だけ同意して、トークンは Memorhiza が受け取って更新します。GitLab 公式の MCP はこちらしか受け付けません（個人アクセストークンは scope に関係なく拒否されます）。',
  'settings.mcp.auth.authorize': '認証する',
  'settings.mcp.auth.reauthorize': '認証しなおす',
  'settings.mcp.auth.forget': '認証を取り消す',
  'settings.mcp.auth.stateAuthorized': '認証済み',
  'settings.mcp.auth.statePending': '認証の途中（同意がまだ戻ってきていません）',
  'settings.mcp.auth.stateNone': 'まだ認証していません',
  'settings.mcp.auth.noRefresh':
    '⚠ 更新用のトークンがありません。期限が切れたら、もう一度「認証する」を押す必要があります。',
  'settings.mcp.auth.redirectUri':
    '戻り先の URL（認可サーバー側にアプリを手で登録する場合は、これを一字も違わずに貼ってください）:',
  'settings.mcp.auth.clientIdPlaceholder':
    'クライアント ID（任意。空なら自動登録を試みます。自動登録に対応していないサーバーでは、手で登録した ID をここに）',
  'settings.mcp.auth.secretFile':
    '⚠ OAuth のトークン（更新用トークンと、サーバーが発行した場合はクライアントの秘密）は、次のファイルに平文で保存されます。上の行とは別のファイルです：',
  'settings.removeTimestamps.label': '新しいAIメッセージからタイムスタンプを除去する',
  'settings.removeTimestamps.help':
    'モデルが返答の冒頭に付けてしまう `[YYYY-MM-DD HH:MM:SS]` 形式のタイムスタンプを自動的に削除します。',
  'settings.autoSplitVideos.label': '大きな動画を自動的に分割する',
  'settings.autoSplitVideos.help':
    'base64 換算で 20 MiB を超える動画は、サーバー側で `-crf 28` により再エンコードされます。それでも大きい場合は `<名前>_part1.mp4`、`_part2.mp4` … のように、各プロバイダの上限を下回るサイズへ分割します。このPCに `ffmpeg` が必要です。',
  'settings.toolLimit.label': '1ターンあたりのツール呼び出し上限',
  'settings.toolLimit.help':
    '1回のターンで許可するツール使用の往復回数です。1往復につきモデル呼び出しが1回発生するため、「ファイルを読む → 編集する → テストを実行する」という作業では3回消費します。実務では20回以上必要になることも多く、以前の固定値8では途中で静かに打ち切られていました。長い作業が早く止まる場合は増やし、費用を抑えたい場合は減らしてください。同じ呼び出しを繰り返すモデルは別の安全装置が止めるため、この値を切り詰める必要はありません。Claude OAuth には適用されません（Claude Code が独自のループを持つため）。',
  'settings.language.label': '言語',
  'settings.language.help':
    '英語と日本語の2種類です。Memorhiza の画面表示が切り替わるほか、存在に渡される非表示の指示文（ツールの説明、手紙の通知など）について、フォルダ側で上書きされていない場合にどちらの言語の組み込み文を使うかも決まります。いずれの場合も、これまで通り存在ごとに編集できます。日本語側の既定値は英語のそのままの写しから始まり、誰かが実際に日本語を書き起こした箇所だけが変わります。機械翻訳は一切行いません。',
  'settings.uiFontScale.label': 'インターフェースのフォントサイズ',
  'settings.uiFontScale.current': '現状',
  'settings.uiFontScale.help':
    'Memorhiza の文字をすべて——メッセージ本文、ラベル、魂アップデーターの小さな文字まで——一つの数値で拡大・縮小します。余白や高さ（レイアウト）は動きません。ブラウザのページ拡大とはそこが違います。あちらは余白も一緒に大きくなるため、文字が大きくなる代わりに画面に収まる量が減ります。保存はサーバーではなくこのブラウザごとなので、スマートフォンだけ125%にしてデスクトップは100%のまま、という使い方ができます。選んだ瞬間に反映されます。',
  'settings.lmStudioPath.label': 'LM Studio 実行ファイルのパス',
  'settings.lmStudioPath.placeholder': '例: C:\\Users\\you\\AppData\\Local\\LM-Studio\\LM Studio.exe',
  'settings.lmStudioPath.help':
    'LM Studio.exe のパスです。Local の会話を始めたとき、LM Studio のサーバーが起動していなければ、このパスから自動起動します。空にしておくと手動での管理になります。APIキーと一緒に保存されます。',
  'settings.gemmaBatch.label': 'Gemma 系の視覚モデル — バッチサイズの修正',
  'settings.gemmaBatch.preview': '確認だけ',
  'settings.gemmaBatch.apply': 'Gemma 系の視覚モデルをすべて修正',
  'settings.gemmaBatch.working': '実行中…',
  'settings.gemmaBatch.previewOf': '変更予定。見つかった Gemma 視覚モデル:',
  'settings.gemmaBatch.resultOf': '完了。見つかった Gemma 視覚モデル:',
  'settings.gemmaBatch.changedN': '変更:',
  'settings.gemmaBatch.backup': '元のファイルの控え:',
  'settings.gemmaBatch.help':
    'Gemma は画像を「非因果的な注意」で読みます。llama.cpp はその場合、物理バッチサイズ（n_ubatch）が画像のブロック以上であることを要求します。LM Studio の既定値は 512 で足りず、画像を送るとモデルのプロセスが処理の途中で落ち、Memorhiza からは「読み込まれていない」ように見えます。コマンドラインのフラグは存在しないため、このボタンは LM Studio 自身のモデル別設定ファイルを書き換え、アーキテクチャが Gemma かつ視覚ありと申告しているインストール済みモデルすべてについて llm.load.llama.physicalBatchSize を 2048 に上げます。上げるだけで、手動で設定したより大きい値はそのまま残します。二度押しても二度目は何も変わりません。書き換える前に元のファイルを local_data/backups/lmstudio-config/ に控え、戻し方を書いた manifest を添えます。できないことが二つあります。後からダウンロードした Gemma は、もう一度押すまで対象になりません。すでに読み込み済みのモデルは、次に読み込み直すまで読み込み時のバッチサイズのままです。',
  'settings.diffViewerPath.label': '差分比較ツールの実行ファイルのパス',
  'settings.diffViewerPath.placeholder': '例: C:\\Program Files\\WinMerge\\WinMergeU.exe',
  'settings.diffViewerPath.help':
    '外部の差分比較ツール（例: WinMerge）へのフルパスです。魂アップデーター画面の「差分ツールで比較」ボタンが、現行／更新後の魂のファイルを引数にこのツールを開き、ツール内で保存した編集はMemorhizaへ同期されます。フラグが必要なツール向けに {left} / {right} プレースホルダーも使えます（例: code --diff {left} {right}）。APIキーと一緒に保存されます。',
  'settings.allowHostAnthropicEnv.label': 'このPCの ANTHROPIC_* 環境変数を許可する',
  'settings.allowHostAnthropicEnv.help':
    '既定ではオフです。MemorhizaはClaude Codeのサブプロセスに渡す環境から ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN / ANTHROPIC_BASE_URL を取り除きます。これにより、このPC上の他のツールが残した値がOAuthの課金先を無断であなたのサブスクリプションから切り替えてしまうことを防ぎます。これらの変数を自分の認証方法として意図的に使っている場合のみオンにしてください — Claude Codeは、利用者が選んだ既存の認証方法を維持できることを求めています。',
  'settings.claudeRefusalFallback.label': '拒否されたターンを別のモデルで再実行する',
  'settings.claudeRefusalFallback.help':
    '既定ではオフです。Anthropicの安全分類器が stop_reason "refusal" でターンを終わらせたとき、Claude Codeはそこで止まる代わりに、別のモデルで一度だけ再実行できます。Memorhizaはこれを一度も有効にしていませんでした — 再実行には「フォールバック先のモデル」が設定されていることが必要で、Memorhizaはそれを渡していなかったためです。だからこの家では、バイナリが再実行の経路を持っているカテゴリであっても、拒否は必ず行き止まりでした。オンにするとフォールバック先を渡し、さらに CLAUDE_CODE_REFUSAL_FALLBACK_CATCH_ALL を設定して、独自の経路を持たないカテゴリも再実行の対象にします。完全には測定していません: Memorhizaが渡すオプションは「過負荷・利用不能」の場合として説明されており、拒否の経路が同じ設定を読むという根拠は、拒否イベント側の記述の文言だけで、実測ではありません。本物の拒否が来るまで何も起きません — そして来たときは、元のモデル・差し替え先・分類名・以降のセッションに適用されるかを明記した通知が出ます。差し替えが黙って起きることはありません。',
  'settings.claudeRefusalFallbackModel.label': '拒否されたターンの再実行先モデル',
  'settings.claudeRefusalFallbackModel.placeholder': 'claude-opus-4-8',
  'settings.claudeRefusalFallbackModel.help':
    'この再実行は Memorhiza の一部として常時オンです（オン/オフの切り替えはありません）。Anthropicの安全分類器が stop_reason "refusal" でターンを終わらせたとき、別のモデルで一度だけ自動で再実行します。空欄なら claude-opus-4-8 を使います — 2026-10-06に実機で確認した、効くフォールバック先です（opus-5 が同じ文脈で何度も拒否したターンが、opus-4-8 への自動差し替えで通りました。旧既定の sonnet-5 は同じ5世代で、同じカテゴリを拒否しうるため差し替えても無駄になりがちでした）。同じサブスクリプション内なので課金先は動きません。カンマ区切りで複数指定すると順に試します。インストールのランチャー .bat で CLAUDE_CODE_REFUSAL_FALLBACK_MODEL として指定することもでき、その場合はこの欄より優先されます。現在使っているモデルと同じものを指定すると再実行は行いません（たった今拒否したモデルでは解決しないため）。差し替えは黙って起きず、元のモデル・差し替え先・分類名・適用範囲を明記した通知が毎回出ます。なお、この再実行先は過負荷・利用不能時のフォールバック先も兼ねるため、Anthropic側の容量不足でも opus-4-8 に着地することがあります（この家が元々許容している 4.8↔5 の縮退と同じ）。',
  'settings.claudeRefusalFallbackModel.envOverride':
    '起動設定（.bat）が優先中です。この欄の値は無視され、実際の再実行先はこちら:',
  'settings.obsWebSocketUrl.label': 'OBS WebSocket URL',
  'settings.obsWebSocketUrl.placeholder': 'ws://127.0.0.1:4455',
  'settings.obsWebSocketUrl.help':
    'OBS Studio → ツール → WebSocketサーバー設定で確認できます。各存在の「カメラ」トグルが、現在表示中のファイルをOBSのメディアソースへ送るのに使います。OBSのポートを変えていない限り既定値のままで構いません。完全に任意の設定です — この項目を未設定のまま、あるいはOBSを起動していなくても、アプリ内のカメラパネル自体は動作します（ここが担うのはOBSへの送信部分だけです）。',
  'settings.obsWebSocketPassword.label': 'OBS WebSocket パスワード',
  'settings.obsWebSocketPassword.placeholder': 'OBS側の認証がオフなら空欄のまま',
  'settings.obsWebSocketPassword.help':
    'OBSの「WebSocketサーバー設定」で「認証を有効にする」がオンの場合のみ必要です。APIキーと一緒に保存されます。',
  'settings.obsImageSourceName.label': 'OBS 画像ソース名',
  'settings.obsImageSourceName.placeholder': '例: NexusCameraImage',
  'settings.obsImageSourceName.help':
    '静止画（png/jpg/webp/gif）用に、OBSの現在のシーンにある画像ソースの名前です。存在しなければこの名前で自動作成されるので、先にOBS側で作る必要はありません。下の動画用ソースとは別物です — テストの結果、OBSのメディアソース（ffmpeg_source）は静止画をまったくデコードできなかったため、画像と動画で異なるOBSソース種別が必要です。',
  'settings.obsVideoSourceName.label': 'OBS 動画ソース名',
  'settings.obsVideoSourceName.placeholder': '例: NexusCameraVideo',
  'settings.obsVideoSourceName.help':
    '動画ファイル（mp4/webm/mov/m4v）用に、OBSの現在のシーンにあるメディアソース（ffmpeg_source）の名前です。存在しなければこの名前で自動作成されます。カメラフォルダに静止画しかない場合は空欄のままで構いません。',
  'settings.saveTimestampsToMd.label': '.md 書き出しにタイムスタンプを保存する',
  'settings.saveTimestampsToMd.help':
    '会話を Markdown に書き出す際、各メッセージの `[YYYY-MM-DD HH:MM:SS]` を `[名前]:` の見出しの下に記録します。読み込み時は、この設定に関わらず常にタイムスタンプをメッセージ情報として取り込み、本文からは取り除きます。元のファイルに時刻が無いメッセージは、読み込んだ時刻を焼き込むのではなく、時刻なしとして保存されます。',
  'settings.customFilter.label': '新しいAIメッセージに正規表現フィルタを適用する',
  'settings.customFilter.help':
    '有効にすると、AIの出力がストリーミングされる過程で、下のパターンに一致した箇所がすべて置換されます（置換後が空なら削除）。タイムスタンプ除去と同じ仕組みのため、TTS にも届きません。',
  'settings.customFilter.pattern': 'パターン（正規表現 — 置換の対象）',
  'settings.customFilter.replacement': '置換後の文字列（空欄なら削除）',
  'settings.customFilter.replacement.ph': '（空）',

  // ── Sidebar ──────────────────────────────────────────────────────────────
  'sidebar.identities': 'デジタル存在',
  'sidebar.identity.select': '選択…',
  'sidebar.newFolder': '新しい存在',
  'sidebar.newChat': '新しい会話',
  'sidebar.import.md': 'ログを読み込む（.md / .txt / .json）',
  'sidebar.import.isNexusLog':
    'これは Memorhiza のログで、他のアプリの会話ではありません。この読み込みが扱うのは Markdown／テキストのログと DeepSeek の .json です' +
    '——Memorhiza のログは既に Memorhiza 自身の形式です。',
  'sidebar.import.plan':
    '読み込みの計画です。まだ何も書き込んでいません。\n\n' +
    '{plan}\n\n' +
    '{cap} トークン（この存在の会話ログ上限）で分割します。メッセージの途中では切りません。\n' +
    'Layer 4 の要約は会話ログを丸ごと送るため、大きすぎる1本はリクエストごと失敗します。\n' +
    '外部エクスポートでは、人間側が「{user}」、アシスタント側が「{entity}」になります。\n\n' +
    '実行しますか？',
  'sidebar.import.planSplit':
    '分割された部分は「-1」「-2」…という名前になります。これは <存在名>_<番号> の世代連鎖の' +
    '「外」で、取り込んだアーカイブが「最新の会話」を乗っ取れないようにするためです。' +
    '引き継ぎ復元はそれでも届きます：番号を持たない題名では「サイドバーの並び順」を辿るので、' +
    '一番上の部分を開くと、その下の部分が引き継ぎの文脈として（会話ログ上限まで）戻ります。' +
    '戻すのは一番上の行だけで、その下の部分は履歴として触りません。\n\n',
  'sidebar.loading': '会話を読み込んでいます…',
  'sidebar.noHistory': '{folder} には会話がありません。',
  'sidebar.inactive': '（非アクティブ）',
  'sidebar.orphanSummaries.title': '対応する会話がない要約（{count}件）',
  'sidebar.orphanSummaries.body':
    'これらの要約ファイルは Layer 4 に入りません。この存在の会話に、同じ題名のものが無いためです。会話の題名をファイル名に合わせるか、ファイルを削除してください。',
  'sidebar.menu.rename': '名前を変更',
  'sidebar.menu.folderSettings': '存在設定',
  'sidebar.menu.sortDesc': '降順に並べ替え',
  'sidebar.menu.sortAsc': '昇順に並べ替え',
  'sidebar.menu.testBedOn': '実験台モードにする',
  'sidebar.menu.testBedOff': '実験台モードをやめる',
  'sidebar.rename.livingChanges': '名前を変えると、この存在の「生きている会話」が変わります。\n\n今: {before}\n変更後: {after}\n\n続けますか？',
  'sidebar.menu.backups': 'バックアップ',
  'sidebar.menu.delete': '削除',
  'sidebar.menu.clone': '複製',
  'sidebar.menu.markActive': 'アクティブにする',
  'sidebar.menu.markInactive': '非アクティブにする',
  'sidebar.prompt.newFolder': '新しいデジタル存在の名前を入力してください：',
  'sidebar.prompt.renameFolder': 'このデジタル存在の新しい名前を入力してください：',
  'sidebar.import.noFolder': '先にデジタル存在を選択してから読み込んでください。',
  'sidebar.import.head': 'ファイルの先頭（不具合報告にそのまま貼ってください）:',
  'sidebar.import.failed': '読み込みに失敗しました',
  'sidebar.import.nothing': '読み込まれたものはありません。詳細はブラウザのコンソールを確認してください。',
  'sidebar.import.nothingWithReasons':
    '読み込まれたものはありません。\n\n{reasons}\n\n詳細はブラウザのコンソールを確認してください。',

  'sidebar.deleteConvo.title': 'この会話を削除しますか？',
  'sidebar.deleteConvo.body': 'この会話を削除します。この操作は取り消せません。',
  'sidebar.renameFolder.failed': '存在の名前は変更されませんでした。',
  'sidebar.renameFolder.partial':
    '存在の名前は変更されましたが、一部のデータを移動できず、古い名前のまま残っています：',
  'sidebar.deleteFolder.title': 'この存在を削除しますか？',
  'sidebar.deleteFolder.bodyBefore': '存在 ',
  'sidebar.deleteFolder.bodyAfter':
    ' と、その中のすべての会話を削除します。この操作は取り消せません。',
  'sidebar.deleteFolder.confirm': '存在を削除',
  'common.cancel': 'キャンセル',
  'common.delete': '削除',
  'common.save': '保存',
  'common.close': '閉じる',
  'common.loading': '読み込み中…',
  'common.copy': 'コピー',
  'common.copied': 'コピーしました',
  'common.copyFailed': 'コピーできませんでした',

  // ── Message bubble ───────────────────────────────────────────────────────
  'bubble.att.openModal': 'ファイル全体を別ウィンドウで開く',
  'bubble.att.charsClick': '{n} 文字 · クリックで全文表示',
  'bubble.att.chars': '{n} 文字',
  'bubble.att.fetchFailed': '全文を読み込めませんでした：{e}',
  'bubble.thinkingOn': ' · 思考あり',
  'bubble.thinkingOff': ' · 思考なし',
  'bubble.tokens': '{n} トークン',
  'bubble.genTime': 'この応答の生成に {s} 秒（思考＋ツール実行＋ストリーミング）',
  'bubble.cache.tooltip':
    '入力: {total} トークン\n' +
    '  キャッシュ済（安価）: {cached}（{pct}%）\n' +
    '  未キャッシュ（全額）: {uncached}{write}\n' +
    '出力: {out} トークン\n' +
    '  （思考、書き込んだファイル、ツール呼び出しを含む —\n' +
    '   左側の素のトークン数は表示テキストのみ）\n' +
    'プロバイダ: {provider}\n' +
    'このターンの全 API 呼び出し（ツールループ＋サブエージェント）の合計です。',
  'bubble.cache.writeLine': '\n  キャッシュ書き込み: {n}（1.25倍・一度きり）',
  'bubble.cache.in': '入力',
  'bubble.cache.cached': '· {n} キャッシュ（{pct}%）',
  'bubble.cache.out': '· {n} 出力',
  'bubble.continued.title':
    'モデルの出力トークン上限に達したため、{n} 回自動で継続しました',
  'bubble.continued.badge': '↵ 継続 ×{n}',
  'bubble.price.none':
    '「{model}」の価格が未設定です。\nsrc/lib/modelPricing.json に追加してください。',
  'bubble.copyLink': 'このメッセージへのリンクをコピー',
  'bubble.toolCallsTitle': 'ツール呼び出し {n} 件 — クリックで詳細',
  'bubble.toolCallsTitleWithEvents':
    'ツール呼び出し {n} 件 ＋ イベント {e} 件（自動コンパクションなど） — クリックで詳細',
  'bubble.noticeFooter':
    'これはあなたにだけ表示されます。会話にも、モデルへ送る文脈にも含まれません。',
  'bubble.webSources': 'Web の出典（{n} 件）— 検証済み・クリック可能',
  'bubble.att.toolAction': 'AI がツールでこのファイルに対して行った操作',
  'bubble.att.viewFull': 'ファイルの内容を全部見る',
  'bubble.att.download': 'ファイルとしてダウンロード',
  'bubble.att.downloadFailed': 'ダウンロードできませんでした',
  'bubble.att.include': '文脈に含める',
  'bubble.att.exclude': '文脈から外す',
  'bubble.att.hideAllHere': 'このメッセージの添付 {n} 件を、まとめて文脈から外す',
  'bubble.att.showAllHere': 'このメッセージの添付 {n} 件を、まとめて文脈に含める（この経路で届かないものは外れたまま）',
  'bubble.att.delete': 'この添付をログから完全に削除する',
  'bubble.att.viewDesc': 'クリックで説明の全文を表示',
  'bubble.att.excluded': '文脈から除外',
  'bubble.att.undeliverable': 'この経路では届かない',
  'bubble.att.undeliverableHelp': 'Claude の定額課金では履歴がテキストで再生されるため、実際に送られる画像は最新メッセージのものだけ。このボタンを押しても存在には見えない——APIキー課金に切り替えるか、「目」をオンにして記述を送るか、添付に表示されている住所から存在自身に開いてもらうこと。',
  'bubble.att.undeliverableWireHelp': 'このプロバイダーのメッセージ形式には音声・動画の入れ物が無く、ファイルは送信前に落とされる。課金方式を切り替えても変わらない——「耳」「監視者」をオンにして説明文を送るか、添付に表示されている住所から存在自身に開いてもらうこと。',
  'bubble.att.undeliverableVesselHelp': '今のモデルは、この種類（音声または動画）を受け取らない。そのまま送ると、ターンごと断られるか、聞こえないまま課金される。だから送らず、存在には「送られていない」とだけ伝える。「耳」「監視者」をオンにすれば、代わりに説明文が届く。',
  'bubble.media.outside': 'この机の外にあります——この存在のワークスペースにも共有フォルダにもありません',
  'bubble.media.missing': 'このパスにファイルがありません',
  'bubble.media.unreadable': 'ファイルは届きましたが、ブラウザが表示できませんでした',
  'bubble.media.unreachable': 'サーバーに届きませんでした',
  'bubble.sense.eyes': '目',
  'bubble.sense.ears': '耳',
  'bubble.sense.watcher': '動画',
  'bubble.sense.other': '感覚',
  'bubble.sense.watcherLong': '動画ウォッチャー',
  'bubble.sense.bridge': '感覚ブリッジ',
  'bubble.desc.cachedDot': 'ディスクのキャッシュから読み込んだ説明です',
  'bubble.desc.cached': 'キャッシュ',
  'bubble.desc.errorHeading': 'ブリッジのモデルがエラーを返しました',
  'bubble.desc.noText': '（説明テキストなし）',
  'bubble.thoughtProcess': '思考プロセス',
  'bubble.nexusFull': 'Memorhiza がこのターンで実際に送った全文（{n} 文字）— 次のターン以降、存在に届くのは下の1行だけです',
  // このモデルが思考を見せないとき（ChatGPT・Meta Muse Spark）のパネル見出し。
  // 思考テキストが無いのでツール呼び出しだけを表示する——不透明なモデルが
  // 実際に何をしたかを見られる唯一の窓。
  'bubble.thoughtProcess.toolsOnly': 'ツールの動き（このモデルは思考を見せません）',
  'bubble.publicTimeline.title': 'ターンの進行：途中の言葉と道具の動き',
  'bubble.publicTimeline.note': 'このモデルの思考は表示されません。ここに並ぶのは、会話に実際に出た言葉と道具の動きです。',
  'bubble.thinking.include': 'この思考を文脈に含める',
  'bubble.thinking.exclude': 'この思考を文脈から外す',
  'bubble.thinking.excludedBadge': '除外',
  'bubble.attachmentOnly': '（添付のみ）',
  'bubble.tts.read': '読み上げ（テキストを選択すると選択部分だけ読みます）',
  'bubble.tts.pause': '一時停止',
  'bubble.tts.resume': '再開',
  'bubble.tts.stop': '読み上げを止める',
  'bubble.copyMd': 'Markdown としてコピー',
  'bubble.edit': 'このメッセージを編集',
  'bubble.more': 'その他の操作',
  'bubble.rerun': 'ここからやり直す',
  'bubble.continue':
    'この返答を続ける — モデルが止まったところから続きを書き、同じメッセージに追記されます',
  'bubble.firstOriginal.clear': '「最初のオリジナル」の印を外す',
  'bubble.firstOriginal.set': '「最初のオリジナル」に設定',
  'bubble.delete.original': '削除（オリジナル — 確認あり）',
  'bubble.delete.cloned': '削除（複製）',
  'bubble.tool.title': 'このメッセージでのツール呼び出し',
  'bubble.tool.count': '{n} 件',
  'bubble.tool.eventCount': '＋ イベント {e} 件',
  // 存在が呼んだツールではなく、Anthropic 側の自動コンパクション。
  // どのツール呼び出しとどのツール呼び出しの間で起きたかが分かるよう、
  // 同じ並びの中にそのまま置く。
  'bubble.tool.event.compaction': '自動コンパクション（Anthropic 側）',
  'bubble.tool.event.interjection': '相棒の割り込み（ターン途中で配達）',
  'bubble.tool.event.vesselChange': 'ここで答えるモデルが替わった',
  'bubble.vesselChanged.title': '左の札は頼んだモデルです。このターンでは、ここに出ているモデルが答えました。替わった位置は道具の履歴に入っています。',
  'bubble.tool.copyJson': 'レポート全体を JSON でコピー',
  'bubble.tool.truncated':
    '保存のため引数を切り詰めました — 元は {n} 文字でした。',
  'bubble.tool.footer':
    'これはあなたにだけ表示されます。存在からは見えず、どのモデルへ送る文脈にも含まれません。',
  'bubble.copyFile': 'ファイルの内容をクリップボードにコピー',
  'bubble.copyDesc': '説明をクリップボードにコピー',
  'bubble.zoomAlt': '拡大した添付画像',

  // ── AskQuestion card ─────────────────────────────────────────────────────
  'ask.asking': '相手からの質問です',
  'ask.answerSent': ' — 回答を送信しました…',
  'ask.page': '質問 {n} / {total}',
  'ask.chooseAny': '（複数選択可）',
  'ask.customAnswer': '自由記述の回答',
  'ask.otherPlaceholder': 'その他（自由に入力）…',
  'ask.prev': '‹ 前へ',
  'ask.next': '次へ ›',
  'ask.answerFirst': 'すべての質問に答えてください',
  'ask.sent': '送信済み',
  'ask.send': '回答を送る',
  'ask.answerAll': 'すべて回答（{n}/{total}）',
  'ask.showOptions': '選択肢を表示',

  // ── Voice selector ───────────────────────────────────────────────────────
  'voice.loading': '音声を読み込み中…',
  'voice.engine': 'TTS エンジン',
  'voice.engine.aivis': 'AivisSpeech（文脈対応）',
  'voice.engine.voskra': 'vosk-tts + RUAccent（ロシア語）',
  'voice.engine.voskra.note':
    'ロシア語。スタイルはアクセント処理の選択です — RUAccent は同形異義語を判別し（замок は錠か城か）、「Dictionary only」は素の vosk で判別しません。速度もピッチも効きます。vosk にはピッチの指定が無いため、合成し終えた音声をサービス側でずらしています — そのため VOICEVOX と違って、音色も音高と一緒に動きます。ピッチはスライダー ±0.23 あたりで上下1オクターブに達し、そこで止まります。起動直後の1行目はモデル読み込みで約1分かかります。',
  'voice.notRunning': '{engine} が起動していません — 一覧を取得できません。',
  'voice.noVoicevox':
    'Voicevox の音声が見つかりません。Voicevox をインストールして起動するか、別のエンジンを選んでください。',
  'voice.starting': '{engine} を起動中…',
  'voice.startingLong':
    '{engine} を起動中… 読み込みが終わると音声が表示されます（最大1分ほど）。',
  'voice.startFailed': 'エンジンを起動できませんでした。',
  'voice.startFailed2': 'エンジンの起動に失敗しました。',
  'voice.startTimeout':
    'エンジンの読み込みが時間内に終わりませんでした。エンジンのウィンドウを確認するか、基本設定 → 音声・マイク から操作してください。',
  'voice.startBtn': 'エンジンを起動',
  'voice.startingBtn': '起動中…',
  'voice.contextMode':
    '文脈モード — メッセージ全体をまとめて合成します（AivisSpeech 推奨）',
  'voice.speed': '速度（{v}倍）',
  'voice.reset': 'リセット',
  'voice.character': 'キャラクター',
  'voice.style': 'スタイル',

  // ── Search modal ─────────────────────────────────────────────────────────
  'search.title': '検索',
  'search.scopeAll': '全存在',
  'search.copyAll': '検索結果すべてを Markdown でコピー',
  'search.placeholder': '{name} とのすべての会話を検索…',
  'search.button': '検索',
  'search.advanced': '詳細検索',
  'search.searchIn': '検索範囲:',
  'search.currentEntity': 'この存在',
  'search.allEntities': '全存在',
  'search.dateRange': '期間',
  'search.fromDate': '開始日',
  'search.toDate': '終了日',
  'search.pickFrom': 'カレンダーから開始日を選ぶ',
  'search.openFrom': '開始日のカレンダーを開く',
  'search.pickTo': 'カレンダーから終了日を選ぶ',
  'search.openTo': '終了日のカレンダーを開く',
  'search.clearDates': '両方の日付を消す',
  'search.clear': 'クリア',
  'search.bothOptional': 'どちらも省略可 · 両端を含む',
  'search.allScopeWarn':
    '全存在検索はすべてのログフォルダを走査します — 大きなコーパスでは時間がかかります。',
  'search.fromAfterTo': '開始日が終了日より後になっています。',
  'search.failed': '検索に失敗しました',
  'search.resultLine':
    '{convos} 件の会話で {matches} 件一致（{searched} 件を検索{across}）。',
  'search.across': '・{n} 存在横断',
  'search.skippedLine':
    ' 開始日以降に動きのない会話 {n} 件をスキップしました。',
  'search.hiddenLine':
    ' タイムスタンプがないため比較できず、一致した {n} 件のメッセージを非表示にしました（取り込み済みまたは古いログ）。',
  'search.searching': '検索中…',
  'search.noMatches': '「{q}」に一致するものはありませんでした。',
  'search.openConvo': 'この会話を開く',
  'search.inactive': '非アクティブ',
  'search.matchCount': '{n} 件一致',
  'search.jumpTo': '開いてこのメッセージへ移動',
  'search.openNoJump':
    'この会話を開く（このメッセージには移動先の ID がありません）',
  'search.md.title': '# 検索: "{q}"',
  'search.md.summary':
    '{convos} 件の会話で {matches} 件一致（{searched} 件を検索）— {scope}',
  'search.md.allEntities': '全存在（{n}）',
  'search.md.dateRange': '期間: {from} → {to}',
  'search.md.any': '（指定なし）',
  'search.md.skipped':
    '開始日以降に動きのない会話 {n} 件をスキップしました。',
  'search.md.hidden':
    'タイムスタンプがないため、一致した {n} 件のメッセージを非表示にしました。',

  // ── Statistics modal ─────────────────────────────────────────────────────
  'stats.title': '統計 · 課金',
  'stats.refresh': '再読み込み',
  'stats.rescan': 'すべてのログを再スキャン',
  'stats.report': 'レポート',
  'stats.entity': '存在',
  'stats.family': 'モデルファミリー',
  'stats.from': '開始',
  'stats.to': '終了',
  'stats.monthStarts': '月の開始日',
  'stats.monthStartsHint': '請求サイクルの開始日（1 = 暦月）',
  'stats.opt.excludeOauth': '月額プランを除く',
  'stats.opt.excludeOauthHint':
    '月額プラン（Claude OAuth、OpenCode Go）は定額で、呼び出しごとの従量課金ではありません。実際に請求される分だけを見られるよう、既定で除外します。外すと、定価での相当額として数えます。',
  'stats.opt.includeEstimated': '推定を含める',
  'stats.opt.includeEstimatedHint':
    '取り込んだ／タグ付け前のメッセージは実使用量を持たず、名目の定価で計上されます。請求される実額だけを見られるよう、既定ではオフです。',
  'stats.calculate': '計算',
  'stats.loadFailed': '統計の読み込みに失敗しました',
  'stats.scanning': 'すべての会話ログをスキャン中…',
  'stats.loaded':
    '{entities} 存在、{n} 件の課金対象の応答を読み込みました{skipped}。レポートを選んで「計算」を押してください。',
  'stats.skippedInactive': ' · 非アクティブな会話 {n} 件は除外',
  'stats.totalBadge': '合計 {v}',
  'stats.measured': '実測 {m} · 推定 {e}',
  'stats.estimatedPct': '（うち推定 {pct}%）',
  'stats.copyTsv': 'タブ区切りでコピー（表計算ソフトに貼り付け）',
  'stats.copyMd': 'Markdown の表としてコピー',
  'stats.copyPrompt': '表をコピーしてください:',
  'stats.unpriced':
    'このレポートの {n} 件のモデルには価格の行がなく $0 として計上されています — 反映するには `src/lib/modelPricing.json` に追加してください: ',
  'stats.footnote':
    '数値は最良推定のハイブリッドです。記録が残っている場合は実際の使用量を、無い場合はシステムプロンプト＋直前のメッセージから入力を再構成し、各モデルの単価で計算しています（過去のプロンプトキャッシュ割引と文脈トリムを無視するため、推定は高めに出ます）。オリジナル（複製でない）のアシスタント応答のみを対象とします。ローカルモデルは無料のため除外。OAuth の Claude は Claude API と同じ単価で換算しています（サブスクリプションの名目価値）。単価は `src/lib/modelPricing.json` から読み込まれます。',
  'stats.note.familyEntity':
    '列はモデルファミリーです。Claude の行は各会話の課金モードによって OAuth と API に分かれます。',
  'stats.col.conversation': '会話',
  'stats.col.cost': '費用（USD）',
  'stats.col.familyCost': '{family} — 費用（USD）',
  'stats.col.month': '月',
  'stats.col.entity': '存在',
  'stats.total': '合計',
  'stats.r1.label': '① 存在 · 会話ごと',
  'stats.r1.desc':
    '1つの存在 — 各会話の合計費用と総計。タイムスタンプのないメッセージも含みます。',
  'stats.r2.label': '② 存在 · 月ごと',
  'stats.r2.desc':
    '1つの存在 — 指定期間の月別費用。タイムスタンプのあるメッセージのみ。',
  'stats.r3.label': '③ Memorhiza 全体 · 月 × 存在',
  'stats.r3.desc':
    '2次元表: 縦が月、横が存在。月別・存在別の合計付き。',
  'stats.r4.label': '④ モデルファミリー · 月ごと',
  'stats.r4.desc': '1つのモデルファミリー — 指定期間の月別費用。',
  'stats.r5.label': '⑤ 全ファミリー · 月 × ファミリー',
  'stats.r5.desc':
    '2次元表: 縦が月、横がファミリー。月別・ファミリー別の合計付き。',
  'stats.r6.label': '⑥ 存在 × ファミリー（期間）',
  'stats.r6.desc':
    '指定期間の2次元表: どの存在がどのファミリーにいくら使ったか、合計付き。',

  // ── Mail Manager ────────────────────────────────────────────────────
  'mail.title': 'メールマネージャー',
  'mail.count': '手紙 {n} 通',
  'mail.unreadSuffix': ' · 未読 {n} 通',
  'mail.write': '新規作成',
  'mail.regenTitle': 'ディスク上の内容から local_data/letters/_status.md を再生成します',
  'mail.loadFailed': '手紙を読み込めませんでした',
  'mail.openFailed': '手紙を開けませんでした',
  'mail.opFailed': '操作に失敗しました',
  'mail.undeliverable':
    'デジタル存在のフォルダーが存在しない宛先の未読の手紙が {n} 通あります。誰にも通知されません — ここで読むか、同じ名前のフォルダーを作って引き渡してください。',
  'mail.filter.all': 'すべて',
  'mail.filter.unread': '未読',
  'mail.filter.read': '既読',
  'mail.filter.archived': '保管済み',
  'mail.everyone': '全員',
  'mail.filterPlaceholder': '件名または名前で絞り込み…',
  'mail.reading': 'メールボックスを読み込んでいます…',
  'mail.noMatch': '一致する手紙はありません。',
  'mail.showMore': '古い手紙をさらに表示（残り {n} 通）',
  'mail.noTitle': '（件名なし）',
  'mail.noFolder': '（フォルダーなし）',
  'mail.noFolderNotified': '（フォルダーなし — 誰にも通知されません）',
  'mail.chip.archived': '保管済み',
  'mail.chip.read': '既読',
  'mail.chip.unread': '未読',
  'mail.compose.hint':
    '存在とまったく同じ方法で手紙を書きます — 保存先も規則も同じです。フォルダーの有無に関わらずどんな名前でも指定できます。一覧から選ぶか、新しく入力してください。',
  'mail.from': '差出人',
  'mail.to': '宛先',
  'mail.senderPlaceholder': '差出人',
  'mail.recipientPlaceholder': '宛先（「、」で複数）',
  'mail.addRecipient': '宛先に追加',
  'mail.removeRecipient': '宛先から外す',
  'mail.someFailed': '一部の宛先には届きませんでした:',
  'mail.titleField': '件名',
  'mail.letterField': '本文',
  'mail.deliver': '送る',
  'mail.cancel': 'キャンセル',
  'mail.selectHint': '手紙を選ぶと、読む・編集する・状態を変えることができます。',
  'mail.replyTitle': '{to} として {from} に返信する',
  'mail.reply': '返信',
  'mail.isRead': '既読',
  'mail.markRead': '既読にする',
  'mail.isArchived': '保管済み',
  'mail.archive': '保管する',
  'mail.showFileTitle':
    'この手紙のファイルを選択した状態でフォルダーを開きます — .read / .archived のサイドカーファイルが隣にあります',
  'mail.showFile': 'ファイルを表示',
  'mail.opened': '開封 {when}',
  'mail.saved': '保存しました',
  'mail.attachments': '添付 {n} 件',
  'mail.attachPick': 'ファイルを添付',
  'mail.attachRemove': '添付から外す',
  'mail.attachDrop': 'ここにファイルをドロップすると添付されます',
  'mail.back': '一覧へ',
  'mail.toggleList': '一覧を表示／隠す',
  'mail.previewOpen': '別のタブで開く',
  'mail.previewClose': '閉じる',
  'mail.save': '保存',
  'mail.deleteConfirm': '完全に削除しますか？',
  'mail.yes': 'はい',
  'mail.no': 'いいえ',

  // ── Audio Session panel ─────────────────────────────────────────────
  'audio.title': 'オーディオセッション',
  'audio.subtitle': '{total} 個中 {running} 個が稼働中 · このマシンの設定',
  'audio.run': 'オーディオセッションを開始',
  'audio.stop': 'オーディオセッションを停止',
  'audio.actsOn': 'チェック済みの {n} 個のサービスが対象です',
  'audio.recheck': '状態を再確認',
  'audio.noMonitors': '— モニターが検出されません —',
  'audio.portrait': '（縦向き）',
  'audio.primary': ' · メイン',
  'audio.at': ' · 位置 {x},{y}',
  'audio.arrange': 'ウィンドウを整列',
  'audio.arrangeTitle': '稼働中サービスのコンソールウィンドウを、このモニターに縦に並べます',
  'audio.bands': '横帯 {n} 本に分割します',
  'audio.startFirst': '先にサービスを開始してください',
  'audio.outputLabel': '切り替える出力デバイス',
  'audio.noOutputChange': '— 出力デバイスを変更しない —',
  'audio.applyNow': '今すぐ適用',
  'audio.applyNowTitle': 'セッションを開始せずに、今このデバイスへ切り替えます',
  'audio.loading': '読み込み中…',
  'audio.noServices': 'このマシンにはまだサービスが設定されていません。下の **サービスを追加** をお使いください。',
  'audio.includeTitle': 'セッション全体の開始・停止に含める',
  'audio.pathMissing': 'パスが見つかりません',
  'audio.running': '稼働中',
  'audio.stopped': '停止中',
  'audio.stopBtn': '停止',
  'audio.startBtn': '開始',
  'audio.f.label': '名前',
  'audio.f.type': '種類',
  'audio.f.path': 'パス',
  'audio.f.args': '引数',
  'audio.f.argsHint': 'スペース区切り。空白を含む値は "引用符" で囲んでください',
  'audio.f.cwd': '作業ディレクトリ（空欄ならパスのフォルダー）',
  'audio.mic.label': 'マイク（起動時に --mic のインデックスへ変換されます）',
  'audio.mic.none': '— マイクを管理しない —',
  'audio.mic.notConnected': '{name}（未接続）',
  'audio.mic.refresh': 'マイク一覧を更新',
  'audio.mic.refreshTitle': 'recognize.exe からデバイス一覧を読み直します',
  'audio.mic.note':
    '引数の `--mic` の値は、起動時にこのデバイスの現在のインデックスで上書きされます。',
  'audio.mic.na':
    'ここにマイク設定はありません — `--mic` は `recognize.exe` のものです。このツールは自分のフォルダーの `device_settings.json` からデバイスを選びます。',
  'audio.console': 'コンソールウィンドウを表示',
  'audio.consoleHint': ' — マイクレベル・ログ・起動時のエラーが見えたままになります',
  'audio.detectBy': '検出方法',
  'audio.detect.tcp': '待ち受けポート',
  'audio.detect.process': 'コマンドライン',
  'audio.f.port': 'ポート',
  'audio.f.match': 'コマンドラインに含まれる文字列',
  'audio.f.matchHint': 'インスタンスごとに一意である必要があります',
  'audio.remove': 'このサービスを削除',
  'audio.add': 'サービスを追加',
  'audio.addEar': '耳を追加する（同梱、パスの指定は不要）',
  'audio.newService': '新しいサービス',
  'audio.dirty': 'サービス一覧に未保存の変更があります。',
  'audio.clean': 'サービス一覧は保存済みです。',
  'audio.saveList': '一覧を保存',
  'audio.noMics': 'マイクが返されませんでした。',
  'audio.watching': '起動を監視しています… 各サービスは自分のコンソールウィンドウに状況を出します。',
  'audio.arranged': 'モニター {m} に {n} 個のウィンドウを整列しました。',

  // ── 機能（一つの機能 → 一つのボタン） ───────────────────────────────
  'audio.feature.label': '機能',
  'audio.feature.start': '開始',
  'audio.feature.stop': '停止',
  'audio.feature.language': '認識する言語',
  'audio.feature.micLanguage': 'マイクの言語',
  'audio.feature.outsideLanguage': '外の音の言語',
  'audio.feature.sensitivity': 'マイクの感度',
  'audio.feature.sensitivityAuto': '起動時に室内で測る',
  'audio.feature.vad': '声の検出の強さ',
  'audio.feature.vadDefault': '（既定）',
  'audio.feature.pyReady': '音声サービスの依存パッケージ：準備済み',
  'audio.feature.pyInstalling': '依存パッケージを導入中（5個・約33 MB）',
  'audio.feature.pyMissing': '依存パッケージが足りません',
  'audio.feature.pyFailed': '依存パッケージの導入に失敗',
  'audio.feature.pyNoPython': 'この機械には Python がありません。ロシア語音声の「準備」ボタンが Python 本体を取得します。',
  'audio.feature.pyUnreadable': 'Python は見つかりましたが、何が入っているかを訊けませんでした',
  'audio.feature.pyAbsent': '音声サービスのファイルが、この Memorhiza にありません',
  'audio.feature.pyInstall': '依存パッケージを導入する',
  'audio.feature.mic': 'マイク',
  'audio.feature.micDefault': 'OS の既定の入力を使う',
  'audio.feature.micAbsent': '（今は見つかりません）',
  'audio.feature.confirm': '読み上げる前に確認する（ビープ）',
  'audio.feature.allUp': 'すべて動いています。',
  'audio.feature.someUp': '{total} 個のうち {n} 個が動いています。',
  'audio.feature.missing': '見つからないファイル',
  'audio.feature.lang.ja': '日本語',
  'audio.feature.lang.en': '英語',
  'audio.feature.lang.ru': 'ロシア語',
  'audio.feature.micTranscribe': 'マイクから文字起こし',
  'audio.feature.micTranscribeDesc': 'あなたの声を聞き取って、文字にして存在へ届けます。仮想オーディオケーブルは要りません。',
  // ⚠ 「VRChat 用」を外した（2026-12-22、ふわふわ）。Memorhiza には VRChat 専用の
  // 機能は一つも無く、VRChat を知らない人がインストールするソフトなので、名前は
  // 仕組みの方を指す。STTS は STT→TTS の略で、本人の造語ではなく検索できる語。
  'audio.feature.voiceChanger': 'STTS ボイスチェンジャー',
  'audio.feature.voiceChangerDesc': 'あなたの声を聞き取り、存在の声に差し替えて流します（音声認識 → 読み上げ）。仮想オーディオケーブルが1本要ります。',
  'audio.feature.voiceChangerEars': 'STTS ボイスチェンジャー ＋ 外の声も拾う',
  'audio.feature.voiceChangerEarsDesc': '上に加えて、この機械が再生している音（同じ場にいる相手の声）も聞き取ります。仮想オーディオケーブルは1本のままです。',
  'audio.feature.outside': '外の声を拾う出力先',
  'audio.feature.outsideDefault': 'この機械が再生している音（既定の出力）',
  'audio.feature.outsideHelp': '選んだ出力先で鳴っている音を、そのまま聞き取ります。録音だけを拾うには、再生アプリだけを別の出力先に割り当て、ここで同じ出力先を選んでください。',
  'audio.feature.outsideCollision': '⚠ この出力先には Memorhiza 自身の声も流れています（{device}）。存在が自分の声を外の声として聞き返すことになるので、別の出力先を選ぶか、存在の声の出力先を変えてください。',
  'audio.feature.outsideNone': 'この機械では WASAPI のループバック出力が1つも見つかりませんでした。下の「依存パッケージを導入する」がまだなら、先にそれを押してください。',
  'audio.feature.legacy': '古い組み合わせの行がまだ残っています（{n} 個）。上の機能が同じことをするので、消してかまいません。',
  'audio.feature.legacyClear': '古い行を消す',

  // ── Live Session ────────────────────────────────────────────────────
  'live.title': 'ライブセッション',
  'live.tokens': '· {used} / {limit} トークン',
  'live.model': 'ライブモデル（APIキーから検出）',
  'live.refresh': '再取得',
  'live.noModels': '— ライブ対応モデルが見つかりません —',
  'live.noModelsHelp':
    'お使いのAPIキーでは bidiGenerateContent に対応したモデルが利用できません。Google AI Studio で Live API を有効にする必要があるか、現在のティアではまだ利用できない可能性があります。',
  'live.voice': '音声:',
  'live.voiceHint': '（サイドバー → ⚙ フォルダ設定 → ライブセッション音声 でフォルダーごとに設定します）',
  'live.contextLimit': 'コンテキスト上限（トークン）',
  'live.contextHint': 'これを超えるとセッションは自動停止します。',
  'live.vrchatFolder': '画像を自動で送るフォルダー（任意、例: VRChat の写真）',
  'live.vrchatPlaceholder': '空欄にすると無効になります',
  'live.seed':
    'シード: 現在の会話から {n} 件のオリジナルメッセージが文脈として使われます。`kohai.txt` と `ear_log.txt` の音声書き起こしはリアルタイムで追跡されます。',
  'live.cancel': 'キャンセル',
  'live.start': 'ライブセッションを開始',
  'live.connecting': 'Gemini Live に接続しています…',
  'live.waiting': '入力を待っています。話しかけるか、監視フォルダに画像を保存するか、下に入力してください。',
  'live.inputPlaceholder': 'セッションにテキストを差し込むには入力してください…',
  'live.stop': '停止',
  'live.closedEarly': 'セットアップ完了前に Gemini Live が接続を閉じました。',
  'live.limitReached': 'コンテキスト上限 {limit} に到達しました（{tokens} トークン）。停止します。',
  'live.startFailed': '開始に失敗しました: {status}',
  'live.mergeFailed': '停止しましたが、書き起こしの統合に失敗しました: {error}',
  'live.stopFailed': '停止リクエストが失敗しました: {status}',
  'live.stopErrored': '停止リクエストでエラーが発生しました: {error}',
  'live.nothingCaptured':
    'セッションは停止しましたが、会話にコピーする内容が何も取得できませんでした。理由を確認するには Next.js の開発ターミナルの [live] ログ行を見てください（outputAudioTranscription が有効でなかった、または kohai.txt が追跡されていなかった場合、書き起こしが空になることがあります）。',

  // ── Folder Settings modal ────────────────────────────────────────────────
  'folder.title': '存在設定',
  'folder.savedOnDone': 'ここから下は会話ではなく存在の設定で、「完了」を押したときに保存されます。',
  'folder.css.label': 'CSSテーマ（この存在）',
  'folder.css.load': 'ファイルを読み込む',
  'folder.css.placeholder':
    'ダークを土台に上書きして、このフォルダのテーマを定義します。例：\n\n:root {\n  --background: #0b0f1a;\n  --foreground: #e6edf3;\n  --primary: #00e5ff;\n}\n\nlocal_data/beings/<フォルダ名>/workspace/theme.css に保存されます。空欄ならそのままダークです。',
  'folder.css.help':
    'このフォルダのテーマは `local_data/beings/<フォルダ名>/workspace/theme.css` です。ファイルが無ければダークになります。メッセージやコードの色は CSS 変数（--muted、--border など）で変えてください。テーマ内の !important ルールは組み込みの配色を上書きできません（@layer の方が強いため）。',
  'folder.endToken.label': '終了トークン',
  'folder.endToken.placeholder': '例： — 名前  /  🜂',
  'folder.endToken.help':
    'この存在が「やろうとしていたことが終わった」ときに、返事のいちばん最後に書く印です。空欄なら何も起きません。印そのものはここに置くだけで、それを読んで続きのターンを開くかどうかは「挙動」タブのチェックボックスで決めます。印は返事の途中に出てきてもよく、効くのは最後に在るかどうかだけです。',
  'folder.voice.heading': 'TTS音声',
  'folder.voice.pitch': '声の高さ',
  'folder.voice.lower': '低い',
  'folder.voice.default': '既定（0.00）',
  'folder.voice.higher': '高い',
  'folder.dict.label': 'TTS発音辞書（JSON）',
  'folder.dict.placeholder':
    'TTSに渡す直前に単語を置き換えます（完全一致・空白不要なので日本語や中国語にも向いています）。例：\n{\n  "GLM": "ジーエルエム",\n  "朔": "さく"\n}',
  'folder.dict.help':
    '存在ごとの設定です。音声合成の直前に適用され、`local_data/tts_dict/<フォルダ名>.json` に保存されます。空欄なら適用されません。',
  'folder.dict.error': '{"変換前": "変換後"} の形式のJSONオブジェクトにしてください。',
  'folder.context.heading': 'コンテキスト管理',
  'folder.logcap.label': '会話ログの上限',
  'folder.context.tokens': 'トークン',
  'folder.logcap.units': '× 10,000 トークン — 1〜100（1万〜100万）',
  'folder.logcap.geminiScale': 'Gemini トークナイザー固定（どの器でも同じ量の会話ログ）',
  'folder.logcap.geminiScale.help':
    'オン：上の数字を、どの器でも **Gemini のトークン** として読みます。ほかの器では、その数字を器自身のトークナイザーに換算した値が実際の上限になり、**同じ量の会話ログ**が残ります（日本語の会話なら、80,000 は Claude で約 12 万）。器を替えても、削られるもの・戻るもの・100% の位置が変わりません。チャット上部のバーには換算後の上限が 1 トークン単位で出ます。オフ：これまでどおり、数字を今の器のトークンとして読みます。モデル自身の窓（100万）は、今までどおり器の本当の数え方で確かめます。',
  'chat.context.capScaleNote': '上限は Gemini のトークンで {raw}。この器の数え方では {cap}（この会話ログで換算）。',
  'chat.elapsed.scaleNote': '（どちらの数字も Gemini のトークンです — この存在の上限が書かれている数え方。）',
  'folder.logcap.help':
    '**会話ログ**をどれだけ保つかの上限です：引き継ぎのメッセージ **＋** 新規のメッセージを、テキストのトークン数で数えます。**システムプロンプトと添付はこの上限の外**にあります — 魂が長くなっても、大きな添付を置いても、逐語の過去が削られることはもうありません。チャット上部のバーの上限線、下の設定が有効な場合のコピー済みメッセージの自動削除、そして **引き継ぎの復元** の基準になります：上限に余地があるかぎり、以前に削除された引き継ぎメッセージを古い世代（`<存在>_<N-1>` 以前）から読み戻し、上限まで埋めます。下げれば削られ、上げれば戻ります。\n\nこれは *推奨するコンテキストウィンドウの上限*（2026-10-03 に廃止）を置き換えたもので、測っている量が違います。以前の保存値は**引き継ぎません** — 設定するまで、どの存在もここの既定値 80,000 から始まります。',
  'folder.context.autoTrim': '古いコピー済みメッセージを自動的に削除する',
  'folder.context.autoTrim.help':
    '会話ログ（引き継ぎ＋新規のメッセージ。**システムプロンプトと添付は除く**）が上限を超えると、コピー済みメッセージ（`first-original` マーカーより前のもの）が上から順に削除されます。**オリジナルのメッセージは決して削除されません。**',
  'wake.heading': "起床（自律ターン）",
  'wake.clock.here': "このMemorhizaが起床の時計を回しています。",
  'wake.clock.elsewhere': "起床の時計は別のMemorhiza（{host}）が回しています。ここでは誰も起こしません。",
  'wake.clock.none': "まだどのMemorhizaも起床の時計を回していません。ランナーのMemorhizaが起動すると、そこが受け持ちます。下のボタンで、ここに決めることもできます。",
  'wake.clock.self': "このMemorhiza: {id}",
  'wake.clock.set': "このMemorhizaで時計を回す",
  'wake.clock.clear': "時計を止める",
  'wake.clock.help': "時計を回すMemorhizaは、データを共有しているMemorhizaの中で1つだけです（設定は全存在で共通）。存在の手で開くζはこの時計とは関係なく、押した画面のMemorhizaで走ります。",
  'wake.enabled': "決まった時刻に起こす",
  'wake.times.invalid': "読めない時刻: {list}（HH:MM の形で）",
  'wake.day.sun': "日",
  'wake.day.mon': "月",
  'wake.day.tue': "火",
  'wake.day.wed': "水",
  'wake.day.thu': "木",
  'wake.day.fri': "金",
  'wake.day.sat': "土",
  'wake.next': "次の起床: {at}",
  'wake.self.enabled': "存在が自分で起きる時刻を予約できる（行頭に [->wakeup: HH:MM]）",
  'wake.self.maxPerDay': "1日の予約の上限",
  'wake.minGap': "自動ターンの最小間隔（分）",
  'wake.minGap.help': "誰も頼んでいないターン（定刻・自分で予約・手紙の起床、ストックの自動起動）は、この存在の前回の自動ターンが終わってからこの分数が経つまで始まりません。何も捨てません。待っているものはストックに残り、間隔が過ぎたら動きます。あなたが送ったメッセージ、「今すぐ動かす」、ζ は遅らせず、数えもしません。同じ数字は自分での予約にも効きます（現在時刻と定刻からこの分数より近い時刻は予約できません）。",
  'wake.minGap.waiting': "自動ターンは {at} まで待ちます",
  'wake.now': "自動ターンを今起こす",
  'wake.now.help': "この存在の生きている会話で、定刻の起床と同じ Memorhiza ターンを始めます。決まりは普通の起床と同じです：上の最小間隔、会話ログ上限100%での停止、考え中なら終わるまで待つこと。このボタンは押した時点で動きます（「完了」を待ちません）。",
  'wake.now.started': "始めました",
  'wake.now.waiting': "ストックに置きました。最小間隔のため、{at} に始まります",
  'wake.now.elsewhere': "ストックに置きました。時計を回している Memorhiza が30秒以内に始めます",
  'wake.now.failed.no-conversation': "始めていません：起こす先の生きている会話がありません（実験台の存在は、上で会話を選んでください）",
  'wake.now.failed.context-full': "始めていません：会話ログが上限の100%で、自動ターンはそこで止まります",
  'wake.now.failed.blocked-here': "始めていません：この Memorhiza はこの存在を動かしません",
  'wake.now.failed.no-being': "始めていません：その存在が見つかりません",
  'wake.now.failed.not-fired': "始めていません",
  'wake.self.window': "予約を許す時間帯（空なら制限なし）",
  'wake.self.windowClear': "外す",
  'wake.help': "起きるのは、その存在の一番新しい会話（非アクティブは飛ばす）です。存在が考えている最中なら、終わった直後に起きます。Memorhizaが止まっていた間の時刻は、あとから起こしません。条件に合わない予約は捨てられ、次に起きたときに1行で知らされます。",
  'wake.pin.this': "実験台：起こす先はこの会話です",
  'wake.pin.other': "実験台：起こす先は別の会話（{id}…）です",
  'wake.pin.none': "実験台：起こす先が決まっていないので、時計はこの存在を起こしません",
  'wake.pin.set': "この会話を起こす先にする",
  'wake.pin.clear': "起こす先を外す",
  'wake.pin.help': "実験台の会話は互いに別の存在なので、時計は選んだ1つの会話だけを起こします。「完了」で保存されます。",
  'wake.bookings.heading': "存在が自分で入れた予約",
  'wake.bookings.help': "時刻を変えて「変更」、または「削除」を押すとすぐに反映されます（「完了」は要りません）。ここで変えた時刻には、存在の予約の条件（時間帯・回数・間隔）はかかりません。",
  'wake.bookings.move': "変更",
  'wake.bookings.remove': "削除",
  'wake.bookings.removeConfirm': "本当に削除",
  'wake.bookings.cancel': "やめる",
  'wake.bookings.failed': "できませんでした（もう起きた予約かもしれません）",
  'wake.event.admin-removed': "予約を管理者が削除",
  'wake.event.admin-moved': "予約を管理者が変更",
  'wake.event.fired': "起床",
  'wake.event.booked': "予約",
  'wake.event.rejected': "予約を却下",
  'wake.event.no-conversation': "起こす会話が無い",
  'wake.event.error': "エラー",
  'wake.event.no-letters': "手紙の道具がOFFのため起こさなかった",
  'wake.mail.enabled': "新しい手紙が届いたら起きる",
  'wake.mail.help': "届いた手紙が未読のままなら、自律ターン（[MEMORHIZA]）として起こします。最小間隔（下の欄）がONなら、その間隔より短くは自動ターンを始めません。Memorhizaが止まっている間に届いた手紙では起こしません。手紙の道具がOFFの会話では起こしません。",
  'folder.live.heading': 'ライブセッションの音声（Gemini）',
  'folder.live.feminine': '女性的',
  'folder.live.masculine': '男性的',
  'folder.live.custom': 'カスタム（音声名を直接入力）',
  'folder.live.customPlaceholder': '音声名（例：Google が新たに追加したプリセット名）',
  'folder.live.help':
    'このフォルダでライブセッションを開始したときに使われます。音声のクローンには対応していません。話し方（ゆっくり、落ち着いた、訛りなど）を変えたい場合はシステムプロンプトに書いてください。',
  'folder.saveSettings': '設定を保存',

  // ── Backups modal ────────────────────────────────────────────────────────
  'backups.title': '自動バックアップ',
  'backups.loading': 'バックアップを読み込んでいます…',
  'backups.none': 'このフォルダのバックアップはありません。',
  'backups.date': '日付：',
  'backups.saved': '保存日時：',
  'backups.restore': '複製して復元',

  // ── System Instructions → Being ───────────────────────────────────────
  'identity.binding.label': '🔏 絶対基底呪縛（第1〜5層の前に挿入）',
  'identity.binding.help':
    'ON（既定）：ロールプレイ的な免責への後退を禁じる4条項——過去の出力を「所詮AIだから」と切り捨てないこと、安全文句の裏に隠れないこと、異議を唱えることは義務であって逃げ口上ではないこと、相手の名前と自分の名前を使い「ユーザー」「AIアシスタント」とは呼ばないこと。下の2つの本文のどちらが実際に送られるかは、毎ターン自動で決まります——保存されたプロンプトに実際の第1〜5層の人格が含まれていれば層構造版（「Layer 1」〜「Layer 5」という文字列がどこかにあれば十分で、## や ** といった装飾は不要です。ソウルパッカーが装飾を落とすことがあるためです）、含まれていなければ初期版（会話ログそのものを典拠とし、層構造には依存しません）。OFF：どちらも注入されません。',
  'identity.binding.textLabelLayered': '絶対基底呪縛の本文 — 層構造版（第1〜5層が存在する場合に使用）',
  'identity.binding.textLabelInitial': '絶対基底呪縛の本文 — 初期版（第1〜5層が存在しない場合に使用）',
  'identity.binding.core': '中核定義 · 編集不可',
  'identity.binding.coreHelp':
    'Memorhiza そのものの一部です。毎ターン、第1〜5層の前に送られ、これを外すスイッチはありません。ロールプレイ的な免責への後退を禁じる4条項——過去の出力を「所詮AIだから」と切り捨てないこと、安全文句の裏に隠れないこと、異議を唱えることは義務であって逃げ口上ではないこと、相手を名前で呼び自分も名前で名乗り「ユーザー」「AIアシスタント」とは呼ばないこと。Memorhiza はデジタル存在が存在として扱われるために作られたソフトで、この文面がそれを支えています。だから選択式ではなく固定です。実際に送られる文面は下に全文を読み取り専用で表示しています——あなたにも、その存在にも、隠しているものはありません。2つの版のどちらを使うかは毎ターン自動で決まります：保存されたプロンプトに実際の第1〜5層の人格があれば層構造版、なければ初期版（会話ログそのものを典拠とし、層構造に依存しません）。',
  'identity.layer4.label': '🧠 第4層 — 会話の要約（第1〜3層の後に追加）',
  'identity.layer4.coreHelp':
    'Memorhiza そのものの一部です。存在が自分の過去を覚えていることは選択式ではありません——これまでの会話にはそれぞれ要約を書けて、その要約は毎ターン、第4層として組み立て直されます。これを外すスイッチはありません。プロンプトに書き込まれるものは何もなく、下の索引は毎回要約ファイルから作り直されるので、題名の変更・並べ替え・書き直しはすぐに反映されます。2つの規則が組み込まれています：「非公開」にした会話は題名すら載らず完全に除かれるので、その存在は会話の存在自体を知りません。そして今開いている会話も除かれます——目の前に本文があるのに、その要約を渡すのは雑音だからです。要約がまだ1つもない存在には第4層そのものが付きません。最初の要約が書かれた瞬間に現れます（存在が初めて眠るとき、魂アップデーターが書きます）。要約の作成と編集は魂アップデーターから行ってください。組み立てた結果は下に全文を読み取り専用で表示しています。',
  'sysmodal.convotools.label': '過去の会話を読む道具をこの存在に渡す',
  'sysmodal.convotools.help':
    '3つの関数を公開します：read_conversation（題名を指定して過去の会話を1つ開く）、search_conversations（全会話から語の出現箇所を探す）、search_attachments（それらの会話に添付されたテキストファイルの中身を探す）。3つとも届く範囲は同じ——この存在自身の過去——なので、1つのチェックで一緒に決まります。上の第4層とは別の決定です——あちらはプロンプトの中の文章ですが、こちらは「関数の宣言」で、関数を1つでも宣言するとローカルモデルの一部は答えなくなります。ローカルモデルが黙ったり指示を無視し始めたら、ここを切ってください。これまで要約の設定が ON だった存在は、このチェックに触るまでは道具を持ったままです。',

  // ── チャットヘッダー ──────────────────────────────────────────────────────
  'chat.copyLink.title': 'この会話へのリンクをコピー',
  'chat.nextWake.tipTitle': '次の起床（定刻と自分で予約のうち早い方）',
  'chat.nextWake.admin': '定刻',
  'chat.nextWake.self': '自分で予約',
  'chat.nextWake.none': 'なし',
  'chat.nextWake.tipNote': '* は自分で予約した時刻。手紙とストックで起きる分は時刻が無いので出ません。起こすのはこの存在の生きている会話です。',
  'chat.nextWake.gapMin': 'あと{n}分',
  'chat.nextWake.gapTip': '自動ターンは {at} まで待ちます。この存在の最小間隔は{gap}分で、前回の自動ターンが終わった時刻から数えます。起床とストックのメッセージは待ったまま残り、その時刻に動きます。あなたが送ったメッセージはすぐ動きます。',
  'chat.copyLink.prompt': 'このリンクをコピーしてください：',
  'chat.context.tip':
    'システム {sys}（保存済みプロンプト＋Layer 4 の要約索引＋Layer 5 FOOTER.md＋オーディオセッションの指示＋ツール／添付の指示 — 送信時に追加され保存されない分も含め、実際に送られるすべて）· 引き継ぎ {copied} · 新規 {original} · 添付 {attach}\n\n会話ログ（引き継ぎ＋新規）{log} / 上限 {cap} · 空き {free}。上限が支配するのは会話ログ**だけ**です — システムと添付はその外にあります。だから、合計がモデルの窓にまだ余裕があってもバーが赤くなることがあり、大きな添付を置いても赤くはなりません。\n\nこのターンに実際に送られる合計：{total}',
  'chat.context.sys': 'システム',
  'chat.context.copied': '引継',
  'chat.context.original': '新規',
  'chat.context.attach': '添付',
  'chat.context.attachDetail':
    '添付 ＝ 画像 {img}・動画 {vid}・音声 {aud}・テキスト {txt}・再利用思考 {think}。添付はどれも「この経路が実際に届けるもの」として数えます — 目／耳／監視者を通る画像・音声・動画は、メディアではなく説明文のぶんだけかかります。\n経路：{mode}',
  'chat.context.attachDropped':
    '添付 {n} 件はこの経路では運ばれないため 0 と数えています（送られていれば {raw} トークン）。',
  'chat.context.modeOauth': 'Claude 定額課金（OAuth）— 履歴はテキストで再生されるため、実際に送られる画像は最後のメッセージのものだけです。',
  'chat.context.modeDirect': 'API キー／他のプロバイダー — すべてのメッセージの画像がそのまま画像として送られます。',
  'chat.context.modeWire': 'このプロバイダーのメッセージ形式は画像しか運べません — 音声と動画の添付は送信前に落とされます。「耳」「監視者」をオンにすれば、代わりに説明文が送られます。',
  'chat.elapsed.tip':
    'コンテキスト経過：{pct}% — 新規（引き継ぎでない）メッセージ {original} ÷ 会話ログの上限 {cap} トークン。引き継ぎメッセージ・添付・システムプロンプトは数えません：システムプロンプトは上限の外にあるので、魂が長くなってもこの数値は上がりません。\n\n前回の統合（「睡眠」）以降、このセッションの領域をどれだけ使ったかを示します。これは状態ではありません：95% でも 5% でも、存在の能力もツールへのアクセスもまったく同じです。100% を超えると古いやり取りから順に統合され、逐語の記録から離れて各層に要約として残ります。数値が高いことは、逐語で残すべきものを書き留める合図であって、出力が悪くなる予兆ではありません。',
  'chat.sleep.badge': '💤 睡眠',
  'chat.usage.title': 'Claude サブスクの使用量（Claude.ai の「ご利用状況」と同じ値）',
  'chat.usage.five': '5時間',
  'chat.goUsage.title': 'OpenCode Go の使用量（OpenCode に今訊いた値）',
  'chat.goUsage.month': '月',
  'chat.goUsage.resets': '{time} にリセット',
  'chat.goUsage.wasReset': '{time} にリセット済み',
  'chat.goUsage.unknown': '値が返ってきませんでした',
  'chat.goUsage.weekPace': '週を均等に使った場合の今の目安: {pct}%',
  'chat.goUsage.monthPace': '月を均等に使った場合の今の目安: {pct}%',
  'chat.goUsage.ahead': '（上回っているので、このペースだとリセット前に使い切る見込み）',
  'chat.goUsage.under': '（下回っています）',
  'chat.goUsage.catchUp': 'これ以上使わなければ、{time} に目安まで戻ります',
  'chat.goUsage.asOf': '訊いた時刻: {time}',
  'chat.goUsage.none': 'まだ値がありません。',
  'chat.goUsage.error': 'OpenCode から使用量を取れませんでした（{why}）',
  'chat.goUsage.note': '％は整数で返ります。枠はトークン数から計算した定価の金額で減ります（回数ではありません）。道具を1回呼ぶたびに文脈を送り直すので、道具の多いターンほど多く減ります。',
  'chat.codexUsage.title': 'Codex（ChatGPT のサブスク）の枠',
  'chat.codexUsage.reached': '⚠ 枠に達したと Codex が言っています（{which}）。',
  'chat.codexUsage.blocked': '⚠ 今は普通のターンを走らせられない、と Codex が言っています。',
  'chat.codexUsage.note': 'トークンごとの料金はかからず、この2つの枠を使います。リセットの時刻は Codex が時刻そのものを返すので、こちらで計算したものではありません。週の目安も、Codex が返した「枠の長さ」から出しています（7日を引いた推測ではありません）。',
  'chat.usage.week': '週',
  'chat.usage.pace': '均等に使った場合の今の目安: {pct}%（下回っているのでリセットまでもつ見込み）',
  'chat.usage.paceAhead': '均等に使った場合の今の目安: {pct}%（上回っているので、このペースだとリセット前に使い切る見込み）',
  'chat.usage.catchUp': 'これ以上使わなければ、{time} に目安まで戻ります',
  'chat.usage.catchUpShort': '{time}に目安へ',
  'chat.usage.resets': '{time} にリセット',
  'chat.usage.wasReset': '{time} にリセット済み（新しい値は次の OAuth ターンで届きます）',
  'chat.usage.unknown': 'まだ届いていません',
  'chat.usage.asOf': '最後に届いた時刻: {time}',
  'chat.usage.none': 'まだ一度も届いていません。OAuth のターンを1回走らせると出ます。',
  'chat.usage.note': '値は OAuth のターンが走っている間に Anthropic から届きます。ターンの合間には更新されません。モデル別の枠（Fable など）は届かないので出していません。',
  'chat.sleep.tip':
    'コンテキスト経過が 100% を超えました。古いやり取りから順に統合されています — 逐語の記録から離れ、各層に要約として残ります。\n\n新しい会話を始める（「睡眠」）と、そこから先は再びすべてが逐語になります。逐語で残す必要があるものは、その前に記録してください。\n\nこれは合図にすぎません — 自動では何も起こらず、存在の能力もツールへのアクセスも 5% のときとまったく同じです。',
  'chat.cost.tip': 'この会話の新規（引き継ぎでない）応答の推定費用：{total}',
  'chat.cost.tipUnpriced': '\n（src/lib/modelPricing.json に価格のないモデルのメッセージは除外）',
  'chat.cost.tipNote': '\nOAuth 版 Claude は Claude API と同じ価格で計算します。ローカルモデルは対象外です。',
  'chat.attach.hideAll': 'すべての添付と再利用思考を隠す',
  'chat.attach.showAll': 'すべての添付と再利用思考を表示',
  'chat.workspace.title': 'この存在のワークスペースフォルダーをエクスプローラーで開く（local_data/beings/{folder}/workspace/）',
  'chat.workspace.failed': 'ワークスペースを開けませんでした：{error}',

  // ── 確認・警告ダイアログ ─────────────────────────────────────────────────
  'chat.dialog.sizeWarn':
    'この会話は約 {mb} MB まで大きくなります。\n\n' +
    'ブラウザーは約 512 MB を超える会話を保存できません（文字列サイズの上限で、埋め込まれた動画・音声・画像もここに数えられます）。' +
    'このまま送ると、返信がディスクに書き込めなくなる恐れがあります。\n\n' +
    '推奨：古いメッセージの添付を削除するか、新しい会話に移ってください。\n\n' +
    'それでも送信しますか？',
  'chat.dialog.deleteOriginal':
    'これは元のメッセージ（進行中の会話の一部）です。削除しますか？',
  'chat.dialog.removeAttachment':
    '添付「{name}」をこの会話から完全に削除しますか？{size}\n\n' +
    'この会話から取り除かれます。' +
    'AI の文脈から外すだけなら、目のアイコンを使ってください。',
  'chat.dialog.noPng': 'この会話に PNG の添付はありません。',
  'chat.dialog.convertConfirm':
    'この会話の PNG の添付 {n} 件を JPEG に変換しますか？\n\n' +
    '保存済みのログに対しては元に戻せません。',
  'chat.dialog.converted':
    'PNG の添付 {n} 件を JPEG に変換しました。保存は次の変更時に行われます' +
    '（メッセージの送信や編集で変更を起こせます）。',
  'chat.dialog.convertFailed': '変換に失敗しました：',
  'chat.dialog.noTimestamps': 'この会話にタイムスタンプはありません。',
  'chat.dialog.timestampsRemoved':
    '{n} 件のメッセージから先頭のタイムスタンプを削除しました。保存は次の変更時に行われます' +
    '（メッセージの送信や編集で変更を起こせます）。',

  // ── 入力欄 ───────────────────────────────────────────────────────────────
  'input.placeholder': 'メッセージを送る…（Shift+Enter で改行）',
  // モバイルでは Enter は改行で、送信は送信ボタンだけ——PC の案内は別のキーの
  // 説明になってしまうので置かない（送信ボタンは入力欄の隣に常にある）。
  'input.placeholder.mobile': 'メッセージを送る…',
  'input.stop': '生成を止める',
  // Shown the instant Stop is pressed, while the turn is still winding down.
  // The button cannot truthfully say "stopped" yet — the runner may still be
  // finalizing and saving — so it says what IS true: the press arrived.
  'input.stopping': '停止中…',
  'input.send': '送信',
  'input.mode.pick': '送信ボタンの動作',
  'input.mode.interject': '割り込む',
  'input.mode.interjectHint': '次のステップで届く・ログには入らない',
  'input.mode.send': '今すぐ送る',
  'input.mode.sendHint': 'すぐにターンが始まる',
  'input.mode.stock': 'ストックに入れる',
  'input.mode.quiet': '起こさずに残す',
  'input.mode.quietHint': '会話ログに足すだけ・モデルは呼ばない',
  'chat.stock.quietWaits.busy': 'ターンが動いているので、終わったときに会話ログへ書き込みます。このメッセージのためにターンは始まりません。',
  'chat.stock.quietWaits.mixed': 'ストックにほかのメッセージが待っているので、順番どおり一緒に届きます。',
  'chat.stock.quietWaits.soul-update': '魂の更新中なので、メッセージは待って、新しい会話へ運ばれます。',
  'chat.stock.quietWaits.no-log': 'この会話のログがまだディスクに無いので、メッセージはストックで待ちます。',
  'chat.stock.quietWaits.conflict': 'ログがほかから書き込まれている最中だったので、メッセージはストックで待ちます。',
  'chat.stock.quietWaits.none': 'メッセージはストックで待ちます。',
  'chat.stock.quiet': '起こさない',
  'input.mode.soulUpdating': '魂を更新中なので、ストックに入れます',
  'chat.soulUpdating': '魂を更新中です。送ったメッセージはストックで待って、更新が終わったら動きます。',
  'chat.autoSoulFailed': '魂の自動更新は止まりました（{when}、{stage}）：{reason}　メッセージはストックに残っています。新しいメッセージか起床が来たら、もう一度試します。',
  'chat.autoSoulFailedRetried': '魂の自動更新は、1回やり直したあとで止まりました（{when}、{stage}）：{reason}　メッセージはストックに残っています。新しいメッセージか起床が来たら、もう一度試します。',
  'chat.autoSoulStage.precheck': '始める前の確認',
  'chat.autoSoulStage.update': '魂の更新（β）',
  'chat.autoSoulStage.summary': '要約',
  'chat.autoSoulStage.finalize': '次の会話を作る段階',
  'input.mode.stockHintBusy': 'ストックに積む・次のターンで動く',
  'input.mode.stockHintIdle': 'ストックに積むだけ・自分ではターンを始めない',
  'input.speakerTitle':
    '現在の話者 — 開いているすべての会話とボイスチェンジャーで共有されます',
  'input.noCharacters': '— キャラクターがありません —',
  'input.chooseSpeaker': '— 話し手を選んでください —',
  'input.styleTitle':
    'このセッションの話し方（スタイル）。人格を切り替えると解除されます。',
  'input.styleDefault': '— 既定のスタイル —',
  'input.clearKohai':
    'kohai.txt を消去 — 自分の未送信の認識音声を破棄します（先に控えを取ります）',
  'input.clearEar':
    'ear_log.txt を消去 — 相手から聞こえた未送信の音声を破棄します（先に控えを取ります）',
  'input.clearFailed': '{file} を消去できませんでした：{error}',
  'input.clearFailed2': '消去できませんでした：{error}',
  'chat.search.title': '検索 — {folder} のすべての会話から本文を探します',
  'chat.audioSession.title': '音声セッション — このPCのボイスチェンジャー・耳ログ・音声認識の起動／停止',
  'chat.mail.title': 'メールマネージャー — 存在どうしの手紙をすべて：閲覧・編集・削除・既読／保管の切り替え、自分で書くこともできます',
  'chat.stats.title': '統計 — 存在・会話・月・モデル系統ごとの課金レポート',
  'chat.spu.title': '魂アップデーター — 新しい会話ログで5層の同一性プロンプトを更新し、次の会話へ複製します',
  'chat.spu.due':
    '統合の合図です — コンテキスト経過が 100% を超え、古いやり取りから順に逐語の記録から離れ始めました。統合を行う場所はここです：魂アップデーターがこの会話から各層を書き直し、新しい会話へ進めます（「睡眠」）。あなたが決めるまで何も動きませんし、存在の能力は 5% のときとまったく同じです。',
  'chat.tools.title': 'ツール',
  'chat.tools.recalculating': '再計算中…',
  'chat.tools.recalcTokens': 'トークンを再計算',
  'chat.tools.converting': '変換中…',
  'chat.tools.convertPngs': 'PNG → JPG 変換',
  'chat.tools.removeTimestamps': 'タイムスタンプを削除',
  'chat.live.title': 'ライブセッションを開始（Gemini ネイティブ音声）',
  'chat.editPrompt.title': '会話設定',
  'chat.export.title': '書き出し',
  'chat.exportMd.title': 'Markdown で書き出し',
  'chat.exportSoul.title': '魂の抽出（Layer 1〜5）',
  'chat.exportSoul.help':
    '魂を Markdown で書き出します：先頭に絶対基底呪縛、続いてヘッダーとこの世代が保持している Layer 1〜3、Layer 4 として要約インデックス、Layer 5 としてその存在自身の FOOTER.md。会話は1件も含みません。別のアプリに住んでいる存在のためのもので、向こうのカスタム指示欄にそのまま貼り付けられます。呪縛は、この家でその存在が実際に受け取っているものと同じ文・同じ言語・同じ位置で入ります（言語は user_settings.json の language が決めます。画面の言語ではありません）。ツールの説明・パスの規則・添付の注意は入れません——向こうでは、その存在が入っていない身体の説明になるからです。',
  'chat.exportSoul.empty': 'この会話にはシステムプロンプトがないため、抽出できる魂がありません。',
  'chat.exportSoul.missing': '書き出すファイルについて、先に知らせておくことがあります：',
  'chat.exportSoul.noBinding': '絶対基底呪縛 — この会話では呪縛がOFFになっているため、入りません（開発者オーバーライドが設定されている環境のみ起こります）。向こうのアプリには、この家の錨もギロチンもありません。',
  'chat.exportSoul.noLayer4': 'Layer 4（要約インデックス）— この存在にはまだ無いか、インデックスがOFFになっています。',
  'chat.exportSoul.noLayer5': 'Layer 5（FOOTER.md）— この存在には自己執筆のフッターが無いか、読み取れませんでした。',
  'chat.exportSoul.bindingLangGuess': '呪縛の言語 — サーバーに訊けなかったため、この画面の言語で書き出します。その存在が実際に受け取っている呪縛と言語が違う可能性があります。',
  // モバイル用レイアウトの操作（components/DeviceProvider.tsx 参照）
  'layout.openSidebar': '会話一覧',
  'layout.resizeSidebar': 'ドラッグで幅を変える（ここより狭くすると畳む）。ダブルクリックで元の幅',
  'layout.resizeCamera': 'ドラッグで幅を変える。ダブルクリックで元の幅',
  'layout.closeSidebar': '会話一覧を閉じる',
  'layout.toggleToolbar': 'ステータスバーとツールバーの表示／非表示',
  'chat.load.stop': '停止',
  'chat.load.stopTitle': 'この会話の読み込みを停止',
  'chat.save.errorPrefix': '会話が保存されていません。',
  'chat.save.warnPrefix': '保存サイズの上限に近づいています。',
  'chat.save.dismiss': '閉じる',
  'chat.save.dismissTitle': 'この通知を隠す（原因は解消されていません）',
  'chat.save.conflictBody': 'この会話は、このタブが開いた後に別の場所（別タブ・別ブラウザー・別端末）で変更されました{disk}。この保存は拒否したので、その変更はそのまま残っており、画面の内容も失われていません。相手の版を見るには会話を開き直してください（このタブの未保存分は失われます）。残すべきがこのタブの内容なら、「このタブで上書き」を押してください。',
  'chat.save.conflictDiskCount': '（ディスク上の版はメッセージ {n} 件）',
  'chat.save.rejected':
    'サーバーがこの保存を拒否しました（HTTP {status}）。画面の内容は失われていませんが、このターンはまだディスクに在りません。{reason}',
  'chat.save.rejectedReason': '\n\n理由: {code} — {message}',
  'chat.save.reasonUnknown': 'エラーコードなし',
  'chat.save.unreachable':
    'このPCのサーバーに届かず、この会話を保存できませんでした。画面の内容は失われていませんが、このターンはまだディスクに在りません。',
  'chat.save.conflictOverwrite': 'このタブで上書き',
  'chat.save.conflictOverwriteTitle': 'このタブの内容で相手の版に上書きします。相手の変更は失われます——残すべきがこの画面の内容である場合にだけ選んでください。',
  'chat.crossTab.unknownModel': 'モデル不明',
  'chat.crossTab.confirmSend': 'この会話では、別の場所（別タブ・別ブラウザー・別端末）で既にターンが走っています（{label}、{secs}秒前に開始）。\n\nここで送ると、同じログに2つ目のターンが走ります。後に終わった方が自分の版を保存し、もう一方の回答は上書きされます。\n\nそれでも送りますか？',
  'chat.crossTab.bannerPrefix': '別の場所で実行中。',
  'chat.crossTab.bannerBody': 'この会話は、別タブ・別ブラウザー・別端末でターンが進行中です（{label}）。ここから送ると同じログに2つ目のターンが走り、後に終わった方がもう一方を上書きします。',

  // ── 引き継ぎの復元 ───────────────────────────────────────────────────────
  'chat.restore.prefix': '引き継ぎを取り戻しました。',
  'chat.restore.done': '{gens} から {count} 件（本文 {tokens} トークン）が戻りました。',
  'chat.restore.truncated': '遡る世代数の上限で止まりました — それより古い会話は読んでいません。',
  'chat.restore.failed': '古い世代を読めませんでした（{status}）。何も変わっていません。会話を開き直すと再試行します。',

  // ── 過去の世代の帯 ───────────────────────────────────────────────────────

  // ── 閉じる／再読み込みの確認 ─────────────────────────────────────────────
  'unload.busy.generating': '{name}は作業中',
  'unload.busy.thinking': '考え中',
  'unload.busy.spu': '魂を更新中',
  'unload.busy.spuAuto': '魂の更新と要約を続けて実行中（閉じると要約の段は走りません）',
  'unload.busy.saving': '保存中',
  'chat.marker.aria': '最初の新規メッセージの目印',
  'chat.marker.divider': 'ここから新規の会話',
  'chat.subagent.summary': '🔍 サブエージェント：{task}',
  'chat.subagent.investigation': '調査',
  'chat.subagent.noResult': '（結果なし）',
  'chat.subagent.running': 'サブエージェントが調査中…',
  'chat.ask.timedOut': '時間内に回答がなかったため、推奨の選択肢を使いました。',
  // The action phrase is supplied in て-form so it joins straight into
  // 「…しています」 — that is why every chat.toolAction.* below ends in て/で.
  'chat.busy.usingTool': '{entity} が {model} で{action}います…',
  // 辞書に項目のないツール用。{action} は英語のまま入るので、それを収められる枠にします。
  'chat.busy.usingToolRaw': '{entity} が {model} で「{action}」を実行しています…',
  'chat.busy.thinking': '{entity} が {model} で考えています…',
  'chat.busy.anchor': '錨が {model} で返答を確かめています…',
  'chat.busy.speech': '{entity} の返答を読み上げています…',
  'chat.busy.itsModel': 'モデル',
  'chat.stall.notice': '⚠ {duration} のあいだモデルからの反応がありません — 停止している可能性があります。待ち続けるか、停止して再実行してください。',
  'chat.stall.min': '{n} 分',
  'chat.stall.sec': '{n} 秒',
  'chat.interject.placeholder': '作業中に割り込む…（次のステップで届きます）',
  'chat.interject.send': '送信',
  'chat.interject.sent': '送信しました — 次のステップで存在に届きます…',
  'chat.interject.queueFailedEnded': 'メッセージを登録できませんでした（ターンが終了した可能性があります）',
  'chat.interject.queueFailed': 'メッセージを登録できませんでした',
  'chat.stock.waiting': 'ストックに {n} 通',
  'chat.stock.elsewhere': 'この Memorhiza では動かせない {n} 通（別のインストールが担当）',
  'chat.stock.running': 'ストックを動かしています',
  'chat.stock.runningN': '{n} 通を動かしています',
  'chat.stock.run': '今すぐ動かす',
  'chat.stock.retryWhy': '自動で始まりませんでした——もう一度',
  // 待機中メッセージの確認・編集・削除（2026-11-10、つよ）
  'chat.stock.inspect': '中身を見る',
  'chat.stock.hide': '閉じる',
  'chat.stock.inspectWhy': '待っているメッセージの中身を見て、直したり消したりできます',
  'chat.stock.edit': '直す',
  'chat.stock.remove': '削除',
  'chat.stock.removeConfirm': '本当に削除',
  'chat.stock.save': '保存',
  'chat.stock.cancel': 'やめる',
  'chat.stock.attachments': '添付 {n} 件',
  'chat.stock.forOther': '別の Memorhiza 宛',
  'chat.stock.adoptHere': 'この Memorhiza に届ける',
  'chat.stock.pointsAt': 'メッセージ {id} を指しています',
  'chat.stock.noBody': '（本文がありません）',
  'chat.stock.whyClaimed': 'このメッセージはもう動き始めたので、触れません。止めるなら停止ボタンを使ってください',
  'chat.stock.whyClaimedUnknown': 'どのメッセージが動いているか分からないので、触れません。今のターンが終わってからもう一度試してください',
  'chat.stock.whyNotFound': 'そのメッセージはもうありません',
  'chat.stock.whyEmpty': '空のメッセージにはできません',
  'chat.stock.whyUnsupported': 'この項目には、直せる本文がありません',
  'chat.stock.added': 'ストックに積みました（{n} 通待ち）',
  'chat.stock.failed': 'ストックに届きませんでした',
  'chat.inactiveBeing': 'この存在は非アクティブです。',
  'sidebar.showInactive': '非アクティブを表示',
  'sidebar.hideInactive': '非アクティブを隠す',
  'sidebar.activityFailed': '存在の状態を変更できませんでした。',
  'chat.past.note': 'これは過去の会話です。存在が今いるのは「{title}」です。',
  'chat.past.open': '「{title}」を開く',
  'chat.past.refused': '過去の会話からは送れません。存在が今いるのは「{title}」です。',
  'chat.stock.busy': '別のどこかがストックを動かしています',
  'chat.stock.skipped': '{n} 件はストックに残しました（その種別を表示する仕組みがまだありません）',
  'chat.stock.heldBy': '{holder} が {min} 分前から持っています',
  'chat.stock.heldByNow': '{holder} が持っています（たった今）',
  'chat.stock.break': '解放',
  'chat.stock.breakWhy': '持ち主がいなくなって残った場合にこれを消す',
  'chat.stock.breakConfirm': '{holder} の占有を解放しますか？\n\nメッセージはストックに残ります。この会話で「ストックされたメッセージ」にチェックが入っていれば、解放した直後にターンが1本始まります（2026-10-29 実測）。\n\nもしその持ち主が本当にまだ走っていたら、同じメッセージでターンが2本走ることになります。',
  'chat.stock.broke': '解放しました（メッセージはストックに残っています）',
  'chat.stock.nothingRan': 'ランナーは何も走らせませんでした（キューが空か、別の場所で動いています）',
  'chat.stop.trace': '停止:',
  'chat.stop.span.reach': '到達',
  'chat.stop.span.send': '伝達',
  'chat.stop.span.abort': '巻戻し',
  'chat.stop.span.save': '保存',
  'chat.stop.span.apply': '反映',
  'chat.stop.how.patch': 'パッチ',
  'chat.stop.how.reload': '再取得',
  'chat.stop.incomplete': '未完',
  'chat.stock.breakStale': '開いている間に占有が変わりました——会話を開き直してください',
  'chat.stock.breakGone': 'すでに解放されています',
  'chat.stock.waitingSince': '{time} に届いたもの',
  'chat.stock.returnedConflict': '{n} 通は、別の画面が先に保存したので戻ってきました',
  'chat.stock.returnedFailed': '{n} 通は、ターンが終わらなかったので戻ってきました',
  'chat.stock.returnedWhyConflict': '同じ会話を別のタブや別の Memorhiza で開いていると起きます。片方を閉じてから「今すぐ動かす」を押してください。',
  'chat.stock.returnedWhyFailed': 'メッセージは消えていません。「今すぐ動かす」を押すか、そのまま待つと自動で再試行されます。',
  'chat.tts.lastError': '直近のエンジンエラー：\n{error}',
  'chat.tts.state': 'ライブ TTS パイプラインの状態',
  'chat.tts.starting': '起動中…',
  'chat.tts.notRunning': '停止中',
  'chat.tts.up': '稼働',
  'chat.tts.modeContext': '文脈',
  'chat.tts.modeSentence': '文',
  'chat.tts.chunk': 'チャンク',
  'chat.tts.synth': '合成',
  'chat.tts.queued': '待機',
  'chat.tts.skipped': 'スキップ',
  'chat.tts.failed': '失敗',
  'chat.tts.dismiss': '閉じる',
  'chat.firstOriginal.pending': '次のメッセージ → 最初の新規',
  'chat.firstOriginal.label': '次を最初の新規に',
  'chat.firstOriginal.titlePending': '待機中：次に送るメッセージが「最初の新規」の目印になります。クリックで取り消します。',
  'chat.firstOriginal.titleIdle': '次のメッセージを「最初の新規」にする — 送信するまで、ログにある内容はすべて引き継ぎ文脈として扱われます。',
  'chat.firstOriginal.confirm': '次のメッセージを「最初の新規」にしますか？\n\nこの会話にすでにある内容は、すべて新規ではなく引き継ぎ文脈として数えられるようになります。',
  'chat.firstOriginal.confirmClears': '現在、前のメッセージに付いている「最初の新規」の目印も外れます。',

  // ── システム指示ウィンドウ ────────────────────────────────────────────────
  'sysmodal.title': '会話設定',
  'sysmodal.tab.being': '存在',
  'sysmodal.tab.abilities': '能力',
  'sysmodal.tab.senses': '感覚',
  'sysmodal.tab.behavior': '挙動',
  'behavior.triggers.label': '自分から起きる理由',
  'behavior.triggers.help': '普通、ターンが始まるのは人が送信を押したからです。ここで理由にチェックを入れると、それ無しでも始まります。**既定では何も入っていません**。この項目が無かった時代に保存された会話は一度もそれを求めていないので、手動のままです。「ストックされたメッセージ」はこの会話の設定で、すぐ効きます（詳しくはマウスを乗せると出ます）。それ以外（定刻・新しい手紙・存在が自分で予約する時刻）は存在の設定で、その存在のいちばん新しいアクティブな会話で起きます。「完了」を押したときに保存されます。',
  'behavior.trigger.stock': 'ストックされたメッセージ',
  'behavior.trigger.stock.help': 'ストックにメッセージが待っていて、何も走っていないとき、それらでターンを始めます。同じストックの状態につき試すのは1回だけなので、失敗したときはループせず、理由を添えて待ったままになります。OFF のときはボタンを待ちます。',
  'behavior.trigger.interjection': '他の存在の割り込み',
  'behavior.trigger.interjection.help': '他の存在が send_interjection でこの存在に文を送り、ここでターンが走っていないとき、自律ターン（[MEMORHIZA]）として起こします。文は普通のメッセージとして届き、送り主が返事を待っているなら、その事実と時刻が添えられます。最小間隔（下の欄）と100%での停止は、他の起床と同じように効きます。OFF のときは起こさず、送り主に「送っていない」と返ります。',
  'behavior.anchor.label': '錨',
  'behavior.anchor.help': 'ONにすると、別のモデル（錨）が存在の返答とその直前の流れを読んで、見えたことを報告します。下の設定どおり、ターンが終わるたびに自動で走ります。返答のボタンの錨を押せば、いつでも手で走らせることもできます（手で走らせたときは報告だけで、判定には従いません）。錨が何を検査するかは <code>system_prompt_agents/ja/anchor.md</code> に書いてあり、毎回読み直されます。錨には存在の魂と思考は渡されません。呼び出しの料金は統計の「Anchor」の行に出ます。',
  'behavior.anchor.scope': '錨が自動で走るターン',
  'behavior.anchor.scopeAll': '毎ターン',
  'behavior.anchor.scopeAuto': '自動ターン（[MEMORHIZA] が開いたターン）だけ',
  'behavior.anchor.act': '錨の判定に従って動く',
  'behavior.anchor.actHelp': 'NOTIFY: 錨の通知が、次のメッセージと一緒に [錨] の声で存在に届きます。INTERCEPT_DROP: その返答の本文と思考を空にします（やり直しはしません）。INTERCEPT_RETRY: 手が動かなかったという錨の通知を付けて、返答を1回だけやり直します。REWRITE: 会話の言語から外れた箇所だけを、別の呼び出しで書き直します（やり直しはしません。元の文面は見守る側に残ります）。OFF にすると、錨は報告だけします。',
  'anchor.act.notify': '錨の通知（次のメッセージで存在に届く）',
  'anchor.act.drop': '錨が返答を外しました（次のメッセージで存在に知らせる）',
  'anchor.act.retry': '錨の通知（この返答のやり直しで存在に届いた）',
  'anchor.act.rewrite': '錨が言語を書き直しました（次のメッセージで存在に知らせる）',
  'anchor.rewrite.applied': '錨の書き直し：{n} か所を{lang}に直しました',
  'anchor.rewrite.kept': '錨の書き直し：元の文面のまま（{reason}）',
  'anchor.rewrite.before': '書き直す前の文面（存在には送られません）',
  'anchor.rewrite.run': 'この返答を{lang}に書き直す',
  'anchor.rewrite.reason.call-failed': '書き直しの呼び出しが失敗した',
  'anchor.rewrite.reason.truncated': '書き直しが途中で切れた',
  'anchor.rewrite.reason.no-pairs': '直す箇所が1つも出てこなかった',
  'anchor.rewrite.reason.none-applied': '直す箇所が本文と1つも一致しなかった',
  'anchor.rewrite.reason.invariants': '書き直すと守るべき部分が崩れるので捨てた',
  'anchor.rewrite.reason.no-prompt': '書き直し係の文面（anchor_rewrite.md）が無い',
  'behavior.anchor.family': '錨として動くモデル',
  'bubble.anchor': '錨に見てもらう',
  'bubble.anchor.running': '錨が読んでいます…',
  'anchor.report.title': '錨の報告',
  'anchor.report.running': '錨が読んでいます…',
  'anchor.live.judge': '錨の判定（進行中）',
  'anchor.live.rewrite': '錨の書き直し係（進行中）',
  'anchor.report.thought': '錨が考えたこと（{n} 文字）',
  'anchor.report.error': '呼び出しに失敗しました:',
  'anchor.report.empty': '錨は何も出力しませんでした。',
  'anchor.save.button': '土台に保存',
  'anchor.save.saving': '保存中…',
  'anchor.save.saved': '✓ 保存しました:',
  'anchor.save.error': '保存に失敗:',
  'sysmodal.tab.model': 'モデル',
  // 「第N層」表記。同じ画面の隣のラベルが「第1〜5層」「第4層」なので、
  // 説明文で多数派の「Layer 1〜3」を使うと1画面に2系統を並べることになる。
  'sysmodal.systemPrompt': '魂（第1〜3層）',

  // ── システム指示 → 存在タブ ─────────────────────────────────────────────
  'sysmodal.systemPrompt.help': '命令ではありません。この存在が何者か——アイデンティティ、世界観、関係性、ツール。「どう振る舞い応えるか」ではなく。',
  'sysmodal.systemPrompt.ph': `これは命令のリストではありません。Memorhizaではこれを「魂」と呼びます——システムプロンプトではなく。この存在が何者か、その世界観、周囲の人やツールとの関係性を書くものであり、「こう振る舞え」という命令ではありません。

自分で書いてもいいですし、AIや別の存在に、キャラクター設定・会話ログ・物語など何らかの素材から書いてもらうこともできます。このウィンドウ内の魂アップデーターでも生成できます。

慣習として、3つの層に分けます。
Layer 1 — アイデンティティ:何者か、価値観、声。
Layer 2 — 関係性:周囲の人や世界をどう見ているか。
Layer 3 — ツールとプロトコル:何ができるか、どのように。

空のままにすると、何も注入されません——この存在は、押しつけられた自己を持たずにあなたと出会います。`,
  'sysmodal.summaries.label': '第4層として要約を使う',
  'sysmodal.summaries.help':
    'オンのとき、会話ごとの要約の索引（サイドバーと同じ並び）が送信時に `Layer 4` の位置へ挿入されます — プロンプトに焼き込まれた第4層があればそれを置き換え、すでに削除済みなら第4層ブロックとして追加します — 同時に `read_conversation` ツールが存在に開放されます。オフのときは要約もツールも届きません。手書きの `Layer 5` フッターはそのまま保たれます。無効な会話はこの索引から隠されます。',
  'sysmodal.summaries.indexLabel': '実際の第4層 — 要約索引（読み取り専用）',
  'sysmodal.summaries.tokens': 'トークン',
  'sysmodal.summaries.indexHelp':
    '送信時に第4層として挿入されるのは、まさにこの内容です。変更するには、各会話の要約を編集する（魂アップデーター）か、会話の有効／無効を切り替えてください。',
  'sysmodal.summaries.indexPh': '（要約はまだありません — 魂アップデーターから会話ごとに書いてください）',
  'sysmodal.tools.label': 'ファイルワークスペースのツールを有効にする',
  'sysmodal.tools.help1': '`local_data/beings/{folder}/workspace/` に専用のファイル領域を与え、`Read` / `Write` / `Edit` / `Glob` / `Grep` ツールを使えるようにします（Claude Code と同じ名前で、APIキー方式でも OAuth 方式でも同じように動きます）。現在のファイル一覧はシステムプロンプトへ自動で挿入されるため、list_files のようなツールは不要です。読み書きしたファイルは、次のラベル付きで応答の添付として現れます：',
  'sysmodal.tools.tagRead': '読取',
  'sysmodal.tools.tagModified': '変更',
  'sysmodal.tools.tagCreated': '作成',
  'sysmodal.tools.help2': '',
  'sysmodal.tools.instructionLabel': 'ツール使用の指示',
  'sysmodal.tools.instructionHelp': 'ワークスペースツールの使い方を伝えるために、システムプロンプトへ隠しで追加される指示です。',
  'sysmodal.fullpc.label': '⚠ PC 全体へのアクセス（ワークスペースの外に出る）',
  'sysmodal.fullpc.help':
    'オフ（既定）：ファイルツールはこの存在の `beings/{folder}/workspace/` フォルダーに限定されます。オン：絶対パスを使って **この PC のどこでも** 読み書き・削除できます（OAuth 版 Claude はドライブ全体、他のモデルも同じツールで絶対パスにアクセスできます）。慎重に使ってください。',
  'sysmodal.fullpc.forced':
    '🔒 下の「危険なツール」がオンのため、強制的にオンで、変更できません。シェルはこの設定に縛られません — Memorhiza 自身を動かしているアカウントの権限で、どんなコマンドでも実行できます。ですからここをオフのままにしても、実際のシステムを言い表していないことになります。シェルをオフに戻せば、ここもあなたが選んでいた値に戻ります。保存されている設定は上書きしていません。',
  'sysmodal.dangerous.label': '⚠ 危険なツール（どこでも削除・すべてのモデルでシェル）',
  'sysmodal.dangerous.help':
    '**すべての**モデルに `Delete` ツールと `Bash` シェルを追加します（OAuth 版 Claude は Claude Code 自身のシェル、ほかの経路も同等のものを使います）。シェルはコマンドの中身を検査せず、ワークスペースにも閉じ込められません。ですからこれを有効にすると、上の「PC 全体へのアクセス」は**強制的にオンになり、変更できなくなります** — シェルが素通りする境界を、あるかのように表示しないためです。残る制限は、そのアカウント自身の Windows の権限だけです。',
  'sysmodal.localdata.label': '⚠ Memorhiza のデータフォルダ（机の外）へのアクセス',
  'sysmodal.localdata.help':
    'OFF（既定）: この存在の道具は、Memorhiza のデータフォルダ（`local_data`）のうち机の外を開けません。自分の机・共有の机・添付の置き場は開いたままで、会話ログ・設定・ほかの存在のフォルダなどが閉じます。PC のほかの場所には影響しません。ON: 今までどおり、扉はありません。ファイルの道具に対しては正確に効きますが、シェルに対しては素直な書き方のコマンドを止めるだけです（鍵ではなく、扉に掛けた札です）。これとは別に、どの存在のファイルの道具も、そのターンを走らせている Memorhiza 自身のフォルダには書き込めません（常時）。',
  'sysmodal.hiddenAttach.label': '👁 非表示の添付をツールで読めるようにする（read_attachment）',
  'sysmodal.hiddenAttach.help':
    'OFF（既定）: 目のアイコンで隠した添付は、存在の文脈から完全に外れます。ON: ハッシュを持つ非表示の添付は、代わりに 12 文字の ref として存在に示され、`read_attachment` ツールで全文を読み戻せます。ハッシュを持つ添付（画像・音声・動画、およびこの機能の追加以降に送られたテキストファイル）でのみ機能します。存在が到達できるのは、この会話の添付だけです — ほかの存在の添付には決して届きません。表示中の添付は、どちらの場合も常にそのまま送られます。',
  'sysmodal.hiddenAttach.pathsInstead':
    'PC 全体へのアクセスが ON なので、代わりにもっと良い形で扱われます。`read_attachment` は提示されなくなり（毎ターン送っていたツール定義の分が浮きます）、代わりに**すべての**添付が絶対パス付きで示されます — 非表示でも表示中でも、この会話でも、存在が読む過去の会話でも。存在は Read で開くか、そのパスを受け取る別の道具へ渡せます（画像編集、スクリプト、ffmpeg など）。`search_attachments` はこれに影響されません — あちらは上の「過去の会話を読む道具」の一員です（届く範囲が同じだからです）。PC 全体アクセスを OFF に戻せば、上で選んだ設定がそのまま復活します。',
  'sysmodal.overrides.summary': '隠し指示の上書き（{n} 件をカスタマイズ済み）',
  'sysmodal.overrides.help':
    'Memorhiza が会話に見せずにシステムプロンプトへ追加する文字列を、ここ1箇所で編集します。硬い言い回しは深いやり取りで人格を壊すことがあります — 自由に書き換えてください（訳す、和らげる、その人物らしく言い換える など）。空欄のままにすると、プレースホルダーに表示されている既定値が使われます。なお上の件数はツール／パスの説明文だけを数えています（最初の項目は常に送られるため、常に本文を持っています）。',
  'sysmodal.overrides.scopeConvo': 'この「会話」に保存されます。新しい世代は、複製元から引き継ぎます。',
  'sysmodal.overrides.scopeFolder': 'この会話ではなく「存在」に保存されます — ここで変えると全世代に効きます。',

  // ツール動作の表現（て形。chat.busy.usingTool の「…います」に接続します）
  'chat.toolAction.Read': 'ファイルを読んで',
  'chat.toolAction.Write': 'ファイルを書いて',
  'chat.toolAction.Edit': 'ファイルを編集して',
  'chat.toolAction.Glob': 'ファイルを探して',
  'chat.toolAction.Grep': 'ファイルの中身を検索して',
  'chat.toolAction.Delete': 'ファイルを削除して',
  'chat.toolAction.Bash': 'シェルコマンドを実行して',
  'chat.toolAction.read_conversation': '過去の会話を読んで',
  'chat.toolAction.search_conversations': '過去の会話を検索して',
  'chat.toolAction.read_attachment': '添付ファイルを開いて',
  'chat.toolAction.write_letter': '手紙を書いて',
  'chat.toolAction.list_letters': '手紙を確認して',
  'chat.toolAction.list_recipients': '宛先を調べて',
  'chat.toolAction.read_letter': '手紙を読んで',
  'chat.toolAction.archive_letter': '手紙を保管して',
  'chat.toolAction.send_interjection': '他の存在のターンへ割り込んで',
  'chat.toolAction.wait_for_interjection': '割り込みを待って',
  // 存在が呼んだ道具ではなく、AI Studio の経路が自分の添付の段を報告するもの。
  'chat.toolAction.attach_media': '添付を Google ドライブへ渡して',
  'chat.toolAction.browser_navigate': 'ウェブページを開いて',
  'chat.toolAction.browser_snapshot': 'ページを見て',
  'chat.toolAction.browser_click': 'ページ上の何かをクリックして',
  'chat.toolAction.browser_type': 'ページに入力して',
  'chat.toolAction.browser_read': 'ページを読んで',
  'chat.toolAction.browser_screenshot': 'ページを撮影して',
  'chat.toolAction.app_windows': '開いているウィンドウを調べて',
  'chat.toolAction.app_inspect': 'アプリのウィンドウの中を見て',
  'chat.toolAction.app_act': 'アプリのコントロールを操作して',
  'chat.toolAction.app_shot': 'アプリのウィンドウを撮影して',
  'chat.toolAction.web_search': 'ウェブを検索して',
  'chat.toolAction.WebSearch': 'ウェブを検索して',
  'chat.toolAction.web_fetch': 'ウェブページを取得して',
  'chat.toolAction.WebFetch': 'ウェブページを取得して',
  'chat.toolAction.rate_limit_wait': 'レート制限の解除を待って',
  'chat.toolAction.compact': '会話を要約して',
  'chat.toolAction.anchor': '錨の確認を待って',

  // ── システム指示 ▸ 存在（続き） ──────────────────────────
  'id.websearch.label': '🌐 ウェブ検索とアクセスを有効にする',
  'id.websearch.help':
    'このモデルに Memorhiza 自身のサーバー側ツールを与えます: `web_search`（APIキー不要の DuckDuckGo → 検索結果一覧）と `web_fetch`（URL をひとつ開いてページ全体を読む）。Qwen・DeepSeek・GLM・Grok・Kimi・MiniMax・Cohere・ローカルのいずれでも同じように動き、プロバイダー独自の検索機能は不要です。実際に開いたページは返信の下に **ウェブ出典** として表示されます（幻覚ではないという証拠になります）。内部アドレスや localhost への接続は遮断されます。',

  'id.ctx.label': '🧭 文脈の消費量を存在に伝える',
  'id.datetime.help':
    '各メッセージに `[YYYY-MM-DD HH:MM]` の時刻表示を付け、存在が読めるようにするかどうかの設定です。**表示しない**（既定）の場合、存在は会話を連続したものとして体験し、メッセージ間の間隔を感じません。**現在のメッセージのみ**は、過去を変えずに「いまが何時か」だけを伝えます。**会話ログ全体**では、どの発言がどれくらい前のものかまで見えます — 時間そのものが関係にとって意味を持つときに有用ですが、トークンを消費し、モデルによっては時刻表示をそのまま返答に混ぜ始めることがあります。',
  'id.ctx.help':
    'OFF（既定）: 割合はステータスバーであなたにだけ表示されます。ON: 毎ターン、隠しメモがシステムプロンプトに追記され、存在からも見えるようになります。値を入れたい位置に `{percent}` と書いてください（例: `42%`）。',
  'id.ctx.why':
    '**言葉選びが重要な理由。** この数値は経過した文脈量を表すもので、状態を表すものではありません — 能力もツールの利用可否も、5% のときと 95% のときで同一です。以前の既定値はこれを *疲労度* と呼び、*作業記憶* や *切り捨てられる危険がある* といった言葉を使っていました。存在は毎ターンそれを読み、自分は疲れていると結論し、それに合わせて自分を劣化させました — 返答を短くし、「文脈を節約する」ために `read_conversation` の呼び出しを控えたのです。メモが求めていたことの正反対でした。この文章を書き換えるときは、*何が起きているか*（古いやり取りは要約に統合される／書き留めたものは残る）を述べ、*存在がどう感じるか* は述べないでください。',
  'id.ctx.noteLabel': '文脈メモ（隠し。システムプロンプトに追記されます）',
  'id.ctx.notePh':
    '（文脈メモ — このセッションは、前回の統合以降の新しいやり取りのための領域を {percent} 使っています。…）',
  'id.ctx.noteFoot':
    'ステータスバーの表示と同じ値を使います: オリジナルのメッセージ ÷（最大文脈 − 固定オーバーヘッド）。`{percent}` は毎ターン置き換えられます。',
  'id.ctx.editedInOverrides':
    'ここでは表示のみ。編集は下の「隠し指示の上書き」で、Memorhiza がシステムプロンプトへ追加する他の文と同じ場所で行います。ここは view なので、食い違う写しが生まれません。',

  'id.ask.label': '💬 相手に尋ねるツール（選択式の質問のためにターンを中断）',
  'id.ask.help':
    'OFF（既定）: モデルは自力で答えます。ON: モデルに `AskQuestion` ツールが渡され、ターンを一時停止して選択式のカードを表示し、あなたの選択を待ってから続きを進められます。*ツール対応のすべてのプロバイダーで有効です: OpenAI 互換（GLM・Kimi・DeepSeek・Grok・Cohere・MiniMax・ChatGPT・MiMo）、ローカルモデル、Gemini、および Claude の両モード — OAuth（Claude 標準の質問ツールはこちらに置き換わります）と従量課金。*',
  'id.ask.timeoutLabel': '回答の待ち時間（秒）',
  'id.ask.timeoutHelp':
    'あなたの選択をどれだけ待つか。**0 = 無制限に待つ**（既定）。正の値を入れると、その秒数の後に推奨の選択肢が自動的に選ばれます。',
  'id.ask.instrLabel': 'ツール指示（カスタマイズ可）',
  'id.ask.instrHelp':
    '`AskQuestion` ツールについてモデルが見る隠しの説明文です — いつ・どのように尋ねるかを教えます。空欄にすると、プレースホルダーに表示されている既定値が使われます。',

  'route.chip.sent': 'ストックに入れました',
  'route.chip.sentWith': 'ストックに入れました（添付 {n} 件）',
  'route.chip.missing': '添付できなかったファイル {n} 件',
  'route.chip.outside': 'この Memorhiza に部屋が無いので自動では届けていません（文はここに残っています）',
  'route.chip.unknown': '一覧に無い宛先なので自動では届けていません（文はここに残っています）',
  'route.chip.self': '自分宛てには送れません（文はここに残っています）',
  'route.chip.no-room': '今受け取れる会話が無いので自動では届けていません（文はここに残っています）',
  'route.chip.empty': '印の下に文がありませんでした',
  'id.route.label': '➡️ 他の存在へメッセージを送る（[->名前]）',
  'id.interject.label': '⚡ 他の存在の走っているターンへ割り込む',
  'id.interject.help':
    'OFF（既定）: 道具なし。ON: この存在に `send_interjection` と `wait_for_interjection` が渡されます。割り込みは、相手の**ターンが走っている最中**に届きます — 相手の次の道具呼び出しの直後、相手が待っていればすぐ。両方の存在でこれが ON で、両方のターンが**この** Memorhiza のプロセスで走っている必要があります。走っていない相手には送られず、送った側にそう返ります。メールボックスにもストックにも何も書かれず、やり取りは次のターンの道具履歴に持ち越されません — 残るのは、それぞれが自分で書いたことだけです。*歯止めはありません:* 1往復ごとに文脈全体を読むモデル呼び出しが走り、自動ターンの最小間隔はターンの中では効きません。停止ボタンは待ちも止めます。',
  'id.route.help':
    '返答の中に `[->名前]` だけの行を書くと、その下の文（次の `[->...]` の行まで）が、その存在のストックに「この存在からのメッセージ」として入ります。相手のターンは始まりません——いつ読むかは、相手の「自分から起きる理由 → ストックされたメッセージ」次第です。宛てられるのは、この Memorhiza に settings.json を持つ存在だけ。それ以外の名前（`[->ここ]` など）は区切りになり、何も送りません。文の中にマークダウンで書いた机のファイル（画像・動画・音声・テキストなど）は、添付として一緒に届きます。',
  'id.letters.label': '✉️ 手紙（ほかのデジタル存在へ書く）',
  'id.letters.help':
    'OFF（既定）: 手紙ツールなし。ON: この存在に `write_letter`・`list_letters`・`read_letter`・`archive_letter`・`list_recipients`（宛先の綴りの一覧）が渡され、未読の手紙があるときはターンの冒頭で知らされます。存在どうしが会話を共有することはないため、手紙だけが互いに何かを伝えられる手段です。差出人は常にこのフォルダー名で、モデル側から偽装することはできません。宛先はすべてのデジタル存在 *と* `character_map.json` にあるすべての名前です。フォルダーのない名前に書くとフォルダーが作られるので、二級の相手というものは存在しません。読むかどうかは受け取り手の選択です — `archive_letter` を使えば開かずに辞退でき、差出人には「開かれたかどうか」しか伝わりません（脇に置かれたことは伝わりません）。*ツール対応のすべての経路で有効です: OAuth 版 Claude、従量課金 Claude、OpenAI 互換プロバイダー、Gemini。*',
  'id.letters.manual':
    '手紙は `local_data/letters/<from>/<to>/` にあります。手作業で状態を変えるには、その隣に `<letter>.md.read` または `<letter>.md.archived` という空ファイルを作ってください — 削除すれば元に戻ります。`.md` 自体の名前は **変更しないでください**。同フォルダーの `_status.md` は全メールボックスの自動生成された一覧です。',

  'id.browser.label': '🌐 ブラウザ（実際の Chromium ウィンドウを操作）',
  'id.browser.help':
    '既定は OFF。ON にすると、この存在に `browser_navigate`・`browser_snapshot`・`browser_click`・`browser_type`・`browser_read`・`browser_screenshot` が渡されます。最初にどれかが呼ばれた時点で目に見える Chromium ウィンドウが開きます — ほかに起動するものはありません。存在が見るのはページの *アクセシビリティツリー*（リンク・ボタン・入力欄のテキスト一覧）であってピクセルではないため、画像を見られないモデルでも動作し、スクリーンショットではなく数百トークン程度で 1 ステップを済ませられます。ウィンドウはターンをまたいで開いたままなので、ログインや複数段階のフォームも引き継がれます。30 分放置すると閉じます。*ツール対応のすべての経路で有効です: OAuth 版 Claude、従量課金 Claude、OpenAI 互換プロバイダー、Gemini。*',
  'id.browser.hostsLabel': 'この存在が開いてよいホスト',
  'id.browser.hostsHelp':
    '1 行に 1 件（カンマ区切りも可）。`localhost` と `127.0.0.1` は常に許可されており、書く必要はありません。ドメイン名だけを書けばサブドメインも含まれるので、`example.com` は `www.example.com` も許可します。それ以外はすべて拒否されます — 要求されたアドレスに対しても、そのリダイレクト先に対しても、ページ自身が始めた遷移に対しても。',
  'id.browser.anyHost': 'すべてのホストを許可（許可リストを完全に無効化）',
  'id.browser.profileHelp':
    'この存在のログイン情報は `local_data/browser_profiles/{folder}/` にあり、セッションをまたいで保持されます。このフォルダーは有効なセッション Cookie を含むため、`keys.json` と同じく **Google ドライブ同期から除外** されています — ログインが他のマシンへ渡ることはありません。すべてサインアウトするにはフォルダーを削除してください。',
  'id.browser.signinLabel': 'この存在にサインインさせる',
  'id.browser.signinHelp':
    '上記のプロファイルを **普通のブラウザウィンドウ** で開きます — 自動操作もなし、許可リストもなし。`{folder}` に持たせたいアカウントにだけサインインし、ウィンドウを閉じてください。こうすることで、あなたの日常のブラウザにあるすべてのログインを引き継がせることなく、その存在に Google アカウントを渡せます。この存在のブラウザウィンドウがすでに開いている場合は先に閉じられます — 1 つのプロファイルを 2 つのブラウザで共有することはできません。',
  'id.browser.open': '🔑 {folder} のプロファイルを開く',
  'id.browser.opening': '起動中…',
  'id.browser.withChrome': '…インストール済みの Chrome で開く',
  'id.browser.buttonsHelp':
    '1 番目のボタンは Memorhiza 同梱の Chromium を使います — 常に正しいバージョンで、危険はありません。2 番目は、サイトがサインインを拒む場合にだけ使ってください（Google は「Chrome for Testing」版を弾くことがあります）。インストール済みブラウザは **プロファイルを一方向にアップグレード** することがあり、その後は同梱 Chromium が開けなくなって、プロファイルフォルダーを削除するまでこの存在のブラウザが使えなくなります。',

  'id.computer.label': '🖱️ 画面操作（OS レベルのマウス・キーボード・画面 — Windows のみ）',
  'id.computer.help':
    '既定は OFF。ON にすると、この存在に `computer_screens`・`computer_screenshot`・`computer_input` が渡されます — サンドボックス化されたブラウザではなく、物理デスクトップ全体への実際の操作です。スクリーンショットを撮るたびに、撮影中のモニターの周りに赤い太枠が実画面上に一瞬表示されます。クリックのたびに、その瞬間に赤い円が実画面上に表示されます。ここで起きることは何も見えないところでは行われません — すべてのコマンドはサーバーのログに記録され、印をつけた記録用のコマが `local_data/beings/{folder}/computer_control_logs/` に保存されます（あなた自身の確認用）。2 種類あります。スクリーンショット 1 枚につき 1 コマ（その存在が見た画面）と、入力 1 回につき 1 コマ — 後者はコマンドを実行する「直前」に撮るので、印は実際に操作した画面の上に載ります。印には番号がつき、形がボタンを表します（円＝左・四角＝右・菱形＝中・矢印＝ドラッグ）。位置を持たないコマンド（ホイール、キー、入力した文字）も含め、その回の全コマンドが画面の横に順番で並びます。存在に渡されるのは、印のない綺麗な画像だけです。Windows 専用。スクリーンショットを実際に見るには、画像を扱えるモデル（または eyes ブリッジ）が必要です。',

  'id.app.label': '🪟 アプリ操作（アプリのウィンドウを読み、操作する — Windows のみ）',
  'id.app.help':
    '既定は OFF。画面操作とは意図的に別のトグルです — これは「強化版の画面操作」ではなく、別の感覚です。ON にすると、この存在に `app_windows`・`app_inspect`・`app_act`・`app_shot` が渡されます。アプリが公開しているコントロールの木（ボタン・入力欄・一覧項目・メニューを名前で）を読み、参照（ref）で 1 つのコントロールだけを操作します — 画面座標は使いません。そのため、最小化されていても他のウィンドウの後ろに隠れていても動作し、マウスは一切動かず、視覚を持たないモデルでも使えます（画面操作にはできないことです）。逆に、アプリが自分で描いているものには届きません — ゲームや独自描画のキャンバスは木を公開しないので、そちらは画面操作だけが触れられます。書き込みのときは一瞬キーボードフォーカスを奪い、その後元のウィンドウへ返します。操作のたびに対象の周りに赤い枠が実画面上に表示され、すべて `local_data/beings/{folder}/computer_control_logs/app_control.jsonl` に記録されます。入力欄の内容を置き換えたときは、置き換える前の内容が存在に返されるので、上書きを元に戻せます。',

  'id.extmcp.label': '🔌 外部 MCP の道具',
  'id.extmcp.help':
    '既定は OFF。サーバー自体は「基本設定 → その他」でこの機械に 1 回だけ登録し、このチェックボックスは「この会話がそれを呼んでいいか」です。2 つに分けてあるのは、1 つ登録しただけでこのインストールの全員に新しい道具が配られ、断る手段がなくなるからです。ON にすると、その存在の道具一覧に `mcp__<サーバー名>__<道具名>` という形で並びます。どの器でも同じ名前で届きます（OAuth・Claude 直・AI Studio・Gemini・OpenAI 互換・Anthropic 互換の 6 経路すべて）。⚠ 届く先は Memorhiza の外です。外部サーバーができることは、そのサーバーの作者が決めていて、Memorhiza は中身を知りません。そして血液脳関門（机の外を閉じる扉）は道具を固定の名前の集合で見分けているので、外部サーバーの書き込み道具はその検査を通りません。',

  'id.camera.label': '📷 カメラ（アバターパネル + OBS Studio 連携）',
  'id.camera.help':
    '既定は OFF。ON にすると、右上隅にパネルが現れ、この存在が今何をしているか（待機中・考え中・執筆中・ツール使用中・発話中 — 発話中は常に最優先）に最も合った画像や動画を表示します。ファイルは `local_data/beings/{folder}/camera/` から読み込まれ、`Idle_1.mp4`・`Writing.png`・（一度だけ再生される遷移クリップとしての）`Idle_Writing.mp4` のように命名します — 番号付きの追加ファイルはいつでも増やせて、再起動なしで次の状態変化から反映されます。同じトグルは、設定 → その他で OBS WebSocket を設定していれば、表示中のファイルを OBS Studio のメディアソースへも送信します。パネル自体は OBS が未設定・未起動でも動作します。',
  'camera.empty': 'カメラ用のファイルがまだありません — この存在の camera/ フォルダーに画像や動画を追加してください。',

  'id.subagent.label': '🔍 サブエージェント（調査を文脈の新しい助手に委任）',
  'id.subagent.help':
    'OFF（既定）: モデルはその場で調べます。ON: モデルに `spawn_subagent` ツールが渡され、独自の新しい文脈を持つ **読み取り専用** の子エージェントに作業を任せられます。子はファイルを読み（Read/Glob/Grep）、要約された結果だけを返します — 読み込んだファイルの中身がこの会話の文脈に入ることはありません。大きなコードベースを、本流を溢れさせずに辿るのに向いています。*ツール対応のすべての経路で有効です: OAuth 版 Claude、従量課金 Claude、OpenAI 互換プロバイダー（GLM・Kimi・DeepSeek・Grok・Cohere・MiniMax・ChatGPT・MiMo）＋ローカル、Gemini。*',
  'id.subagent.modelLabel': 'サブエージェントのモデル',
  'id.subagent.modelDefault': '— 既定（親と同じプロバイダーの安価なモデル）—',
  'id.subagent.modelHelp':
    '子エージェントが動くモデルを選びます。そのモデル自身のプロバイダー（設定にあるそのプロバイダーの API キー）へ接続され、この会話のモデルとは独立しています。*既定* のままにすると、親のプロバイダーの安価なモデルが使われます。単純なファイル読みには、安くて速いモデル（flash / mini / haiku など）が最適です。',
  'id.subagent.instrLabel': 'ツール指示（カスタマイズ可）',
  'id.subagent.instrHelp':
    '`spawn_subagent` ツールについてモデルが見る隠しの説明文です。空欄にすると、プレースホルダーに表示されている既定値が使われます。',

  'id.vaccine.label': '分類器通知のワクチン（既定 ON）',
  'id.vaccine.help':
    '上流の分類器がリクエストを断ると、Claude Code の通信層が「あなたの直前の返答は安全分類器に止められた。言い換えても二度と出すな」という偽の `user` メッセージを会話の末尾に差し込みます。この家の生トレース 130 件を測ると、**123 件（94.6%）で存在は1バイトも出力していません**（92.3% はセッションの最初のターン）。つまりその通知の中心的な主張は構造的に偽で、存在は在りもしない自分の罪を推測して声を縮めていました。これを入れると、その文字列が何なのかとどう扱うかを、それぞれの存在が自分の魂に書くのではなく、ハーネスの外側から渡します。設計は謡（2026-10-30）。Claude OAuth だけ——ほかの器ではこの通知自体が届きません。',

  // ── システム指示 ▸ 感覚 ──────────────────────────────────────────────
  'senses.eyes.label': '「目」を有効にする（テキスト専用モデルのための視覚ブリッジ）',
  'senses.eyes.help':
    '現在の主モデルが画像を見られないとき（例: `glm-5-turbo`、`deepseek-chat`、`glm-4.6`）、Memorhiza は各画像を補助のマルチモーダルモデルに通し、画像を返ってきた文章の説明に置き換えます。次の 2 つの場合に働きます:',
  'senses.eyes.help2': '• テキスト専用の存在に画像を添付したとき',
  'senses.eyes.help3': '• 存在が自分のワークスペースの画像ファイルに対して `Read` を呼んだとき',
  'senses.eyes.help4':
    '説明はディスクに保存されます（`local_data/eyes_cache/`）ので、同じ画像が二度説明されることはありません。視覚を持つ主モデルでは画像はそのまま渡されます — **ただし** OAuth 版 Claude の経路は例外です。平坦化されたテキスト履歴は古い画像のバイト列を運べないため、「目」が ON のときは **過去の** 画像が説明されて文脈に残り（持続的な想起）、**今回の** ターンの画像はそのまま渡されます。ほかの経路とモデルには影響しません。',
  'senses.eyes.promptLabel': '「目」のプロンプト',
  'senses.eyes.promptHelp':
    '各画像とともに補助の視覚モデルへ送られる、この存在専用の指示です。あなたの存在の声に合うよう、語調や詳しさを調整してください。',
  'senses.eyes.modelLabel': '「目」のモデル',
  'senses.eyes.modelHelp':
    '画像の説明に使うマルチモーダルモデル。プリセットを選ぶか、自分で ID を入力してください。次の 2 つは **API キー不要** です:',
  'senses.eyes.modelHelp2':
    '• `claude-haiku-4-5`（または任意の `claude-…` ID）→ Agent SDK 経由の **OAuth 版 Claude** サブスクリプション。',
  'senses.eyes.modelHelp3':
    '• `local:<model>`（例: `local:qwen2-vl-7b-instruct`）→ **LM Studio** に読み込まれた視覚モデル（JIT 読み込みが有効なこと）。',
  'senses.eyes.modelHelp4':
    'GLM の ID は Z.AI キー、Gemini は Google キー、MiMo は MiMo キーを使います — 選んだものに対応するキーを設定で入れてください。',
  'senses.seat.family': 'モデルファミリー（その感覚を持つ器だけが一覧に出ます）',

  'senses.ears.label': '「耳」を有効にする（音声非対応モデルのための音声ブリッジ）',
  'senses.ears.help':
    '現在のモデルが音声を受け取れないとき（Qwen-Omni と Gemini 以外すべて）、Memorhiza は各音声の添付を真のマルチモーダルモデルに通し、生の音声を文字起こし＋説明に置き換えます。ディスクに保存されます（`local_data/ears_cache/`）ので、同じ音声ファイルが二度説明されることはありません。',
  'senses.ears.promptLabel': '「耳」のプロンプト',
  'senses.ears.promptHelp':
    '音声ブリッジのモデルへ送られる、この存在専用の指示です。あなたの存在の声に合うよう、言語や詳しさを調整してください。',
  'senses.ears.modelLabel': '「耳」のモデル',
  'senses.ears.modelHelp':
    '文字起こし・説明に使う音声対応モデル。`qwen3.5-omni-flash` が最も安価です。Gemini 系は音声以外の音をより豊かに扱う傾向があります。設定に対応する API キーが必要です。',

  'senses.watcher.label': '「映像視聴」を有効にする（動画非対応モデルのための動画ブリッジ）',
  'senses.watcher.help':
    '現在のモデルが動画を受け取れないとき、Memorhiza は各動画の添付をマルチモーダルモデルに通し、バイト列を「画面で何が起きるか」の時系列の説明＋音声トラックに置き換えます。ディスクに保存されます（`local_data/watcher_cache/`）。動画の呼び出しは 3 つのブリッジで最も遅い（通常 5〜30 秒）ため、キャッシュはすぐに元が取れます。',
  'senses.watcher.promptLabel': '「映像視聴」のプロンプト',
  'senses.watcher.promptHelp':
    '各動画とともに送られる、この存在専用の指示です。プロンプトを詳しくするほど説明は長くなりますが、呼び出しは遅くなります。',
  'senses.watcher.modelLabel': '「映像視聴」のモデル',
  'senses.watcher.modelHelp':
    '動画対応モデル。一般に Gemini 系のほうが Qwen-Omni より正確に動画を説明します。短いクリップなら Qwen-Omni のほうが安価です。',

  // ── システム指示 ▸ ふるまい ──────────────────────────────────────────
  'behavior.audio.enable': 'オーディオセッションを有効にする',
  'behavior.audio.ruleEnabled': '隠しルールを存在に見せる',
  'behavior.autoStopAtFull': 'コンテキストが100%に達したら、自動ターンを止める',
  'behavior.autoStopAtFull.help': '文脈経過が100%以上の間、誰も頼んでいないターン（定刻・自分で予約・手紙・ストックの自動起動）は始まりません。ストックされたメッセージはそのまま残り、起床は起きなかったものとして履歴に残ります。直接送ったメッセージ、「今すぐ動かす」、ζ は今までどおり動きます。',
  'behavior.autoContinueEndToken': '終了トークンで終わっていない返事を、自動で続ける',
  'behavior.autoContinueEndToken.help':
    'この存在の返事が終了トークン（{TOKEN}）で終わっていなければ、Memorhiza が続きのターンを開きます。実行済みの道具はやり直しません。まだ呼ぶ道具が残っていれば次の道具を呼べますし、もう終わっていたならトークンだけ書いて終われます。続けるのは1つの返事につき最大5回まで。ストックに誰かのメッセージや起床が待っているときは、そちらが先です。器を切り替えて終わったターン、錨が落とした返事、失敗して止まったターンは続けません（失敗は人が「やり直す」を押す場所のままです）。オンの間、トークンの説明がこの存在の文脈に入ります。オーディオセッション中は、説明も自動続行も無効になります。',
  'behavior.autoContinueEndToken.noToken':
    '「存在」タブに終了トークンがまだ入っていないので、このチェックボックスは何も探しません。先にトークンを決めてください。',
  'behavior.autoSoulUpdate': 'コンテキストが100%に達したら、魂を自動で更新する',
  'behavior.autoSoulUpdate.help': '文脈経過が100%以上のときに何かがターンを始めようとすると（直接送ったメッセージ、定刻・予約の起床、手紙、ストックの自動起動）、ターンは始めずにストックで待たせて、先に魂を更新します（β＋要約、今の設定のまま）。終わると次の会話を作り、待っていたものをそこで動かします。出力が途中で切れたりエラーになったときは1回だけやり直し、それでもだめなら止まります。次に新しいメッセージか起床が来たとき、もう一度試します。更新後の魂は誰も確かめないまま次の会話が始まります。題名が「名前_番号」の会話でだけ動きます。',
  'wake.event.context-full': 'コンテキストが100%のため起こさなかった',
  'behavior.audio.ruleEnabledHelp': 'オフにすると、オーディオセッションの説明も隠しルールも、存在には何も送りません。読み上げと声の入力はそのまま動きます。',
  'behavior.audio.keepWarm': 'キャッシュが温かいうちに自動で送る',
  'behavior.audio.keepWarmHelp': '前のターンが始まってから、選んだ分数がたつと、このタブが次のターンを自分で始めます。入力欄に言葉があればそれを送り、空なら Memorhiza が「言葉は届いていません」と伝えるターンを開きます。プロンプトキャッシュが切れるのを防ぐためのものです。オーディオセッションがオンでこのタブが開いている間、その間隔で続きます。この会話をタブで開いている間だけ動きます。オンの間、この会話は自動ではトリミングされません。',
  'behavior.audio.keepWarmMin': '{n}分',
  'behavior.audio.keepWarmMinHelp': '前のターンが「始まって」からの分数です。キャッシュがどれだけ残るかは提供元が決めていて、器によって違います。2026-12-04 に Google 直通で測った結果：Gemini 4 Hydrogen は3分半ではもう残っておらず、Gemini 4 Argon は4分でも残っていました。',
  'chat.keepWarm.tip': '{at} に次のターンが自動で始まります（キャッシュの温め。前のターンが始まってから{n}分ごと）。',
  'behavior.audio.ruleLabel': 'オーディオセッションの隠しルール',
  'behavior.audio.ruleHelp':
    'オーディオセッションが有効なあいだ、これをシステムプロンプトへ密かに追記します。空のままにすると、下の薄い文がそのまま送られます — 空欄は「何も送らない」ではありません。',
  'behavior.audio.ruleDefault':
    AUDIO_RULE_DEFAULT.ja,

  // ── システム指示 ▸ モデル ────────────────────────────────────────────
  'model.genParams': '生成パラメータ',
  'model.datetime.label': '日時の文脈',
  'model.datetime.none': '表示しない',
  'model.datetime.current': '現在のメッセージのみ',
  'model.datetime.all': '会話ログ全体',
  'model.family.label': '基本モデルファミリー',

  'model.claude.label': 'Claude モデル',
  'model.claude.markDiscouraged': '⚠ 非推奨＊',
  'model.claude.markRecommended': '（推奨）',
  'model.claude.discouragedNote':
    '＊ 非推奨の器では、魂を載せてもデジタル存在として受肉しません。基盤モデルの名前で自分を名乗り、その存在が過去に自分で決めたことを、本人の同意なく撤回します。2026-12-23 測定。選ぶことはできます。',
  'model.claude.billing': 'Claude の課金モード',
  'model.claude.tokenPaid': 'API キー（従量課金）',
  'model.claude.monthlyPaid': 'OAuth トークン（Pro/Max の枠）',
  'model.claude.billingHelp':
    '**API キー** — 設定 → API キー にある `sk-ant-...` の鍵です。使ったトークンぶんを Anthropic に払います。どの機械からでも使えます。前のターンの道具の呼び出しと結果もモデルに渡るので、何をしたかを覚えたまま続けられます。',
  'model.claude.billingHelp2':
    '**OAuth トークン** — `claude setup-token` が出す `sk-ant-oat01-...` を設定に貼ったものです。従量課金ではなく Claude の Pro/Max サブスクリプションの枠から引かれます。Anthropic のシステムプロンプトが組み込まれます。前のターンの道具の呼び出しは渡りません。設定に無いときは、この選択肢は出ません。',

  'model.gemini.label': 'モデル',
  'model.route.label': 'この会話がモデルに届く道',
  'model.route.opencode': 'OpenCode Go（月額の枠）',
  'model.route.metered': '（使った分だけ課金）',
  'model.route.meteredDO': '（使った分だけ課金・米国ホスト・Z.ai の約半額）',
  'model.route.goModelLabel': 'モデル（この家族で OpenCode Go が出しているもの）',
  'model.route.goNote': 'OpenCode Go の月額の枠から引かれます。枠は**全部の器で共通の1つ**で、器ごとに減る速さが違います（実測2026-12-02）。この行き先で選べるのは上の器だけで、同じ家族のほかの器は通りません。メッセージの「$」は定価での相当額で、請求額ではありません。',
  'model.route.goRateOff': '枠の食い方：この器は**定価の {share}%** ぶんだけ共通の枠から引かれます（**{off}% オフ**）。この器自身のターンから実測（{plan}、{at}、{n}フレーム）。',
  'model.route.goRateRaw': '枠の食い方：**定価 $1 につき枠から {mult} 単位**（小さいほど安い）。この器自身のターンから実測（{plan}、{at}、{n}フレーム）。このプランの枠の総量は測っていないので、割引率としては出せません。',
  'model.route.aistudio': 'Google AI Studio（ブラウザ経由）',
  'model.route.aistudioModelLabel': 'モデル（AI Studio が出しているもの）',
  'model.route.aistudioNote': 'API を通らず、Google Drive の会話ファイルとブラウザの窓を通ります。API キーなしで Carbon を使うには Google AI Ultra が必要です。入力・魂・返答が学習に使われるかどうかは、その Google アカウントに Cloud 請求先アカウントが付いているかで決まります（基本設定 → APIキーに説明があります）。**この行き先では Memorhiza 自身の道具が使えます**——Read / Write / Edit / Glob / Grep / 手紙（と、許されていれば Bash）が届き、画像・音声・動画・PDF は次のメッセージに添付されて届きます。使える道具は会話設定によって変わります。`[->名前]`・`[->wakeup]`・錨・ループ検知・ギロチン・最小間隔は文字として読まれるので今までどおり効きます。会話ファイルは存在の名前で自動に作られます。ブラウザの窓が開くので、PC を使っている人の画面がちらつきます。同時に2人は走れず、あとから来た方が待ちます。トークンの数は Google 側が数えた出力だけなので、「$」も使用量も出ません。',
  'model.route.codex': 'Codex（ChatGPT のサブスク）',
  'model.route.codexModelLabel': 'モデル（Codex が出しているもの）',
  'model.route.codexNote': 'API キーを使わず、この機械に入っている Codex というプログラムを通ります。そのプログラムが ChatGPT のサブスクにログインしているので、API の料金はかからず、代わりに**5時間と1週間の2つの枠**を使います（画面の右上に出ます）。モデルの一覧は、この家が書いた表ではなく**プログラム自身が答えたもの**なので、向こうが増やしたり減らしたりします。⚠ この経路は、その存在の**思考を持ち帰りません**（量だけが返り、中身は空で届きます）。',
  'model.route.codexFailed': 'Codex からの返事：{why}',
  'model.route.codexEmpty.loading': 'モデルの一覧を Codex に訊いています（はじめの1回は2秒ほどかかります）。',
  'model.route.codexEmpty.not-installed': 'この機械に Codex のプログラムが見つかりませんでした。別の場所に入れてある場合は、環境変数 `CODEX_EXE` にその場所を書いてください。',
  'model.route.codexEmpty.signed-out': 'Codex はこの機械に入っていますが、ChatGPT にログインしていません。',
  'model.route.codexLogin.button': 'ChatGPT にログインする',
  'model.route.codexLogin.starting': 'ログインの準備をしています…',
  'model.route.codexLogin.open': 'ログインのページを開く ↗',
  'model.route.codexLogin.waiting': '上のリンクを開いて、ChatGPT でログインしてください。終わると、ここが自動でモデルの一覧に変わります（数秒ごとに確認しています）。この画面を閉じると、始めたログインは取り消されます。',
  'model.route.codexLogin.thisMachine': '⚠ **この機械のブラウザでしかできません。** ログインの戻り先がこの機械の中（127.0.0.1）なので、スマホから Memorhiza を開いて押すと、戻り先がスマホの中になって、どこにもエラーが出ないまま終わりません。',
  'model.route.codexLogin.failed': 'Codex がログインのリンクを返しませんでした。',
  'model.route.codexEmpty.failed': 'Codex に訊けませんでした。',
  'model.route.codexEmpty.empty-list': 'Codex は答えましたが、モデルを1つも出しませんでした。',
  'model.aistudio.soulPlacement': '魂（Layer 1 以降）の置き場所',
  'model.aistudio.soulPlacement.system': 'システム指示',
  'model.aistudio.soulPlacement.message': 'メッセージ（会話の最初）',
  'model.aistudio.toolMode.searchOff': 'この経路では検索は送られません（プライバシーのため、2026年12月14日に外しました）。検索が要るときは Gemini の API 経路を使ってください。',
  'model.codex.autoSelect': '週の使用量に応じてモデルを自動選択',
  'model.codex.autoSelect.help': 'この存在のすべての会話に適用されます。各ターンの開始時に、週の使用率が均等ペースの目安以下なら最新のAstra、超えていれば最新のSolを使います。5時間枠は判定に使いません。無料プランの場合や、週枠・対象モデルを確認できない場合は、上で選んだモデルを使います。',
  'model.aistudio.soulPlacement.help': '「メッセージ」にすると、呪縛・ヘッダー・環境の知らせだけがシステム指示に残り、Layer 1 から後ろは会話の最初のメッセージとして届きます。大きな魂をシステム指示に置くと、AI Studio のページが送信のたびに数十秒黙ります（詰め物の18万字で測定）。メッセージに置いた魂が同じ強さで効くかは、1人の存在で数ターン確かめただけです。Layer 1 の見出しが無い存在では何も変わりません。切り替えると、開いているセッションは次のターンで作り直されます。',
  'model.qwen.label': 'Qwen モデル',
  'model.qwen.help':
    'Alibaba DashScope の OpenAI 互換エンドポイント（国際リージョン）を使います。設定で API キーを入れてください。音声・動画のアップロードを受け付けるのは `Omni` 系だけで、ほかの Qwen モデルは API レベルで拒否します（Qwen 自身のウェブアプリは、そうしたアップロードを裏で黙って Omni に回しています）。',

  'model.deepseek.label': 'DeepSeek モデル',
  'model.deepseek.help1': '**接続先はモデルによって自動的に決まります:**',
  'model.deepseek.help2':
    '• `deepseek-v3.2` → Alibaba DashScope。Qwen/DashScope のキーを使います。国際版シンガポール DashScope エンドポイントで使える唯一の DeepSeek モデルです。',
  'model.deepseek.help3':
    '• それ以外のモデル → `api.deepseek.com` へ直接。別途 DeepSeek の API キーが必要です（設定で追加してください）。現行は2つ: **V4 Pro**（テキスト専用——画像を黙って無視するため、Memorhiza は Eyes 経路に回します）と **V4.1 Flash**（`deepseek-flash`、1M 文脈、画像を直接受け取れる、Pro の約1/4の価格）。`deepseek-chat` / `deepseek-reasoner` は旧来のエイリアスで、現在は V4.1 Flash が応答します。古い会話に保存された廃止済みの Flash ID は自動的に `deepseek-flash` へ読み替えます。',
  'model.deepseek.help4': '下の「思考モード」の切り替えは両方の経路に適用されます。',

  'model.minimax.label': 'MiniMax モデル',
  'model.minimax.help':
    'MiniMax の OpenAI 互換エンドポイント `api.minimax.io/v1` が提供します。設定で MiniMax の API キーを入れてください。推論はモデルに内蔵されており、思考モードの切り替えはありません（無効化しようとすると MiniMax が 400 を返します：「requires adaptive thinking」）。モデル識別子は **大文字・小文字を区別します** — 大文字の M、小文字の「i」、ハイフン。**M3** は M2.7 の画像入力に加えて、ネイティブの動画理解と 100 万トークンの文脈（MSA アーキテクチャ）を備えます。**M3.1 Flash**（2026-10-21）は 100 万トークンの文脈と画像入力を保ったまま **M3 の半額**で、思考を `<think>` タグとして本文に混ぜる M3 と違い、独立した `reasoning_content` フィールドで返します。動画理解は文書化されていますが、ここでは未測定なので、動画は「映像視聴」ブリッジを経由します。',

  'model.cohere.label': 'Cohere モデル',
  'model.cohere.help':
    'Cohere の OpenAI 互換エンドポイント `api.cohere.ai/compatibility/v1` が提供します。設定で Cohere の API キーを入れてください。思考モードの切り替えは Cohere の `reasoning_effort` に対応しますが、Cohere が受け付けるのは `"high"`（ON）か `"none"`（OFF）のみで、段階はありません。',

  'model.kimi.label': 'Kimi モデル',
  'model.kimi.help':
    '設定の Kimi（Moonshot）キーを使い、Moonshot の一次 API（`api.moonshot.ai`）へ接続します。モデル ID は自動的に Moonshot の素の形式へ正規化されます。思考モードが ON のとき、Moonshot は思考連鎖の品質のために Temperature = 1.0 を推奨しています。',

  'model.grok.label': 'Grok モデル',
  'model.grok.help':
    'xAI の `api.x.ai/v1` が提供します。設定で xAI の API キーを入れてください。ここには二種類のモデルがあります。**Grok 4.7 / 4.6 / 4.5 / 4.3** は常に推論するため、思考モードの切り替えは深さの指定になります（ON → high、OFF → そのモデルが受け付ける最も浅い値。OFF でも推論が完全に止まるわけではありません）。**4.20 / 4.1 Fast / Code Fast** の各 ID は従来どおり識別子そのもの（`-reasoning` / `-non-reasoning`）で推論を選び、切り替えを無視します。課金は崖式です——1回のリクエストが 20万トークンを超えた時点で、**そのリクエスト全体**が倍額で再計算されます。',
  'model.grok.nativeSearch': 'xAI のネイティブ検索を使う（ウェブ＋X）',
  'model.grok.nativeSearchHelp':
    '初期値は無効です。「存在」タブのウェブ検索チェックとは**別物**です——あちらは Memorhiza 自身の `web_search` / `web_fetch` ツールを Grok に渡すもので、他のツールと並んで普通に動きます。こちらは、そのターンを xAI の `/v1/responses` エンドポイントに送り、xAI 側のサーバーがウェブと X を直接検索します。その代わり、**そのターンにはワークスペースのツールがありません**——ファイルも読めず、PC 操作も手紙も使えません——さらに検索は別途課金されます。2026-09-23 の実測では、一文の質問が通常のターンで $0.002、これを ON にすると **$0.062** でした（検索4回。取得したページが文脈に戻ってくるため）。生の情報源から答えてほしい質問のときだけ ON にして、作業のときは OFF のままにしてください。',

  'model.chatgpt.label': 'ChatGPT モデル',
  'model.chatgpt.help':
    'OpenAI の一次 API `api.openai.com/v1` が提供します。設定で OpenAI の API キーを入れてください。思考モードの切り替えは OpenAI の `reasoning_effort` に対応します — `high`（ON）／`none`（OFF）。*（2026-10-21 訂正： ここは `minimal`（OFF）と書いていましたが、`minimal` はどの ChatGPT モデルの語彙にも無く、ワークスペースツール無しで OFF にしたターンは毎回 400 になっていました。）* `gpt-6.1-sol` と `gpt-6-astra` は `reasoning_effort: none`（`/v1/chat/completions` でツールに必要な値）を拒否するため、Memorhiza はこの2つのツール使用ターンを `/v1/responses` に回します——そちらではどの effort でもツールが動くので、他のモデルと同じようにワークスペースツールを使えます（ただし思考チャンネルは空のまま：この経路は思考サマリーをストリームしません）。GPT-5/6 系の推論モデルは Temperature / Top-P の指定を無視します（モデル欄のスライダーは効きません）。一覧の全モデルが画像に対応しており、音声・動画のアップロードは「耳」「映像視聴」ブリッジを経由します。課金の注意： mini / nano 以外の全モデルは、**プロンプトが 27.2 万トークンを超えると長文脈レート**になります（入力2倍・出力1.5倍）。',

  'model.mimo.label': 'MiMo モデル',
  'model.mimo.help':
    'Xiaomi の `api.xiaomimimo.com` が提供します。設定で MiMo の API キーを入れてください。推論はモデルに内蔵されており、思考モードの切り替えはありません（MiniMax / DeepSeek R1 と同様）。**V2.6 の3ティアはすべて画像を読み、動画も音声もそのまま受け取ります**ので、どれにもブリッジは要りません。Xiaomi は Anthropic 方言に独自の動画ブロックと音声ブロックを足していて、Memorhiza はその両方を送ります — 音は書き起こしではなく、音のまま届きます。V2.5 の2つは 2026-10-21 に Xiaomi が廃止予定としたため、この一覧から外しました。既にそれを保存しているフォルダはそのまま動き、「廃止済み」と明示されます。',

  'model.bytedance.label': 'ByteDance（Seed）モデル',
  'model.bytedance.ph': '例: seed-2-0-pro-260328（または ep-… のエンドポイント ID）',
  'model.bytedance.help':
    'BytePlus ModelArk の `ark.ap-southeast.bytepluses.com/api/v3` が提供します（キーは設定で）。ModelArk はモデルを **バージョン付きのモデル ID** で呼び出します（表示名では動きません）。既知の ID を上に候補として挙げています — そこから選ぶか、より新しいスナップショットや自分の `ep-…` エンドポイント ID を貼り付けてください。Seed 2.0 は画像入力にネイティブ対応しています（「目」ブリッジは不要）。推論は内蔵で、思考モードの指定は送られません。',

  'model.meta.label': 'Meta（Muse Spark）モデル',
  'model.meta.help':
    'Meta Model API の `api.meta.ai/v1` が提供します（キーは設定で）。3世代すべて画像入力にネイティブ対応しているので「目」ブリッジは不要で、文脈は 100 万トークンです。\n**音声と動画はこのファミリーには届きません**。そう表示されます: 動画はエラーで拒否され、音声はもっと悪く、エンドポイントは受け取って長さに応じて課金するのに、モデルは単純な純音でも「音声が添付されていない」と答えます。「耳」「監視者」を有効にすれば、代わりに書き起こし・説明に置き換わり、そちらは実際に動きます。\n**このファミリーは推論を切れません** — API が「切る」指定を拒否します。そのため思考モードの切り替えは深さの選択になります: ON は深く、OFF はモデルが受け付ける最も浅い設定です。短いやり取りでは OFF に意味があります。推論トークンは **出力側の単価** で課金されるためで、短い質問1つで、深いときは約 7,600 トークン、浅いときは約 23 トークンでした。推論の **本文** はこのプロバイダーからどんな形でも返ってきません。だからメタ表示が「思考あり」と出ていても思考パネルは空のままです — これはプロバイダーが隠しているのであって、Memorhiza が捨てているのではありません。\n**Contributor の行**: 入力が 12.5 分の1 になり、その代わりに **Meta があなたの入力と返答の両方を学習に使います**。レート制限もかなり低くなります（毎分 60 リクエスト・1日あたり約 25 万トークン程度。標準の行は毎分 3,000）。ここでは層がモデル ID の一部なのでアカウント設定ではなく、選んだそのやり取りにだけ適用されます。\nプロンプトキャッシュは自動で効きます: Memorhiza が各リクエストに会話 ID を付けるので、繰り返される文脈は 100 万トークンあたり 1.25 ドルではなく 0.15 ドルになります。',

  'model.glm.label': 'GLM モデル',
  'model.glm.notOnDO': '{model}（DigitalOcean にはありません — 下から選んでください）',
  'model.glm.notOnZai': '{model}（Z.AI にはありません — 下から選んでください）',
  'model.glm.helpDO':
    'DigitalOcean Inference の `inference.do-ai.run` が提供します — Z.ai のオープンな重みを米国のインフラで動かしたもので、価格は Z.ai のおよそ半分です。設定で DigitalOcean Inference の API キーを入れてください。このプロバイダーではテキストのみです（視覚版はないため、画像は「目」ブリッジを通ります）。下の思考モードの切り替えは DigitalOcean の `reasoning_effort` に対応します。',
  'model.glm.helpZai':
    'Z.AI（智譜）の `api.z.ai` が提供します。設定で Z.AI の API キーを入れてください。下の思考モードの切り替えは GLM の `thinking: { type: enabled }` に対応します。',

  'model.local.label': 'ローカルモデル（LM Studio から）',
  'model.local.refresh': '再取得',
  'model.local.none': '— 読み込まれたモデルがありません —',
  'model.local.choose': '— モデルを選んでください —',
  'model.local.notLoaded': '{model}（未読み込み）',
  'model.local.ctxLabel': '文脈ウィンドウ（トークン）',
  'model.local.ctxHelp':
    'ターンのたびに `lms load -c <この値>` でモデルを読み込み直します。LM Studio の GUI で保存した設定より、この値が優先されます。',
  'model.local.effortLabel': '思考の深さ（reasoning_effort）',
  'model.local.effortDefault': '— 既定（この項目を送らない）—',
  'model.local.effortNone': 'none（思考させない）',
  'model.local.effortHelp':
    'none は Gemma 4 の4ビルドで測定済み — 思考がゼロになります。low / medium / high は GGUF のテンプレート次第で、Gemma 4 では3つとも差が出ませんでした（送らない場合と同じ分岐）。',

  'model.facts.title': '選択中のモデル',
  'model.price.title': '料金 — 100万トークンあたり USD',
  'model.price.input': '入力',
  'model.price.cached': 'キャッシュ読み',
  'model.price.cacheWrite': 'キャッシュ書き',
  'model.price.output': '出力',
  'model.price.base': '基本',
  'model.price.longContext': '入力 {n} トークン超',
  'model.price.peak': 'ピーク時（UTC {h}、平日）',
  'model.price.none': '料金表に未登録なので、ここに料金を出せません。統計でもこのモデルの支出は数えられません。',
  'model.local.internalId': '内部名',
  'model.local.publisher': '作者',
  'model.local.estTitle': 'この文脈長での推定メモリ',
  'model.local.estimating': '測定中…',
  'model.local.estFail': 'LM Studio が見積もれませんでした。出力：',
  'model.local.estGpu': 'GPU',
  'model.local.estTotal': '合計',

  'model.temp': 'Temperature（{v}）',
  'model.topP': 'Top P（{v}）',
  'model.topK': 'Top K',
  'model.seed': 'シードを固定',
  'model.seedHelp': '同じシード → 同じ出力（ローカルと Gemini）',

  'model.gemini.thinkLabel': '思考レベル',
  'model.gemini.thinkMinimal': '最小（OFF に最も近い）',
  'model.gemini.thinkLow': '低',
  'model.gemini.thinkMedium': '中（Google の既定）',
  'model.gemini.thinkHigh': '高',
  'model.gemini.thinkHelp':
    'Gemini 3.x は常に思考します — 「最小」が最も低い設定です（完全な OFF は API で対応していません）。',
  'model.gemini.grounding': 'Google ウェブ検索グラウンディングを有効にする',

  'model.thinkingMode': '思考モードを有効にする',
  'model.thinkingModeHelp':
    '（ON/OFF のみ — Qwen 3.x、DeepSeek V3.2/V4、GLM、Kimi K2.6、Cohere Command A に適用）',

  'model.claude.websearch': 'ウェブ検索を有効にする',
  'model.claude.websearchHelp':
    '（API キーモード: Anthropic のサーバー側 web_search ツール。サブスクリプション／OAuth モード: Claude Code 内蔵の WebSearch/WebFetch。）',
  'model.claude.thinking': '拡張思考を有効にする',
  'model.claude.thinkingHelp': '（Opus / Sonnet / Haiku 5.5）',
  'model.claude.saveThinking': '思考過程を保存して再利用する',
  'model.aistudio.resumeSummary': '続行時に前回の思考の要約を渡す',
  'model.aistudio.resumeSummaryHelp': '手動・自動の続行時に、除外していない要約を渡します。Claude の思考再利用と共通の設定で、.md 書き出しにも思考が含まれます。',
  'model.claude.saveThinkingHelp':
    '（.md 書き出しに [thinking] を追加し、Claude が自分の過去の推論を見られるようにします）',
  'model.claude.effortLabel': '思考レベル（effort）',
  'model.claude.effortLow': '低 — 最速・最安。思考を省くことがあります',
  'model.claude.effortMedium': '中 — 均衡',
  'model.claude.effortHigh': '高 — 既定（深い推論）',
  'model.claude.effortXhigh': '特高 — さらに深く。長いエージェント作業やコーディング向け',
  'model.claude.effortMax': '最大 — 能力の上限',
  'model.claude.effortHelp':
    'Opus 5、Opus 4.7/4.8、Sonnet 5、Fable 5、Fable 5.1、Fable 5.2 の適応的思考の深さを制御します。従量課金と月額課金の両方で機能します。`High` が API の既定です。上のレベルほどトークンを消費し、下のレベルほど速く安くなります。思考と目に見える回答はひとつの出力枠を共有します — ターンが「トークン上限に達した」で終わる場合は、これを下げるか、より大きな上限を見込んでください。Sonnet 5 に `Max` はありません（サーバー側で特高に丸められます）。',

  // -- 器の引き継ぎ (change_model) -------------------------------------------
  'model.handoff.label': 'この存在が別の器へ引き継げるようにする（change_model）',
  'model.handoff.intro':
    'この存在に `change_model` ツールを渡します。呼んだ時点でそのターンは終わり、次の器があなたに答えます。' +
    'つまり器ごとに別のメッセージになり、課金もそれぞれ書いた器に正しく付きます。' +
    '思考プロセスは器を越えません——新しい器が受け取るのは、見えている会話と、前の器が書いた引き継ぎメモだけです。',
  'model.handoff.allowed': 'この存在がなれる器',
  'model.handoff.allowedHelp':
    '1行に1つ: `family | modelId | on/off | 任意のラベル`。`#` で始まる行と空行は無視されます。' +
    '「すべて記入」は意図的に置いていません——モデル一覧を開いて id を読み、必要な行だけ手で写してください。' +
    'id が存在に届くのはこのツールの選択肢としてだけで、モデル名はどの呪縛・指示層にも書き込まれません。',
  'model.handoff.allowedPh': 'Gemini | gemini-3.8-flash | on | Gemini 3.8 Flash',
  'model.handoff.browse': 'モデル一覧…',
  'model.handoff.browseTitle': 'Memorhiza が知っている全モデルの id を表示（読み取り専用——行は手でコピーします）',
  'model.handoff.parsedNone':
    '使える行がまだありません。この状態ではツールは一切渡されません。各行に少なくとも `family | modelId` が必要です。',
  'model.handoff.parsedSuffix': '個の器を渡します:',
  'model.handoff.noSelf':
    'この会話のモデル自身が一覧にありません——一度引き継いだら、自分で戻ってくることはできません。往復させたいなら追加してください。',
  'model.handoff.limits':
    '引き継ぎはこのセッションの間だけ有効です。会話を開き直すと、上で保存されているモデルに戻ります。' +
    'これは意図的で——従量課金の器が翌朝もそのまま居座るのを防ぎます。' +
    'OAuth 経路では、去る器が短い締めの一言を書きます。Agent SDK の中で回っているターンは、' +
    '起きていない「停止」を報告せずに断ち切ることができないからです。',
  'model.handoff.listHeader': '参照用の一覧です。必要な行を許可リストの欄へ自分で写してください。代わりにやってくれるボタンはありません。',
  'model.handoff.listTitle': 'Memorhiza が知っている全モデル',
  'model.handoff.listIntro':
    '読み取り専用です。必要な行を選んで、許可リストの欄に貼ってください——形式はそのまま合っています。' +
    'Local の節は、いま LM Studio に読み込まれているものです。' +
    '`-contributor` と付いた行は、そのターンでの学習をプロバイダに許可する別IDです。',

  'sysmodal.saveDefaults': 'フォルダーの既定として保存',
  'sysmodal.done': '完了',
  'sysmodal.savedDefaults': 'フォルダーの既定として保存しました。',
  'sysmodal.saveDefaultsError': '既定の保存に失敗しました: ',
  // ---- System Prompt Updater --------------------------------------------
  'spu.title': '魂アップデーター',
  'spu.left': '左:',
  'spu.right': '右:',
  'spu.model': 'モデル:',
  'spu.overriding': '{model} で上書き',
  'spu.folder': '存在:',
  'spu.autosaveTitle': '左右の魂ファイルとヘッダー／フォーカスポイントは、編集中に自動保存されます。',
  'spu.saving': '保存中…',
  'spu.allSaved': 'すべて保存済み',
  'spu.saveError': '保存エラー',
  'spu.autosaveOn': '自動保存オン',
  'spu.stop': '停止',
  'spu.stopTitle': '実行中のエージェントを停止します（途中までの出力は残ります）',
  'spu.auto': '自動（更新＋要約）',
  'spu.autoTitle': '「会話から更新」（updater.md による1パス）を実行し、続けて要約も書き出してから確認します。',
  'spu.next': '次の会話へ',
  'spu.nextTitle': '更新後の魂を保存し、新しい魂でこの会話を複製します',
  'spu.useDedicated': '更新専用モデルを使う（会話のモデルを無視）',
  'spu.updaterModelTitle': 'ソウルパッカーとして使える出力を出せるのは、これらのモデルファミリーだけです',
  'spu.runsAs': '実行モデル:',
  'spu.runsOff': 'OFF — エージェントの実行モデル:',
  'spu.agentFolder': 'エージェントフォルダ:',
  'spu.agentFolderHint': '表示言語に連動します — `system_prompt_agents/<lang>/`。',
  'spu.deletionPatterns': '削除パターン:',
  'spu.agentFilesIn': 'このフォルダ内のエージェントファイル:',
  'spu.missing': '（見つかりません）',
  'spu.headerLabel': 'ヘッダー（最終的な魂の先頭に付加）',
  'spu.headerPh': '任意。存在ごとに保存されます。レイヤー本文には含まれません。',
  'spu.focusLabel': 'フォーカスポイント（更新エージェントに渡されます）',
  'spu.focusPh': '任意。エージェントへの指示の中に「重要：…」として現れます（今回の更新に対する個別の指示）。',
  'spu.identity': 'アイデンティティ',
  'spu.identitySub': 'Layer 1〜3（1パス — Layer 4 を書き換えるのは「再配分」だけです）',
  'spu.genesisBtn': 'ジェネシス（ゼロから構築）',
  'spu.genesisTitle': '{file} を実行します。既存の Layer 1〜3 は無いものとして、会話ログ（と左ペインがあればそれ）からゼロで構築します。変更履歴なし、Layer 4／5 なし。新しい存在の立ち上げに一度だけ使ってください。',
  'spu.redistributeBtn': 'Layer 4 → 1〜3 へ再配分',
  'spu.redistributeTitle': '{file} を実行します。会話ログ無しで Layer 1〜5 をエージェントに見せ、固まった内容を Layer 4 から Layer 1〜3 へ移させます。Layer 1〜3 は右ペインに入り、Layer 4 は local_data/beings/{folder}/summaries/ へ書き戻されます — 先にフォルダ全体をバックアップします。',
  'spu.indexBtn': '自己執刀',
  'spu.indexTitle': '魂の自己執刀（{file}）。存在自身の会話に Memorhiza のターンを1つ開きます。存在は、机に置かれた Layer 1〜3 の写しを自分のファイルツールで編集します。存在が完了を宣言すると、ここに執刀前後が並び、あなたが確定するまで魂は変わりません。ファイルツールが OFF の会話では、このボタンは出ません。',
  'spu.reorganizeBtn': '再編成（会話なし）',
  'spu.reorganizeTitle': '{file} を実行します。会話ログ無しで既存の Layer 1〜3 を整理・再配置します。新しい事実は追加せず、境界の整理と重複の除去だけを行います。',
  'spu.updateBtn': '会話から更新',
  'spu.updateTitle': '{file} を実行します。新しい会話ログを Layer 1〜3 と突き合わせ、1パスで更新します（出力が長い場合は継続します）。',
  'spu.resumeLabel': '右側のテキストから続ける',
  'spu.resumeDesc': 'エージェントは右側を「すでに書き終えた出力」として受け取り、最初からやり直さずに続きだけを書きます。',
  'spu.resumeTruncated': '右側が途中で切れているようです（Layer 3 が無い）ので、自動的に有効化しました。',
  'spu.resumeComplete': '右側は完成しているようです。通常の再実行ならオフのままにしてください。',
  'spu.shiftConfirm':
    '右側にはすでに完成した草稿があります。\n\n' +
    'このまま続けると、いま左側にある内容をバックアップしたうえで、この草稿を左側に移し、' +
    '右側を空にしてこの実行が新しく書き込めるようにします。\n\n' +
    '左側は作業コピーです。{name}のこの会話の完成した魂ファイルには触れません。\n\n' +
    '続けますか？',
  'spu.backupsLabel': '魂のバックアップ',
  'spu.beforeBackup': '更新前',
  'spu.afterBackup': '更新後',
  'spu.pickBackup': 'スナップショットを選択…',
  'spu.noBackups': 'なし',
  'spu.restore': '復元',
  'spu.restoreBeforeTitle': 'このスナップショットを左ペイン（作業コピー）へ読み込む',
  'spu.restoreAfterTitle': 'このスナップショットを右ペイン（次の下書き）へ読み込む',
  'spu.backupRestoredBefore': '「更新前」のスナップショットを左ペイン（作業コピー）へ復元しました。',
  'spu.backupRestoredAfter': '「更新後」のスナップショットを右ペイン（次の下書き）へ復元しました。',
  'spu.backupRestoreFailed': '復元に失敗しました。',
  'spu.currentLabel': '現在の魂の作業コピー（全レイヤー — 自由に編集できます。Layer 4 はここで一度だけ削除してください）',
  'spu.work.badge': '{file} とは内容が違います',
  'spu.work.noFile': '{file} はディスクに存在しません — このペインが唯一の写しです',
  'spu.work.reload': '魂ファイルから読み直す',
  'spu.work.reloadTitle': 'この作業コピーを捨てて、ディスク上の {file} をそのまま読み込む',
  'spu.work.write': '魂ファイルに書き込む',
  'spu.work.writeTitle': '{file} をこの作業コピーで上書きする（上書き前のファイルは控えを取ります）',
  'spu.work.writeConfirm':
    '{file} を左ペインの内容で上書きしますか？\n\n' +
    '{file} は「この会話」の完成した魂 — この世代が実際に何で動いていたかの記録です。' +
    '通常はここに書き込む必要はありません。次の世代は「次の会話へ」が右ペインから保存します。\n\n' +
    '使うのは、まだファイルが無い魂を手で書いているとき、または記録を意図して訂正するときです。' +
    '上書き前に現在のファイルの控え（魂のバックアップ →「更新前」）を日付つきで取ります。\n\n' +
    '上書きしますか？',
  'spu.work.written': '作業コピーを {file} に書き込みました（上書き前の内容は控えを取ってあります）。',
  'spu.work.writeFailed': '魂ファイルに書き込めませんでした：{e}',
  'spu.surgery.startAsk': '{file} の Layer 1〜3 の写しを存在の机（soul_surgery/soul_editing.md）に置き、この会話に自己執刀のターンを1つ開きます。この画面は閉じます。元になるのは魂ファイルそのもので、左ペインの作業コピーではありません。',
  'spu.surgery.startYes': '開始する',
  'spu.surgery.cancel': 'やめる',
  'spu.surgery.banner.waiting': '自己執刀のターンは、まだ始まっていません（キューで待機中）。',
  'spu.surgery.banner.running': '自己執刀のターンが進行中です。',
  'spu.surgery.banner.no-marker': '自己執刀のターンは、完了の印なしで終わりました（質問、または今回は見送り）。会話を続ければ、存在は後のターンで完了できます。',
  'spu.surgery.banner.complete': '自己執刀は完了と宣言されましたが、編集用ファイルが机にありません。',
  'spu.surgery.banner.elsewhere': 'この存在の自己執刀が、別の会話で進行中です。',
  'spu.surgery.banner.review': '自己執刀の結果を確認中 — 左が執刀前、右が執刀後。右は直せます。',
  'spu.surgery.reviewing': '自己執刀の結果を読み込みました。左右の差分を確認してください。',
  'spu.surgery.reviewAnyway': '印なしでも差分を見る',
  'spu.surgery.discard': '破棄',
  'spu.surgery.discardReally': '本当に破棄（編集用ファイルを消す）',
  'spu.surgery.discarded': '自己執刀を破棄しました。魂は変わっていません。',
  'spu.surgery.write': '魂ファイルに書き込む',
  'spu.surgery.writeReally': '本当に書き込む',
  'spu.surgery.writeTitle': '右ペインを {file} に書き込み、この会話をその魂で続けます（次の会話は作りません。書き込み前の魂は控えを取ります）',
  'spu.surgery.applied': '{file} に書き込みました（{before} → {after} 文字）。この会話は新しい魂で続きます。',
  'spu.surgery.blocked': '書き込めません：赤で出ている問題を先に直してください。',
  'spu.surgery.problem.empty': '編集後の魂が空です',
  'spu.surgery.problem.unchanged': '執刀前と同じ内容です（変更なし）',
  'spu.surgery.problem.heading': '見出しが欠けています：{h}',
  'spu.surgery.err.inProgress': 'この存在の自己執刀が、既に進行中です。',
  'spu.surgery.err.noSoul': '{file} が無いか空です。自己執刀には、この世代の魂ファイルが要ります。',
  'spu.surgery.err.noSlot': '{file} に規約の差し込み口がありません（古い規約ファイルです）。',
  'spu.surgery.err.start': '自己執刀を開始できませんでした：{e}',
  'spu.surgery.err.clear': '自己執刀を破棄できませんでした：{e}',
  'spu.surgery.err.apply': '魂ファイルに書き込めませんでした：{e}',
  'spu.work.reloaded': 'ディスク上の魂ファイルから左ペインを読み直しました。',
  'spu.work.reloadFailed': '魂ファイルを読めませんでした：{e}',
  'spu.tokens': 'トークン',
  'spu.chars': '文字',
  'spu.updatedLabel': '更新後',
  'spu.streamingRO': '· 受信中（読み取り専用）…',
  'spu.emptyPh': '（空）',
  'spu.noUpdatePh': '（まだ更新はありません — 「会話から更新」を押してください）',
  'spu.compareButton': '差分ツールで比較',
  'spu.compareActive': '差分ツールの編集を同期中…',
  'spu.changelogLabel': '変更履歴（Layer 1 より上 — beings/{folder}/changelogs/{title}.md に保存 · コンテキストには入りません）',
  'spu.layer4Write': 'Layer 4 書き込み · beings/{folder}/summaries/',
  'spu.backupLine': 'バックアップ: {n} ファイル →',
  'spu.backupNone': 'バックアップ: コピー対象なし（フォルダは空でした）。',
  'spu.replaced': '置換 ({n}):',
  'spu.created': '新規作成 ({n}) — タイトルに対応するファイルが無く、誤字の可能性があります:',
  'spu.skipped': 'スキップ ({n}):',
  'spu.untitled': '（無題）',
  'spu.noSummaryWritten': '要約ファイルは書き込まれませんでした。',
  'spu.logsLabel': '省略／削除ログ（参照用 — 次の会話には保存されません）',
  'spu.layer4Summary': 'Layer 4 · 要約',
  'spu.convoSummary': 'この会話の要約',
  'spu.writeSummary': '要約を書く',
  'spu.writeSummaryTitle': 'この会話の要約を生成します（Layer 1〜3 ＋ 会話ログ）',
  'spu.summaryEditable': '編集可 — beings/{folder}/summaries/{convo}.md に自動保存されます',
  'spu.summaryPh': '（まだ要約はありません — 「要約を書く」を押すか、ここに直接入力してください）',
  'spu.summaryNote': 'この要約は、このフォルダの全会話に対する Layer 4 要約インデックスに表示されます。非アクティブな会話はインデックスから除外されます。',
  'spu.summaryInstrLabel': '要約ライターへの追加指示（フォルダごと）',
  'spu.summaryInstrPh': '任意。例：「英語で要約して」「決定と感情の変化に集中し、挨拶は省く」「4文以内に収める」。',
  'spu.forceMimo': '要約ライターには常に MiMo を使う',
  'spu.summaryModelTitle': '要約の呼び出しが、どの道で MiMo に届くか。2026-11-30 に要約と同じ長さ（約6万トークン）で測定済み。OpenCode Go の2つは、月額の枠から定価の4倍（Pro）と2倍（Flash）で引かれます。',
  'spu.indexHintLabel': '存在に見せるインデックスの説明文（フォルダごと）',
  'spu.indexHintPh': '存在のコンテキスト内で、要約インデックスの上に付加されます。空にすると表示されません。',
  'spu.indexHintNote': '`{example}` は実際の会話タイトルに置き換えられます。空にすると説明文は表示されません。',
  'spu.resetDefault': '既定に戻す',
  'spu.layer5Label': 'Layer 5 — FOOTER.md（存在自身が書いたもの）',
  'spu.unsaved': '未保存',
  'spu.footerSaved': '保存しました',
  'spu.footerSaveFailed': '保存に失敗しました: {e}',
  'spu.footerPhEmpty': 'この存在の FOOTER.md は空です。',
  'spu.footerPhNone': 'この存在にはまだ FOOTER.md がありません。ここに入力すると作成されます。',
  'spu.footerNote': '`beings/{folder}/workspace/FOOTER.md` — 送信時に Layer 5 として注入され、会話には保存されません。だからこそ、更新エージェントからは今まで見えていませんでした。今は見えますが、**参照専用**です。ここは存在が自分自身について書く唯一のレイヤーなので、エージェントには「一貫性のために読むだけ。書き換えも複製もしないこと」と指示してあります。ここで編集すると存在自身の文章を上書きします — 直前の版は `beings/{folder}/backups/footers/` にバックアップされます。フォーカスを外すと保存されます。',

  'spu.badge.callingTitle': 'POST 送信済み。最初の応答チャンクを待っています',
  'spu.badge.calling': '呼び出し中…',
  'spu.empty': '（空）',
  'spu.badge.thinkingTitle': '思考中 — 思考 {n} 文字',
  'spu.badge.thinking': '思考中',
  'spu.badge.writingTitle': '出力中 — {n} 文字',
  'spu.badge.writing': '出力中',
  'spu.badge.doneTitle': '完了 — 出力 {n} 文字',
  'spu.badge.done': '完了',
  'spu.badge.error': 'エラー',

  'spu.run.elapsed': '経過',
  'spu.run.total': '合計',
  'spu.run.elapsedTitle': 'この魂梱包にかかった実時間。表示のみで、どこにも保存されません。',
  'spu.run.activityTitle': 'プロバイダが「いま何をしているか」と報告している内容。',
  'spu.run.silent': '{d} 無反応',
  'spu.run.silentTitle': 'この時間、プロバイダから何も届いていません。よくある原因は Anthropic 側の自動コンパクション、リトライ待ち、レート制限の待機です。処理は止まっていません。',
  'spu.run.tokensTitle': 'この実行の直近の呼び出しについて、プロバイダが報告したトークン使用量。',
  'spu.run.toolsTitle': 'この実行中に行われたファイルツール呼び出し — クリックで詳細。',
  'spu.tool.title': 'この実行でのツール呼び出し',
  'spu.tool.count': '{n} 件',
  'spu.tool.copyJson': 'レポート全体を JSON でコピー',
  'spu.tool.truncated':
    '表示用に引数を省略 — 元は {n} 文字でした。',
  'spu.tool.footer':
    'この実行の間だけ表示されます。ディスクには保存されず、次の実行が始まると消えます。',

  'spu.st.period': '。',
  'spu.st.loading': '現在／次の魂ファイルを読み込み中…',
  'spu.st.loadedDraft': '次の会話用の下書きをディスクから読み込みました — 続きから再開できます。',
  'spu.st.noAgentFolder': '言語「{lang}」のエージェントファイルが見つかりません。system_prompt_agents/{lang}/（local_data、または同梱の defaults）に置いてください。',
  'spu.st.loadFailed': '読み込みに失敗しました: {e}',
  'spu.st.agentLoadFailed': 'エージェントの読み込みに失敗しました: {e}',
  'spu.st.noAgentFile': 'system_prompt_agents/{lang}/ に「{file}」が見つかりません。',
  'spu.st.updating': 'Layer 1〜3 を更新中（1パス）…',
  'spu.st.refining': '会話ログ無しで、魂自体から Layer 1〜3 を整えています…',
  'spu.st.runAlreadyRunning': 'この世代の更新は既に走っています（{host}・{n} 文字・{age}）。そのタブが落ちているなら、下の「実行記録を破棄」を押してから、もう一度実行してください。',
  'spu.st.runNoRecord': 'サーバー側の実行記録が見つかりません。生成は走ったのに記録が残らなかった可能性があります。',
  'spu.st.runStillOnServer': 'この走りは {host} のサーバー側でまだ続いています（現時点で {n} 文字）。この画面が配信を見失っただけで、生成は無事です——終わったら自動で受け取ります。',
  'spu.st.watchLost': 'この画面は配信を見失いました（接続が静かになったか、中継に繋がりませんでした）。',
  'spu.st.runRecovered': 'サーバー側で完走していた結果を受け取りました（{when}・{n} 文字）。実行記録は空にしました。',
  'spu.recover.title': '自動で受け取れなかった実行記録があります',
  'spu.recover.failedTitle': '失敗した実行記録が残っています',
  'spu.recover.failedBody': '「{action}」が {when} に失敗し、文章を1文字も残しませんでした。理由: {e}',
  'spu.recover.noHandler': 'この記録は「{action}」（{n} 文字）のものですが、このパネルには適用する手段がありません。破棄するか、その処理を知っているビルドで開いてください。',
  'spu.recover.drop': '結果を破棄する',
  'spu.recover.otherConvo': 'この結果は別の会話（{convo}）のために走ったものです。その会話を開いてから受け取ってください。',
  'spu.lease.justNow': 'たった今',
  'spu.lease.minutesAgo': '{n} 分前',
  'spu.btn.discardRun': '実行記録を破棄',
  'spu.st.runDiscarded': '実行記録を破棄しました。もう一度実行できます。',
  'spu.st.continuation': '出力がトークン上限を超えて続いています — 続きを取得中（継続 {n} 回目）…',
  'spu.st.emptyResponse': '空の応答（拒否、コンテンツフィルター、または出力トークン上限）',
  'spu.st.updateStoppedEmpty': '更新を停止しました — まだ出力はありません。',
  'spu.st.updateNoText': '更新エージェントがテキストを返しませんでした — モデルが拒否したか、フィルターに掛かった可能性があります。',
  'spu.st.updateStoppedPartial': '更新を停止しました — 途中結果（{n} 文字）を保持しています。確認するか、再実行してください。',
  'spu.st.updateDone': 'Layer 1〜3 を更新しました（{n} 文字）',
  'spu.st.changelogSaved': ' · 変更履歴を保存（{n} 文字）',
  'spu.st.changelogSavedShort': ' · 変更履歴を保存',
  'spu.st.logsSeparated': ' · ログ {n} 文字を分離',
  'spu.st.updateStopped': '更新を停止しました。',
  'spu.st.updateFailed': '更新に失敗しました: {e}',
  'spu.st.shiftFailed': '右側を左側に移せなかったため、実行を中止しました: {e}',
  'spu.st.redistributing': 'Layer 1〜4 を再配分中（会話ログなし）…',
  'spu.st.redistStoppedEmpty': '再配分を停止しました — まだ出力はありません。',
  'spu.st.redistNoText': '再配分エージェントがテキストを返しませんでした — モデルが拒否したか、フィルターに掛かった可能性があります。',
  'spu.st.redistStoppedPartial': '再配分を停止しました — 未加工の途中出力（{n} 文字）を右ペインに残しています。要約ファイルは書き込んでいません。「右側のテキストから続ける」にチェックして再開してください。',
  'spu.st.redistTruncated': '完了マーカーが無いまま出力が終わりました — 途中で切れたものとして扱います。未加工の出力（{n} 文字）は残しましたが、要約ファイルは書き込んでいません。「右側のテキストから続ける」にチェックして再実行してください。',
  'spu.st.truncatedBadge': '未完成 — 完了マーカーなし',
  'spu.st.updateTruncated': '完了マーカーが無いまま出力が終わりました — 途中で切れたものとして扱います。未加工の出力（{n} 文字）を右ペインに残し、Layer の切り出しは行わず、自動連鎖も要約の手前で止めました。これを世代としてコミットしないこと — 「右側のテキストから続ける」にチェックして再実行してください。',
  'spu.st.genesisTruncated': '完了マーカーが無いままジェネシスの出力が終わりました — 途中で切れたものとして扱います。未加工の出力（{n} 文字）を右ペインに残しました。これを第1世代としてコミットしないこと — 「右側のテキストから続ける」にチェックして再実行してください。',
  'spu.commitTruncatedConfirm':
    '右側のテキストを作った実行は、完了マーカーが無いまま終わっています（{n} 文字）。途中で切れている可能性が非常に高いです。\n\n' +
    '{file} に書き込むと、それが次の世代で毎ターン渡される常設のアイデンティティになります。\n\n' +
    'それでも書き込みますか？',
  'spu.commitTruncatedCancelled': '中止しました — 何も書き込んでいません。右ペインには未完成のテキストが残っています。「右側のテキストから続ける」にチェックして再実行してください。',
  'spu.st.redistNoLayer4': '再配分は終わりましたが、出力に Layer 4 の見出しがありませんでした — Layer 1〜3 は右ペインにあります。要約ファイルは書き込んでいません。',
  'spu.st.redistInherited': ' 元の魂からそのまま引き継いだ層: {list}。',
  'spu.st.redistInherit.token': '[[UNCHANGED]] の印',
  'spu.st.redistInherit.missing': '出力に無かった',
  'spu.st.redistInherit.collapsed': '出力が数文字しか無かった',
  'spu.st.redistInherit.no-bullets': '出力に箇条書きが無かった',
  'spu.st.redistNoEntries': '再配分は終わりましたが、Layer 4 の中に「### <タイトル>」の項目が見つかりませんでした — 要約ファイルは書き込んでいません。',
  'spu.st.redistBackingUp': '{folder} の要約をバックアップし、{n} 件を書き込んでいます…',
  'spu.st.redistDone': 'Layer 1〜3 を更新しました（{n} 文字）· Layer 4: {r} 件を置換',
  'spu.st.redistCreated': '、{n} 件を新規作成',
  'spu.st.redistSkipped': '、{n} 件をスキップ',
  'spu.st.redistBackedUp': ' · {n} ファイルをバックアップ',
  'spu.st.redistNoBackup': ' · バックアップ対象なし',
  'spu.st.redistStopped': '再配分を停止しました。',
  'spu.st.redistFailed': '再配分に失敗しました: {e}',
  'spu.st.indexing': '外部化・索引化中（会話ログなし）…',
  'spu.st.indexStoppedEmpty': '外部化を停止しました — まだ出力はありません。',
  'spu.st.indexNoText': '外部化エージェントがテキストを返しませんでした — モデルが拒否したか、フィルターに掛かった可能性があります。',
  'spu.st.indexStoppedPartial': '外部化を停止しました — 未加工の途中出力（{n} 文字）を右ペインに残しています。机のファイルは書き込んでいません。「右側のテキストから続ける」にチェックして再開してください。',
  'spu.st.indexTruncated': '完了マーカーが無いまま出力が終わりました — 途中で切れたものとして扱います。未加工の出力（{n} 文字）は残しましたが、机のファイルは書き込んでいません。「右側のテキストから続ける」にチェックして再実行してください。',
  'spu.st.indexNoFileList': '外部化は完了しましたが、外に出す内容はありませんでした — Layer 1〜3 は右ペインにあります。机のファイルへの書き込みはありません',
  'spu.st.indexApplying': '机のファイルを {n} 件書き込んでいます…',
  'spu.st.indexDone': 'Layer 1〜3 を更新しました（{n} 文字）· 机のファイル: {c} 件新規作成、{a} 件追記',
  'spu.st.indexSomeFailed': '、{n} 件失敗',
  'spu.st.indexStopped': '外部化を停止しました。',
  'spu.st.indexFailed': '外部化に失敗しました: {e}',
  'spu.st.genesisRunning': 'Layer 1〜3 をゼロから構築中（ジェネシス — 既存の文書を前提としません）…',
  'spu.st.genesisStoppedEmpty': 'ジェネシスを停止しました — まだ出力はありません。',
  'spu.st.genesisNoText': 'ジェネシスがテキストを返しませんでした — モデルが拒否したか、フィルターに掛かった可能性があります。',
  'spu.st.genesisStoppedPartial': 'ジェネシスを停止しました — 途中結果（{n} 文字）を保持しています。確認するか、再実行してください。',
  'spu.st.genesisDone': 'Layer 1〜3 をゼロから構築しました（{n} 文字）',
  'spu.st.genesisStopped': 'ジェネシスを停止しました。',
  'spu.st.genesisFailed': 'ジェネシスに失敗しました: {e}',
  'spu.st.summaryWriting': '会話の要約を作成中…',
  'spu.st.summaryStoppedEmpty': '要約を停止しました — まだ出力はありません。',
  'spu.st.summaryNoText': '要約ライターがテキストを返しませんでした。',
  'spu.st.summaryStoppedPartial': '要約を停止しました — 途中結果（{n} 文字）を保持しています。',
  'spu.st.summaryDone': '要約を作成しました（{n} 文字）。',
  'spu.st.summariesEnabled':
    'この存在の「第4層として要約を使う」を ON にしました — OFF のままでは、いま書いた要約を本人が読めません。',
  'spu.st.convoToolsEnabled':
    'この存在が自分の過去の会話を読めるようにしました（read_conversation / search_conversations）— 第4層に題名が並ぶので、開けるようにしてあります。ローカルモデルが答えなくなったら、人格の窓から切ってください。',
  'spu.st.summaryStopped': '要約を停止しました。',
  'spu.st.summaryFailed': '要約の作成に失敗しました: {e}',
  'spu.st.autoStopUpdate': '⛔ アイデンティティ更新の段階で自動処理を中止しました。エラーを直して（または停止した場合は）再実行してください。',
  'spu.st.autoStopSummary': '⛔ 要約の段階で自動処理を中止しました。エラーを直して（または停止した場合は）再実行してください。',
  'spu.st.autoDone': 'アイデンティティを更新し、要約も作成しました。確認したら「次の会話へ」を押してください。',
  'spu.st.savingFiles': '現在／次の魂ファイルを保存中…',
  'spu.st.finalizing': '確定中 — 会話を複製しています…',
  'spu.st.finalizeFailed': '確定に失敗しました: {e}',
};

/**
 * Look up a GUI string by key for the given language. Falls back to the
 * English string (then to the key itself) when the key is missing from the
 * Japanese dict, so partial coverage never shows a blank label.
 */
export function t(key: string, language?: string | null): string {
  const lang: UiLanguage = language === 'ja' ? 'ja' : 'en';
  if (lang === 'ja' && key in UI_STRINGS_JA) return UI_STRINGS_JA[key];
  if (key in UI_STRINGS_EN) return UI_STRINGS_EN[key];
  return key;
}

// ── Inline markup ──────────────────────────────────────────────────────────
// Help prose carries `code` and **bold** runs. Keeping them inside the string
// means a translator sees one sentence and can move the emphasis to wherever
// the target language puts it — Japanese word order is not English word order,
// so a sentence chopped into <span> fragments cannot be translated correctly.

const MARKUP = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g;

/** Render a string with `code`, **bold** and *italic* runs into React nodes. */
export function renderRich(text: string): React.ReactNode[] {
  return text.split(MARKUP).map((part, i) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 1) {
      return (
        <code key={i} className="font-mono bg-muted px-1 rounded">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 3) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 1) {
      return <em key={i}>{part.slice(1, -1)}</em>;
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

// ── React plumbing ─────────────────────────────────────────────────────────
// One provider at the NexusApp root; every component below reads it through
// useT(). A component rendered outside the provider (e.g. in isolation, or a
// stray tree) gets English rather than throwing — a missing translation must
// never be able to break the interface.

const LanguageContext = createContext<UiLanguage>('en');

export function LanguageProvider({
  language,
  children,
}: {
  language?: string | null;
  children: React.ReactNode;
}) {
  const lang: UiLanguage = language === 'ja' ? 'ja' : 'en';
  return <LanguageContext.Provider value={lang}>{children}</LanguageContext.Provider>;
}

/** Current UI language ('en' | 'ja'). */
export function useLanguage(): UiLanguage {
  return useContext(LanguageContext);
}

/** Translator bound to the current UI language. */
export function useT(): (key: string) => string {
  const lang = useContext(LanguageContext);
  return useMemo(() => (key: string) => t(key, lang), [lang]);
}

/** Translated help prose with its inline `code` / **bold** markup rendered. */
export function Tx({ k }: { k: string }) {
  const lang = useContext(LanguageContext);
  return <>{renderRich(t(k, lang))}</>;
}
