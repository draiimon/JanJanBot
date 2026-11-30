/**
 * Media-only channel enforcer + Lagoon image discussion threads.
 *
 * Lagoon image posts automatically receive one public thread.
 * Existing Lagoon image posts are scanned once per bot startup.
 * Text-only top-level messages are deleted; thread replies are allowed.
 */

const { Events, ChannelType, PermissionFlagsBits } = require('discord.js');

const LAGOON_GUILD_ID = '1576543052997075104';

const LAGOON_THREAD_CHANNELS = new Set([
  '1576609972907802685', // NSFW Image
  '1576556813636341791', // Body Flex
]);

/** All configured media-only channels. */
const MEDIA_ONLY_CHANNELS = new Set([
  '1426746103797256192', // 📸︱ɢᴀᴍᴇʀs-ᴍᴇᴅɪᴀ
  ...LAGOON_THREAD_CHANNELS,
]);

const NOTICE_TTL_MS = 10_000;
const THREAD_AUTO_ARCHIVE_MINUTES = 1440;
// One-hour safety margin below Discord's 14-day message-thread limit.
const THREAD_BACKFILL_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000 - 60 * 60 * 1000;
const threadCreationInFlight = new Set();

/** Does this message qualify as media? */
function isMediaMessage(message) {
  if (message.attachments && message.attachments.size > 0) {
    for (const att of message.attachments.values()) {
      const ct = att.contentType || '';
      const name = (att.name || '').toLowerCase();

      if (
        ct.startsWith('image/') ||
        ct.startsWith('video/') ||
        ct.startsWith('audio/') ||
        /\.(png|jpe?g|gif|webp|mp4|mov|webm|mkv|mp3|wav|ogg)$/i.test(name)
      ) {
        return true;
      }
    }
  }

  const content = String(message.content || '');

  if (/https?:\/\/\S+\.(png|jpe?g|gif|gifv|webp|mp4|mov|webm|mkv|mp3|wav|ogg)(\?\S*)?/i.test(content)) {
    return true;
  }

  if (/(tenor\.com\/view|giphy\.com\/(gifs|media)|cdn\.discordapp\.com\/attachments)/i.test(content)) {
    return true;
  }

  return false;
}

async function sendNotice(channel, member) {
  try {
    const notice = await channel.send({
      content:
        `${member} — this channel is **media only** (images, GIFs, videos).\n` +
        `**To comment on a post**, open its thread and chat there.`,
      allowedMentions: { users: [member.id] },
    });

    setTimeout(() => {
      notice.delete().catch(() => {});
    }, NOTICE_TTL_MS);
  } catch {
    // Ignore notification failures.
  }
}

function getThreadName(message) {
  const displayName =
    message.member?.displayName ||
    message.author?.globalName ||
    message.author?.username ||
    'Member';

  return `${displayName} — photo discussion`.slice(0, 100);
}

async function createLagoonImageThread(message, source = 'live') {
  if (
    !message ||
    message.guildId !== LAGOON_GUILD_ID ||
    !LAGOON_THREAD_CHANNELS.has(message.channel?.id) ||
    !isMediaMessage(message)
  ) {
    return 'not-applicable';
  }

  if (message.hasThread || message.thread) {
    return 'existing';
  }

  if (threadCreationInFlight.has(message.id)) {
    return 'in-flight';
  }

  threadCreationInFlight.add(message.id);

  try {
    const me = message.guild?.members?.me;
    if (!me) {
      console.warn(`[LAGOON-THREADS] Bot member unavailable for ${message.channel.id}`);
      return 'no-member';
    }

    const permissions = message.channel.permissionsFor(me);
    const requiredPermissions = [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.CreatePublicThreads,
      PermissionFlagsBits.SendMessagesInThreads,
    ];

    if (!permissions?.has(requiredPermissions)) {
      console.warn(
        `[LAGOON-THREADS] Missing thread permissions in channel ${message.channel.id}`,
      );
      return 'no-permission';
    }

    await message.startThread({
      name: getThreadName(message),
      autoArchiveDuration: THREAD_AUTO_ARCHIVE_MINUTES,
      reason: 'Create a discussion thread for a Lagoon media post',
    });

    console.log(
      `[LAGOON-THREADS] Created thread for message ${message.id} (${source})`,
    );

    return 'created';
  } catch (err) {
    console.warn(
      `[LAGOON-THREADS] Could not create thread for message ${message.id}: ${err.message}`,
    );
    return 'failed';
  } finally {
    threadCreationInFlight.delete(message.id);
  }
}

