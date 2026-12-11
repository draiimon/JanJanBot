const { Events, EmbedBuilder, AttachmentBuilder, PermissionFlagsBits } = require('discord.js');
const { generateChannelBanner } = require('../welcome/welcomeCanvas');
const { toSmallCaps } = require('../roleMenu/smallCaps');

const sc = toSmallCaps; // shorthand

/** Channel where invite events are logged. */
const INVITE_LOG_CHANNEL_ID = '1427125511699828929';
const LAGOON_GUILD_ID = '1576543052997075104';

const PG_CONFIG = {
  theme: 'pg',
  channelId: INVITE_LOG_CHANNEL_ID,
  webhookName: 'PLAYGROUND Invites',
  displayName: 'ᴘʟᴀʏ ɢʀᴏᴜɴᴅ',
  colors: { created: 0x00e6ff, deleted: 0xff00c8, joined: 0xa000ff, unknown: 0xffaa00 },
  banners: [
    { key: 'created', title: 'INVITE CREATED', subtitle: 'A new gateway opened', accentHex: '#00e6ff' },
    { key: 'deleted', title: 'INVITE DELETED', subtitle: 'A gateway closed',     accentHex: '#ff00c8' },
    { key: 'joined',  title: 'NEW MEMBER',     subtitle: 'Welcome to the crew',  accentHex: '#a000ff' },
  ],
};
const LAGOON_CONFIG = {
  theme: 'lagoon',
  channelId: '1576543054335189094',
  webhookName: 'Lagoon Invites',
  displayName: 'Lagoon',
  colors: { created: 0xf5e6b8, deleted: 0xffd98a, joined: 0x7fd6db, unknown: 0x2aa5ae },
  banners: [
    { key: 'created', title: 'INVITE CREATED', subtitle: 'A new wave rolls in',    accentHex: '#F5E6B8' },
    { key: 'deleted', title: 'INVITE DELETED', subtitle: 'The tide went out',      accentHex: '#FFD98A' },
    { key: 'joined',  title: 'NEW MEMBER',     subtitle: 'Welcome to the lagoon',  accentHex: '#7FD6DB' },
  ],
};
function cfgFor(guildId) {
  return String(guildId) === LAGOON_GUILD_ID ? LAGOON_CONFIG : PG_CONFIG;
}

/** Per-guild cache: Map<inviteCode, { uses, inviterId, inviterTag, channelId }> */
const inviteCache = new Map();


function getGuildCache(guildId) {
  if (!inviteCache.has(guildId)) inviteCache.set(guildId, new Map());
  return inviteCache.get(guildId);
}

function inviteSnapshot(invite) {
  return {
    uses: invite.uses ?? 0,
    inviterId: invite.inviter?.id || null,
    inviterTag: invite.inviter?.tag || invite.inviter?.username || 'Unknown',
    inviterAvatar: invite.inviter?.displayAvatarURL?.({ size: 128, extension: 'png' }) || null,
    channelId: invite.channelId || invite.channel?.id || null,
    channelName: invite.channel?.name || null,
    expiresTimestamp: invite.expiresTimestamp || null,
    maxUses: invite.maxUses ?? 0,
  };
}

async function refreshGuildInvites(guild) {
  try {
    const invites = await guild.invites.fetch();
    const cache = getGuildCache(guild.id);
    cache.clear();
    for (const invite of invites.values()) {
      cache.set(invite.code, inviteSnapshot(invite));
    }
    return cache;
  } catch (err) {
    console.warn(`[INVITES] Could not fetch invites for ${guild.id}:`, err.message);
    return null;
  }
}

