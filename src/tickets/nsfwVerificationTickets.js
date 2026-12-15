const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  Events,
  MessageFlags,
  PermissionFlagsBits,
} = require("discord.js");

const GUILD_ID = "1576543052997075104";
const PANEL_CHANNEL_ID = "1576543054070943831";

const STAFF_ROLE_IDS = [
  "1576543053009653901",
  "1576543053009653900",
  "1576543053009653899",
];

const OPEN_BUTTON_ID = "nsfw_verify:create";
const CLOSE_BUTTON_ID = "nsfw_verify:close";
const CONFIRM_CLOSE_BUTTON_ID = "nsfw_verify:confirm_close";
const CANCEL_CLOSE_BUTTON_ID = "nsfw_verify:cancel_close";
const MEMBER_ROLE_ID = "1576543052997075108";

const creatingTickets = new Set();
const TICKET_INACTIVITY_MS = 6 * 60 * 60 * 1000;
let expirationPollRunning = false;

async function updateTicketTimerEmbed(channel, messageId, value) {
  if (!channel || !messageId) return;

  const original = await channel.messages.fetch(messageId).catch(() => null);
  if (!original?.embeds?.[0]) return;

  const embed = EmbedBuilder.from(original.embeds[0]);
  const fields = [...(embed.data.fields || [])];
  const timerIndex = fields.findIndex((field) => field.name === "Inactivity timer");

  if (timerIndex >= 0) {
    fields[timerIndex] = { ...fields[timerIndex], value };
  } else {
    fields.push({ name: "Inactivity timer", value });
  }

  embed.setFields(fields);
  await original.edit({ embeds: [embed] });
}

function formatCountdown(totalSeconds) {
  const remaining = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(remaining / 3600);
  const minutes = Math.floor((remaining % 3600) / 60);
  const seconds = remaining % 60;

  return [hours, minutes, seconds]
    .map((value) => String(value).padStart(2, "0"))
    .join(":");
}

function buildPanelEmbed() {
  return new EmbedBuilder()
    .setColor(0xD6A04A)
    .setAuthor({ name: "AGE VERIFICATION • PRIVATE TICKETS" })
    .setTitle("🔞 NSFW VERIFICATION")
    .setDescription(
      "To gain access, you must complete our **age verification process**.\n\n" +
      "### 🪪 REQUIRED DOCUMENT\n" +
      "Please prepare a **VALID ID** that clearly displays your **date of birth**.\n\n" +
      "### 🎫 HOW TO PROCEED\n" +
      "Click the **CREATE TICKET** button below to open your private verification ticket.\n\n" +
      "> **PLEASE NOTE**\n" +
      "> Additional instructions and guidelines will be provided inside your ticket after it has been successfully created."
    );
}
function buildPanelComponents() {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(OPEN_BUTTON_ID)
        .setLabel("CREATE TICKET")
        .setStyle(ButtonStyle.Primary)
    ),
  ];
}

async function postNsfwPanel(message) {
  if (!message.guild || message.guild.id !== GUILD_ID) {
    await message.reply("This command is not available in this server.");
    return;
  }

  const channel = await message.guild.channels
    .fetch(PANEL_CHANNEL_ID)
    .catch(() => null);

  if (!channel || !channel.isTextBased() || !channel.send) {
    await message.reply("Hindi ko mahanap ang configured NSFW panel channel.");
    return;
  }

  await channel.send({
    embeds: [buildPanelEmbed()],
    components: buildPanelComponents(),
  });

  await message.reply(`NSFW verification panel posted in <#${PANEL_CHANNEL_ID}>.`);
}

