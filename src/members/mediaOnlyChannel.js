const { Events, PermissionFlagsBits } = require('discord.js');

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
        `**To comment on a post**, use an existing thread or create one manually if permitted.`,
      allowedMentions: { users: [member.id] },
    });

    setTimeout(() => {
      notice.delete().catch(() => {});
    }, NOTICE_TTL_MS);
  } catch {
    // Ignore notification failures.
  }
}

async function createLagoonImageThread() {
  return 'disabled';
}

async function backfillLagoonImageThreads() {}

function registerMediaOnlyChannelHandlers(client) {
  if (client._mediaOnlyRegistered) return;
  client._mediaOnlyRegistered = true;

  client.on(Events.MessageCreate, async (message) => {
    try {
      if (!message.guild || message.author?.bot) return;

      // Thread replies are allowed.
      if (message.channel?.isThread?.()) return;

      if (!MEDIA_ONLY_CHANNELS.has(message.channel.id)) return;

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