async function getLogWebhook(guild, clientUser) {
  const cfg = cfgFor(guild.id);
  const CHANNEL_ID = cfg.channelId;
  const WEBHOOK_NAME = cfg.webhookName;
  const channel = await guild.channels.fetch(CHANNEL_ID).catch((err) => {
    console.warn(`[INVITES] Could not fetch channel ${CHANNEL_ID}:`, err.message);
    return null;
  });
  if (!channel) {
    console.warn(`[INVITES] Channel ${CHANNEL_ID} not found in guild ${guild.id}`);
    return { channel: null, hook: null };
  }
  if (!channel.isTextBased?.()) {
    console.warn(`[INVITES] Channel ${CHANNEL_ID} is not text-based`);
    return { channel: null, hook: null };
  }

  const me = guild.members.me || (await guild.members.fetchMe().catch(() => null));
  if (!me) {
    console.warn('[INVITES] Bot member not in guild cache');
    return { channel, hook: null };
  }

  const perms = channel.permissionsFor(me);
  if (!perms?.has(PermissionFlagsBits.ViewChannel) || !perms?.has(PermissionFlagsBits.SendMessages)) {
    console.warn(`[INVITES] Bot lacks View/Send permission in ${CHANNEL_ID}`);
    return { channel: null, hook: null };
  }
  if (cfg.theme === 'lagoon') return { channel, hook: null }; // Lagoon: bot posts directly
  if (!perms.has(PermissionFlagsBits.ManageWebhooks)) {
    console.warn(`[INVITES] Bot lacks ManageWebhooks — invite webhook posting is disabled`);
    return { channel, hook: null };
  }

  const hooks = await channel.fetchWebhooks().catch((err) => {
    console.warn('[INVITES] fetchWebhooks failed:', err.message);
    return null;
  });
  let hook = hooks?.find((h) => h?.owner?.id === clientUser.id && h.name === WEBHOOK_NAME);
  if (!hook) {
    const guildIcon = guild.iconURL({ size: 512, extension: 'png', forceStatic: false }) || undefined;
    hook = await channel
      .createWebhook({ name: WEBHOOK_NAME, avatar: guildIcon, reason: `${cfg.displayName} invite counter` })
      .catch((err) => {
        console.warn('[INVITES] createWebhook failed:', err.message);
        return null;
      });
    if (hook) console.log(`[INVITES] Created webhook "${WEBHOOK_NAME}" in ${channel.name}`);
  }
  return { channel, hook };
}

function formatExpires(expiresTimestamp) {
  if (!expiresTimestamp) return 'Never';
  const remainingMs = expiresTimestamp - Date.now();
  if (remainingMs <= 0) return 'Expired';
  const days = Math.floor(remainingMs / 86_400_000);
  const hours = Math.floor((remainingMs % 86_400_000) / 3_600_000);
  if (days >= 1) return `in ${days} day${days === 1 ? '' : 's'}`;
  if (hours >= 1) return `in ${hours} hour${hours === 1 ? '' : 's'}`;
  return 'in <1 hour';
}

function formatMaxUses(maxUses) {
  return !maxUses || maxUses <= 0 ? '∞' : String(maxUses);
}

/** Cached banner buffers — pre-generated once on startup so each invite event posts instantly. */
const bannerCache = new Map(); // key -> Buffer

async function preGenerateBanners() {
  for (const cfg of [PG_CONFIG, LAGOON_CONFIG]) {
    for (const def of cfg.banners) {
      try {
        const { buffer } = await generateChannelBanner({
          title: def.title,
          subtitle: def.subtitle,
          accentHex: def.accentHex,
          filename: `invite-${def.key}.gif`,
          guildId: cfg === LAGOON_CONFIG ? LAGOON_GUILD_ID : undefined,
        });
        bannerCache.set(`${cfg.theme}:${def.key}`, buffer);
        console.log(`[INVITES] Pre-generated ${cfg.theme}/${def.key} banner (${buffer.length} bytes)`);
      } catch (err) {
        console.warn(`[INVITES] Pre-gen ${cfg.theme}/${def.key} banner failed:`, err.message);
      }
    }
  }
}

function buildBanner(key, guildId) {
  const buffer = bannerCache.get(`${cfgFor(guildId).theme}:${key}`);
  if (!buffer) return null;
  return new AttachmentBuilder(buffer, { name: `invite-${key}.gif` });
}