async function createNsfwTicket(interaction) {
  const guild = interaction.guild;
  const userId = interaction.user.id;

  if (!guild || guild.id !== GUILD_ID) return;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});

  if (creatingTickets.has(userId)) {
    await interaction.editReply({
      content: "Your ticket is already being created. Please wait.",
    }).catch(() => {});
    return;
  }

  creatingTickets.add(userId);

  let channel;

  try {
    const allChannels = await guild.channels.fetch();

    const existing = allChannels.find((item) =>
      item?.type === ChannelType.GuildText &&
      item.topic?.includes(`nsfw-ticket-owner:${userId}`) &&
      !item.topic?.includes("status:closed")
    );

    if (existing) {
      await interaction.editReply({
        content: `You already have an open ticket: <#${existing.id}>`,
      });
      return;
    }

    await guild.roles.fetch().catch(() => null);

    const staffRoles = STAFF_ROLE_IDS.filter((id) =>
      guild.roles.cache.has(id)
    );

    if (!staffRoles.length) {
      await interaction.editReply({
        content: "Ticket creation is temporarily unavailable. Please contact an administrator.",
      });
      console.error("[NSFW-TICKETS] No configured staff roles found.");
      return;
    }

    const botMember = guild.members.me || await guild.members.fetchMe();
    const panelChannel = await guild.channels.fetch(PANEL_CHANNEL_ID).catch(() => null);

    const username = interaction.user.username
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-")
      .replace(/-+/g, "-")
      .slice(0, 70);

    const permissionOverwrites = [
      {
        id: guild.roles.everyone.id,
        deny: [PermissionFlagsBits.ViewChannel],
      },
      {
        id: userId,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.EmbedLinks,
        ],
      },
      {
        id: botMember.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ManageChannels,
          PermissionFlagsBits.ManageMessages,
        ],
      },
      ...(guild.roles.cache.has(MEMBER_ROLE_ID) ? [{
        id: MEMBER_ROLE_ID,
        allow: [
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.EmbedLinks,
        ],
      }] : []),
      ...staffRoles.map((roleId) => ({
        id: roleId,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ManageMessages,
        ],
      })),
    ];

    const createdAt = new Date();
    const deadline = Math.floor(
      (createdAt.getTime() + TICKET_INACTIVITY_MS) / 1000
    );

    channel = await guild.channels.create({
      name: `nsfw-${username || userId.slice(-6)}`,
      type: ChannelType.GuildText,
      parent: panelChannel?.parentId || undefined,
      topic: `nsfw-ticket-owner:${userId} | opened:${createdAt.toISOString()} | status:open`,
      permissionOverwrites,
      reason: `NSFW age verification ticket for ${interaction.user.tag}`,
    });

    const staffMentions = staffRoles.map((id) => `<@&${id}>`).join(" ");

    const introEmbed = new EmbedBuilder()
      .setColor(0x2b2d31)
      .setTitle("NSFW AGE VERIFICATION")
      .setDescription(
        `Hello ${interaction.user}!\n\n` +
        "Your private verification ticket has been created.\n\n" +
        "**Please wait for an authorized staff member to provide instructions.**\n\n" +
        "For your privacy, do not post your ID number or unnecessary personal information. Only present your ID through a method explicitly approved by the authorized staff. Do not allow anyone outside the listed verification staff to access it."
      )
      .addFields({
        name: "Inactivity timer",
        value:
          `**Time remaining:** <t:${deadline}:R>\n` +
          `**Deadline:** <t:${deadline}:F>\n` +
          "Upload your verification document before the deadline.",
      });

    const closeRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(CLOSE_BUTTON_ID)
        .setLabel("Close Ticket")
        .setStyle(ButtonStyle.Danger)
    );

    await channel.send({
      content: `${staffMentions} New NSFW verification ticket from ${interaction.user}.`,
      embeds: [introEmbed],
      components: [closeRow],
      allowedMentions: {
        users: [userId],
        roles: staffRoles,
      },
    });

    await interaction.editReply({
      content: `Your private verification ticket has been created: <#${channel.id}>`,
    });
  } catch (error) {
    console.error("[NSFW-TICKETS] Creation error:", error);

    if (channel) {
      await channel.delete("Ticket setup failed").catch(() => {});
    }

    await interaction.editReply({
      content: "Unable to create your ticket right now. Please contact an administrator.",
    }).catch(() => {});
  } finally {
    creatingTickets.delete(userId);
  }
}

async function closeNsfwTicket(interaction) {
  const channel = interaction.channel;
  const member = interaction.member;

  if (
    !channel ||
    channel.type !== ChannelType.GuildText ||
    !channel.topic?.includes("nsfw-ticket-owner:")
  ) {
    await interaction.reply({
      content: "This is not an NSFW verification ticket.",
      ephemeral: true,
    });
    return;
  }

  const ownerId = channel.topic.match(/nsfw-ticket-owner:(\d+)/)?.[1];
  const isOwner = ownerId === interaction.user.id;
  const isStaff = STAFF_ROLE_IDS.some((id) =>
    member?.roles?.cache?.has(id)
  );
  const isAdmin = member?.permissions?.has(
    PermissionFlagsBits.Administrator
  );

  if (!isOwner && !isStaff && !isAdmin) {
    await interaction.reply({
      content: "You do not have permission to close this ticket.",
      ephemeral: true,
    });
    return;
  }

  if (interaction.customId === CLOSE_BUTTON_ID) {
    const confirmRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(CONFIRM_CLOSE_BUTTON_ID)
        .setLabel("Close Thread")
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId(CANCEL_CLOSE_BUTTON_ID)
        .setLabel("Cancel")
        .setStyle(ButtonStyle.Secondary)
    );

    await interaction.update({
      content: "⚠️ **Are you sure you want to close this ticket?**",
      components: [confirmRow],
    });
    return;
  }

  if (interaction.customId === CANCEL_CLOSE_BUTTON_ID) {
    const closeRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(CLOSE_BUTTON_ID)
        .setLabel("Close Ticket")
        .setStyle(ButtonStyle.Danger)
    );

    await interaction.update({
      content: "Ticket closure cancelled.",
      components: [closeRow],
    });
    return;
  }

  if (interaction.customId === CONFIRM_CLOSE_BUTTON_ID) {
    await interaction.reply({
      content: "Ticket confirmed for closure. Deleting this channel...",
      ephemeral: true,
    });

    await channel.delete(`NSFW ticket closed by ${interaction.user.tag}`);
  }
}