async function createStandaloneLagoonDiscussionThread(message) {
  const me = message.guild?.members?.me;
  const permissions = me && message.channel.permissionsFor(me);

  const requiredPermissions = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.CreatePublicThreads,
    PermissionFlagsBits.SendMessagesInThreads,
  ];

  if (!permissions?.has(requiredPermissions)) {
    console.warn(`[LAGOON-THREADS] Missing permissions for older post ${message.id}`);
    return 'no-permission';
  }

  const marker = message.id.slice(-8);
  const name = `${getThreadName(message).slice(0, 88)} · ${marker}`;

  const originalPostUrl =
    `https://discord.com/channels/${message.guildId}/${message.channel.id}/${message.id}`;

  let anchorMessage;

  try {
    // Public threads in text channels must be attached to a message.
    anchorMessage = await message.channel.send({
      content:
        `💬 **Discussion for an older image post**\n` +
        `Original image: ${originalPostUrl}\n` +
        `Join the discussion in the thread below.`,
      allowedMentions: { parse: [] },
    });

    const thread = await anchorMessage.startThread({
      name,
      autoArchiveDuration: THREAD_AUTO_ARCHIVE_MINUTES,
      reason: `Discussion fallback for older Lagoon image post ${message.id}`,
    });

    console.log(
      `[LAGOON-THREADS] Created linked discussion for older post ${message.id}`,
    );

    return 'standalone-created';
  } catch (err) {
    if (anchorMessage) {
      await anchorMessage.delete().catch(() => {});
    }

    console.warn(
      `[LAGOON-THREADS] Could not create older-post discussion for ${message.id}: ${err.message}`,
    );
    return 'failed';
  }
}