async function postViaWebhook(guild, clientUser, embed, banner) {
  const { channel, hook } = await getLogWebhook(guild, clientUser);
  if (!channel) return false;
  const guildIcon = guild.iconURL({ size: 512, extension: 'png', forceStatic: false }) || undefined;

  const files = banner ? [banner] : [];
  if (banner) embed.setImage(`attachment://${banner.name}`);

  const payload = { embeds: [embed], files };

  if (hook) {
    try {
      await hook.send({ username: cfgFor(guild.id).displayName, avatarURL: guildIcon, ...payload });
      return true;
    } catch (err) {
      console.warn('[INVITES] Webhook send failed:', err.message);
      return false;
    }
  }
  if (cfgFor(guild.id).theme === 'lagoon') {
    try {
      await channel.send(payload);
      return true;
    } catch (err) {
      console.warn('[INVITES] Bot send failed:', err.message);
      return false;
    }
  }
  console.warn('[INVITES] No usable webhook; refusing to post invite log as the bot user.');
  return false;
}

function buildInviteCreatedEmbed(invite) {
  const embed = new EmbedBuilder()
    .setColor(cfgFor(invite.guild?.id).colors.created)
    .setTitle(`🎟️  ${sc('Invite Created')}`)
    .setDescription(
      `**${sc('Code')}:** \`${invite.code}\`\n` +
        `**${sc('Channel')}:** <#${invite.channelId}>\n` +
        `**${sc('Expires')}:** ${formatExpires(invite.expiresTimestamp)}\n` +
        `**${sc('Max Uses')}:** ${formatMaxUses(invite.maxUses)}`,
    )
    .setTimestamp(new Date());

  if (invite.inviter) {
    embed.setFooter({
      text: sc(`By ${invite.inviter.tag || invite.inviter.username}`),
      iconURL: invite.inviter.displayAvatarURL({ size: 128, extension: 'png' }),
    });
  }
  return embed;
}

function buildInviteDeletedEmbed(snapshot, code, guildId) {
  return new EmbedBuilder()
    .setColor(cfgFor(guildId).colors.deleted)
    .setTitle(`🗑️  ${sc('Invite Deleted')}`)
    .setDescription(
      `**${sc('Code')}:** \`${code}\`\n` +
        `**${sc('Channel')}:** ${snapshot?.channelId ? `<#${snapshot.channelId}>` : sc('Unknown')}\n` +
        `**${sc('Total Uses While Active')}:** ${snapshot?.uses ?? '?'}`,
    )
    .setTimestamp(new Date());
}

function buildMemberJoinedEmbed(member, invite, snapshot) {
  const inviterDisplay = invite.inviter
    ? `<@${invite.inviter.id}>`
    : snapshot?.inviterTag || sc('Unknown');

  const embed = new EmbedBuilder()
    .setColor(cfgFor(member.guild.id).colors.joined)
    .setTitle(`🎉  ${sc('New Member Joined')}`)
    .setDescription(
      `${member.user} **${member.user.tag}**\n\n` +
        `**${sc('Via')}:** \`${invite.code}\`\n` +
        `**${sc('Inviter')}:** ${inviterDisplay}\n` +
        `**${sc('Total Uses')}:** ${invite.uses}\n` +
        `**${sc('Channel')}:** <#${invite.channelId}>`,
    )
    .setThumbnail(member.user.displayAvatarURL({ size: 256, extension: 'png', forceStatic: false }))
    .setTimestamp(new Date());

  if (invite.inviter) {
    embed.setFooter({
      text: sc(`Invited by ${invite.inviter.tag || invite.inviter.username}`),
      iconURL: invite.inviter.displayAvatarURL({ size: 128, extension: 'png' }),
    });
  }
  return embed;
}

function buildUnknownJoinEmbed(member) {
  return new EmbedBuilder()
    .setColor(cfgFor(member.guild.id).colors.unknown)
    .setTitle(`🎉  ${sc('New Member Joined')}`)
    .setDescription(
      `${member.user} **${member.user.tag}**\n\n` +
        `_${sc('Invite source unknown — vanity URL, server discovery, or invite tracking lag.')}_`,
    )
    .setThumbnail(member.user.displayAvatarURL({ size: 256, extension: 'png', forceStatic: false }))
    .setTimestamp(new Date());
}