async function ensureNsfwPanel(client) {
  try {
    const guild = await client.guilds.fetch(GUILD_ID).catch(() => null);
    if (!guild) return console.error("[NSFW-TICKETS] Guild not available for auto panel.");

    const channel = await guild.channels.fetch(PANEL_CHANNEL_ID).catch(() => null);
    if (!channel || !channel.isTextBased() || !channel.send) {
      return console.error("[NSFW-TICKETS] Panel channel not found.");
    }

    const recent = await channel.messages.fetch({ limit: 50 }).catch(() => null);
    const alreadyPosted = recent?.find(
      (m) =>
        m.author.id === client.user.id &&
        m.components?.some((row) =>
          row.components?.some((c) => c.customId === OPEN_BUTTON_ID)
        )
    );

    const existing =
      alreadyPosted ||
      (await channel.messages.fetch("1576786591622504564").catch(() => null));

    if (existing) {
      await existing.edit({
        embeds: [buildPanelEmbed()],
        components: buildPanelComponents(),
      });
      console.log("[NSFW-TICKETS] Existing panel updated.");
      return;
    }

    await channel.send({
      embeds: [buildPanelEmbed()],
      components: buildPanelComponents(),
    });
    console.log("[NSFW-TICKETS] Panel auto-posted.");
  } catch (error) {
    console.error("[NSFW-TICKETS] Auto panel error:", error.message);
  }
}




async function pollTicketExpirations(client) {
  if (expirationPollRunning) return;
  expirationPollRunning = true;

  try {
    const guild = await client.guilds.fetch(GUILD_ID).catch(() => null);
    if (!guild) return;

    const channels = await guild.channels.fetch();

    for (const channel of channels.values()) {
      if (
        channel?.type !== ChannelType.GuildText ||
        !channel.topic?.includes("nsfw-ticket-owner:")
      ) continue;

      const status = channel.topic.match(/status:(open|submitted|expiring)/)?.[1];

      // Legacy tickets without a status marker are left untouched.
      if (status !== "open" && status !== "expiring") continue;

      const opened = channel.topic.match(/opened:([^|]+)/)?.[1];
      const createdAt = Date.parse(opened || "");

      if (!Number.isFinite(createdAt)) continue;

      const deadline = createdAt + TICKET_INACTIVITY_MS;
      if (Date.now() < deadline) continue;

      const ownerId = channel.topic.match(/nsfw-ticket-owner:(\d+)/)?.[1];

      try {
        if (status === "open") {
          const updatedTopic = channel.topic.replace(
            "status:open",
            "status:expiring"
          );
          await channel.setTopic(updatedTopic);
        }

        const ticketName = channel.name;
        await channel.delete("NSFW ticket expired six hours after creation");

        const logChannel = await guild.channels
          .fetch("1576543054335189094")
          .catch(() => null);

        if (logChannel?.isTextBased() && logChannel.send) {
          const logEmbed = new EmbedBuilder()
            .setColor(0x2AA5AE)
            .setTitle("⏰ NSFW TICKET EXPIRED")
            .setDescription("This ticket was automatically deleted because no verification document was submitted within six hours.")
            .addFields(
              { name: "Ticket", value: `#${ticketName}`, inline: true },
              { name: "Ticket Owner", value: ownerId ? `<@${ownerId}>` : "Unknown", inline: true },
              { name: "Reason", value: "No valid document submitted within six hours of ticket creation." },
              { name: "Status", value: "Automatically deleted", inline: true },
            )
            .setTimestamp()
            .setFooter({ text: "Lagoon • NSFW Verification" });

          await logChannel.send({
            embeds: [logEmbed],
            allowedMentions: ownerId ? { users: [ownerId] } : { parse: [] },
          }).catch((error) => {
            console.warn("[NSFW-TICKETS] Expiration log failed:", error.message);
          });
        }

        console.log(`[NSFW-TICKETS] Expired ticket ${channel.id}`);
      } catch (error) {
        console.warn(
          `[NSFW-TICKETS] Could not expire ${channel.id}; will retry:`,
          error.message
        );
      }
    }
  } catch (error) {
    console.error("[NSFW-TICKETS] Expiration worker error:", error.message);
  } finally {
    expirationPollRunning = false;
  }
}

