const {
  Events,
  AuditLogEvent,
  AttachmentBuilder,
} = require("discord.js");

const {
  generateLagoonModerationAttachment,
} = require("../welcome/welcomeCanvas");

const LAGOON_GUILD_ID = "1576543052997075104";
const LAGOON_LOG_CHANNEL_ID = "1576543054335189094";
const VERIFIED_ROLE_ID = "1576543053009653894";
const TIMEOUT_MS = 5 * 60 * 1000;

const BLOCKED_WORDS = /\b(?:nigga|faggot|aids)\b/i;

async function sendLagoonLog(guild, user, mode, detailText) {
  try {
    if (guild.id !== LAGOON_GUILD_ID) return;

    const channel = await guild.channels
      .fetch(LAGOON_LOG_CHANNEL_ID)
      .catch(() => null);

    if (!channel?.isTextBased?.() || !channel.send) return;

    const { buffer, filename } = await generateLagoonModerationAttachment({
      guildId: guild.id,
      avatarURL: user.displayAvatarURL({
        size: 512,
        extension: "png",
        forceStatic: true,
      }),
      username: user.globalName || user.username,
      serverName: guild.name,
      memberCount: guild.memberCount,
      mode,
      detailText: String(detailText || "No additional details")
        .replace(/\s+/g, " ")
        .slice(0, 90),
      leaveTime: new Date().toLocaleString("en-PH", {
        timeZone: "Asia/Manila",
        dateStyle: "medium",
        timeStyle: "short",
      }),
    });

    await channel.send({
      files: [new AttachmentBuilder(buffer, { name: filename })],
    });
  } catch (error) {
    console.error("[LAGOON-MODERATION] Could not send log:", error);
  }
}

async function findAuditEntry(guild, type, targetId) {
  try {
    const logs = await guild.fetchAuditLogs({ type, limit: 6 });
    return logs.entries.find(
      (entry) =>
        entry.target?.id === targetId &&
        Date.now() - entry.createdTimestamp < 30_000,
    ) || null;
  } catch (error) {
    console.warn("[LAGOON-MODERATION] Audit log unavailable:", error.message);
    return null;
  }
}

function registerLagoonModerationHandlers(client) {
  if (client._lagoonModerationRegistered) return;
  client._lagoonModerationRegistered = true;

  // Exact whole-word matches only. Does not delete the message.
  client.on(Events.MessageCreate, async (message) => {
    if (
      !message.guild ||
      message.guild.id !== LAGOON_GUILD_ID ||
      message.author.bot ||
      !BLOCKED_WORDS.test(message.content || "")
    ) {
      return;
    }

    if (!message.member?.moderatable) {
      console.warn(
        `[LAGOON-MODERATION] Could not timeout ${message.author.id}; member is not moderatable.`,
      );
      return;
    }

    try {
      await message.member.timeout(
        TIMEOUT_MS,
        "Automatic Lagoon moderation: prohibited word detected",
      );
    } catch (error) {
      console.error("[LAGOON-MODERATION] Automatic timeout failed:", error);
    }
  });

  // Logs new timeouts and privately welcomes newly verified Lagoon members.
  client.on(Events.GuildMemberUpdate, async (oldMember, newMember) => {
    if (newMember.guild.id !== LAGOON_GUILD_ID) return;

    const oldUntil = oldMember.communicationDisabledUntilTimestamp || 0;
    const newUntil = newMember.communicationDisabledUntilTimestamp || 0;

    if (newUntil > Date.now() && newUntil !== oldUntil) {
      const entry = await findAuditEntry(
        newMember.guild,
        AuditLogEvent.MemberUpdate,
        newMember.id,
      );

      const actor = entry?.executor
        ? `By ${entry.executor.username}`
        : "Moderator: unavailable";

      const reason = entry?.reason || "Reason not provided";
      const durationMinutes = Math.max(
        1,
        Math.ceil((newUntil - Date.now()) / 60_000),
      );

      await sendLagoonLog(
        newMember.guild,
        newMember.user,
        "timeout",
        `${durationMinutes} min • ${actor} • ${reason}`,
      );
    }

    const wasVerified = oldMember.roles.cache.has(VERIFIED_ROLE_ID);
    const isVerified = newMember.roles.cache.has(VERIFIED_ROLE_ID);

    if (!wasVerified && isVerified) {
      try {
        await newMember.send(
          `🌊 Welcome to **Lagoon**!\n\nYour account has been verified successfully. You now have access to the community — enjoy your stay!`,
        );
      } catch (error) {
        console.warn(
          `[LAGOON-MODERATION] Could not DM verified member ${newMember.id}:`,
          error.message,
        );
      }
    }
  });

  // Logs bans in Lagoon only.
  client.on(Events.GuildBanAdd, async (ban) => {
    if (ban.guild.id !== LAGOON_GUILD_ID) return;

    const entry = await findAuditEntry(
      ban.guild,
      AuditLogEvent.MemberBanAdd,
      ban.user.id,
    );

    const actor = entry?.executor
      ? `By ${entry.executor.username}`
      : "Moderator: unavailable";

    const reason = entry?.reason || "Reason not provided";

    await sendLagoonLog(
      ban.guild,
      ban.user,
      "ban",
      `${actor} • ${reason}`,
    );
  });

  console.log("[LAGOON-MODERATION] Lagoon-only moderation handlers registered.");
}

module.exports = { registerLagoonModerationHandlers };