function registerInviteCounterHandlers(client) {
  if (client._inviteCounterRegistered) return;
  client._inviteCounterRegistered = true;

  client.once(Events.ClientReady, async () => {
    // Pre-generate banners in parallel with invite cache refresh
    await Promise.all([
      preGenerateBanners(),
      ...Array.from(client.guilds.cache.values()).map((g) => refreshGuildInvites(g)),
    ]);
    console.log('[INVITES] Banners pre-generated + invite cache ready');
  });

  client.on(Events.InviteCreate, async (invite) => {
    const guild = invite.guild;
    if (!guild) return;

    const cache = getGuildCache(guild.id);
    cache.set(invite.code, inviteSnapshot(invite));

    await postViaWebhook(guild, client.user, buildInviteCreatedEmbed(invite), buildBanner('created', guild.id));
  });

  client.on(Events.InviteDelete, async (invite) => {
    const guild = invite.guild;
    if (!guild) return;

    const cache = getGuildCache(guild.id);
    const snapshot = cache.get(invite.code);
    cache.delete(invite.code);

    await postViaWebhook(guild, client.user, buildInviteDeletedEmbed(snapshot, invite.code, guild.id), buildBanner('deleted', guild.id));
  });

  const lagoonJoinQueues = new Map();

  const processMemberJoin = async (member, strictAttribution = false) => {
    let invitesNow;
    try {
      invitesNow = await member.guild.invites.fetch();
    } catch (err) {
      console.warn('[INVITES] Could not fetch invites on member join:', err.message);
      await postViaWebhook(member.guild, client.user, buildUnknownJoinEmbed(member), buildBanner('joined', member.guild.id));
      return;
    }

    const cache = getGuildCache(member.guild.id);
    const increasedInvites = [];

    for (const invite of invitesNow.values()) {
      const previous = cache.get(invite.code);
      const previousUses = previous?.uses ?? 0;

      if (invite.uses > previousUses) {
        increasedInvites.push(invite);
      }
    }

    // Always refresh the snapshot, even when attribution is ambiguous.
    cache.clear();
    for (const invite of invitesNow.values()) {
      cache.set(invite.code, inviteSnapshot(invite));
    }

    // Lagoon only: attribute a join only when exactly one invite increased.
    // PlayGround retains its original first-match behavior.
    const usedInvite = strictAttribution
      ? (increasedInvites.length === 1 ? increasedInvites[0] : null)
      : (increasedInvites[0] || null);

    if (usedInvite) {
      await postViaWebhook(
        member.guild,
        client.user,
        buildMemberJoinedEmbed(member, usedInvite, cache.get(usedInvite.code)),
        buildBanner('joined', member.guild.id),
      );
    } else {
      await postViaWebhook(member.guild, client.user, buildUnknownJoinEmbed(member), buildBanner('joined', member.guild.id));
    }
  };

  client.on(Events.GuildMemberAdd, async (member) => {
    if (member.user.bot) return;

    if (String(member.guild.id) !== LAGOON_GUILD_ID) {
      await processMemberJoin(member, false);
      return;
    }

    // Serialize Lagoon joins so simultaneous member events cannot consume the same cache snapshot.
    const guildId = member.guild.id;
    const previous = lagoonJoinQueues.get(guildId) || Promise.resolve();
    const current = previous.then(
      () => processMemberJoin(member, true),
      () => processMemberJoin(member, true),
    );
    lagoonJoinQueues.set(guildId, current.catch(() => {}));
    await current;
  });

  console.log(`[INVITES] Invite counter handlers registered (PlayGround ${PG_CONFIG.channelId}, Lagoon ${LAGOON_CONFIG.channelId})`);
}

module.exports = {
  registerInviteCounterHandlers,
  refreshGuildInvites,
  INVITE_LOG_CHANNEL_ID,
  postViaWebhook,
};