async function registerNsfwTicketHandlers(client) {
  if (client._nsfwTicketHandlersRegistered) return;
  client._nsfwTicketHandlersRegistered = true;

  client.on(Events.MessageCreate, async (message) => {
    if (!message.guild || message.guild.id !== GUILD_ID || message.author.bot) return;

    const channel = message.channel;
    if (
      channel.type !== ChannelType.GuildText ||
      !channel.topic?.includes("nsfw-ticket-owner:")
    ) return;

    const ownerId = channel.topic.match(/nsfw-ticket-owner:(\d+)/)?.[1];
    const status = channel.topic.match(/status:(open|submitted|expiring)/)?.[1];

    if (message.author.id !== ownerId || status !== "open") return;

    const validSubmission = [...message.attachments.values()].some((file) => {
      const type = file.contentType || "";
      const name = (file.name || "").toLowerCase();

      return type.startsWith("image/") ||
        type === "application/pdf" ||
        /\.(jpg|jpeg|png|webp|pdf)$/i.test(name);
    });

    if (!validSubmission) return;

    try {
      const updatedTopic = channel.topic.replace("status:open", "status:submitted");
      await channel.setTopic(updatedTopic);

      const deadline = Math.floor(
        (Date.parse(channel.topic.match(/opened:([^|]+)/)?.[1] || "") +
          TICKET_INACTIVITY_MS) / 1000
      );

      const intro = await channel.messages.fetch({ limit: 20 }).catch(() => null);
      const introMessage = intro?.find((item) =>
        item.author.id === client.user.id &&
        item.embeds?.some((embed) => embed.title === "NSFW AGE VERIFICATION")
      );

      if (introMessage?.embeds?.[0]) {
        const embed = EmbedBuilder.from(introMessage.embeds[0]);
        embed.setFields([{
          name: "Inactivity timer",
          value: "✅ **Submission received.** Your verification document has been submitted and the six-hour expiration is cancelled.",
        }]);
        await introMessage.edit({ embeds: [embed] }).catch(() => {});
      }

      console.log(`[NSFW-TICKETS] Document submitted in ${channel.id}; expiration cancelled. Deadline was ${deadline}.`);
    } catch (error) {
      console.error("[NSFW-TICKETS] Submission tracking failed:", error.message);
    }
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isButton() || interaction.guildId !== GUILD_ID) return;

    try {
      if (interaction.customId === OPEN_BUTTON_ID) {
        await createNsfwTicket(interaction);
      } else if (
        interaction.customId === CLOSE_BUTTON_ID ||
        interaction.customId === CONFIRM_CLOSE_BUTTON_ID ||
        interaction.customId === CANCEL_CLOSE_BUTTON_ID
      ) {
        await closeNsfwTicket(interaction);
      }
    } catch (error) {
      console.error("[NSFW-TICKETS] Interaction error:", error.message);
    }
  });

  client.on(Events.ChannelDelete, (channel) => {
    if (
      channel.guild?.id === GUILD_ID &&
      channel.topic?.includes("nsfw-ticket-owner:")
    ) {
      console.log(`[NSFW-TICKETS] Ticket channel deleted: ${channel.id}`);
    }
  });

  const startWorkers = () => {
    ensureNsfwPanel(client);
    pollTicketExpirations(client);

    const timer = setInterval(
      () => pollTicketExpirations(client),
      60 * 1000
    );
    timer.unref?.();
  };

  if (client.isReady()) {
    startWorkers();
  } else {
    client.once(Events.ClientReady, startWorkers);
  }

  console.log("[NSFW-TICKETS] PostgreSQL-free handlers registered.");
}

// Close-only handler: keeps Close buttons on messages originally posted by this bot working.
function registerNsfwCloseOnlyHandlers(client) {
  if (client._nsfwCloseOnlyRegistered) return;
  client._nsfwCloseOnlyRegistered = true;

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isButton() || interaction.guildId !== GUILD_ID) return;
    if (![CLOSE_BUTTON_ID, CONFIRM_CLOSE_BUTTON_ID, CANCEL_CLOSE_BUTTON_ID].includes(interaction.customId)) return;
    try {
      await closeNsfwTicket(interaction);
    } catch (error) {
      console.error("[NSFW-TICKETS] Legacy close error:", error.message);
    }
  });

  console.log("[NSFW-TICKETS] Legacy close-button handler registered.");
}

module.exports = {
  registerNsfwTicketHandlers,
  registerNsfwCloseOnlyHandlers,
  postNsfwPanel,
};