async function backfillLagoonImageThreads(client) {
  const totals = {
    scanned: 0,
    media: 0,
    created: 0,
    standaloneCreated: 0,
    existing: 0,
    failed: 0,
  };

  for (const channelId of LAGOON_THREAD_CHANNELS) {
    try {
      const channel = await client.channels.fetch(channelId);

      if (
        !channel ||
        channel.guildId !== LAGOON_GUILD_ID ||
        !channel.isTextBased() ||
        !channel.messages
      ) {
        console.warn(`[LAGOON-THREADS] Channel unavailable or invalid: ${channelId}`);
        continue;
      }

      console.log(`[LAGOON-THREADS] Scanning existing posts in ${channelId}...`);

      // Track existing standalone threads to avoid duplicates after restarts.
      const existingStandaloneMarkers = new Set();
      try {
        const activeThreads = await channel.threads.fetchActive();
        for (const thread of activeThreads.threads.values()) {
          const marker = thread.name.match(/· ([a-zA-Z0-9]{8})$/)?.[1];
          if (marker) existingStandaloneMarkers.add(marker);
        }

        const archivedThreads = await channel.threads.fetchArchived({
          type: 'public',
          limit: 100,
        });
        for (const thread of archivedThreads.threads.values()) {
          const marker = thread.name.match(/· ([a-zA-Z0-9]{8})$/)?.[1];
          if (marker) existingStandaloneMarkers.add(marker);
        }
      } catch (err) {
        console.warn(
          `[LAGOON-THREADS] Could not inspect existing threads in ${channelId}: ${err.message}`,
        );
      }

      let before;

      while (true) {
        const batch = await channel.messages.fetch({
          limit: 100,
          ...(before ? { before } : {}),
        });

        if (batch.size === 0) break;

        for (const message of batch.values()) {
          totals.scanned++;

          if (message.author?.bot || !isMediaMessage(message)) continue;

          totals.media++;

          if (message.createdTimestamp >= Date.now() - THREAD_BACKFILL_MAX_AGE_MS) {
            const result = await createLagoonImageThread(message, 'backfill');
            if (result === 'created') totals.created++;
            else if (result === 'existing') totals.existing++;
            else if (result === 'failed' || result === 'no-permission') totals.failed++;
            continue;
          }

          // Older messages cannot have attached threads, so use a standalone public thread.
          if (message.hasThread || message.thread) {
            totals.existing++;
            continue;
          }

          const marker = message.id.slice(-8);
          if (existingStandaloneMarkers.has(marker)) {
            totals.existing++;
            continue;
          }

          const result = await createStandaloneLagoonDiscussionThread(message);
          if (result === 'standalone-created') {
            totals.standaloneCreated++;
            existingStandaloneMarkers.add(marker);
          } else {
            totals.failed++;
          }
        }

        before = batch.last()?.id;
        if (!before || batch.size < 100) break;
      }
    } catch (err) {
      console.error(
        `[LAGOON-THREADS] Backfill failed for ${channelId}: ${err.message}`,
      );
    }
  }

  console.log(
    `[LAGOON-THREADS] Backfill complete: scanned=${totals.scanned}, ` +
    `media=${totals.media}, attached-created=${totals.created}, ` +
    `standalone-created=${totals.standaloneCreated}, ` +
    `already-threaded=${totals.existing}, failed=${totals.failed}`,
  );
}

function registerMediaOnlyChannelHandlers(client) {
  if (client._mediaOnlyRegistered) return;
  client._mediaOnlyRegistered = true;

  client.on(Events.MessageCreate, async (message) => {
    try {
      if (!message.guild || message.author?.bot) return;

      // Thread replies are allowed.
      if (message.channel?.isThread?.()) return;

      if (!MEDIA_ONLY_CHANNELS.has(message.channel.id)) return;

      // Lagoon media posts automatically receive their own discussion thread.
      if (
        message.guildId === LAGOON_GUILD_ID &&
        LAGOON_THREAD_CHANNELS.has(message.channel.id) &&
        isMediaMessage(message)
      ) {
        await createLagoonImageThread(message, 'live');
        return;
      }

      if (isMediaMessage(message)) return;

      const me = message.guild.members.me;
      if (!me) return;

      if (
        !message.channel.permissionsFor(me)?.has(PermissionFlagsBits.ManageMessages)
      ) {
        console.warn('[MEDIA-ONLY] Lacking ManageMessages in', message.channel.id);
        return;
      }

      await message.delete().catch(() => {});

      console.log(
        `[MEDIA-ONLY] Deleted text-only msg from ${message.author.tag} in #${message.channel.name}`,
      );

      const member =
        message.member ||
        (await message.guild.members.fetch(message.author.id).catch(() => null));

      if (member) await sendNotice(message.channel, member);
    } catch (err) {
      console.error('[MEDIA-ONLY] handler error:', err.message);
    }
  });

  // Backfill existing Lagoon image posts after Discord is ready.
  client.once(Events.ClientReady, async () => {
    if (client._lagoonImageThreadBackfillStarted) return;
    client._lagoonImageThreadBackfillStarted = true;

    await backfillLagoonImageThreads(client);
  });

  console.log(
    `[MEDIA-ONLY] Enforcing media-only on ${MEDIA_ONLY_CHANNELS.size} channel(s)`,
  );
}

module.exports = {
  registerMediaOnlyChannelHandlers,
  MEDIA_ONLY_CHANNELS,
  LAGOON_THREAD_CHANNELS,
  isMediaMessage,
  createLagoonImageThread,
  backfillLagoonImageThreads,
};
