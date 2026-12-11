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
const TICKET_INACTIVITY_MS = 24 * 60 * 60 * 1000;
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

async function createNsfwTicket(interaction, pool) {
  const guild = interaction.guild;
  const userId = interaction.user.id;

  if (!guild || guild.id !== GUILD_ID) return;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});

  if (creatingTickets.has(userId)) {
    await interaction.editReply({
      content: "Your ticket is already being created. Please wait.",
    });
    return;
  }

  creatingTickets.add(userId);

  try {
    const allChannels = await guild.channels.fetch();

    const existing = allChannels.find(
      (channel) =>
        channel?.type === ChannelType.GuildText &&
        channel.topic?.includes(`nsfw-ticket-owner:${userId}`) &&
        !channel.topic?.includes("nsfw-ticket-closed:true")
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

    if (staffRoles.length === 0) {
      await interaction.editReply({
        content: "Ticket creation is temporarily unavailable. Please contact an administrator.",
        });
      console.error("[NSFW-TICKETS] None of the configured staff roles exist.");
      return;
    }

    const botMember = guild.members.me || await guild.members.fetchMe();

    const panelChannel = await guild.channels
      .fetch(PANEL_CHANNEL_ID)
      .catch(() => null);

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
      ...(guild.roles.cache.has(MEMBER_ROLE_ID)
        ? [
            {
              id: MEMBER_ROLE_ID,
              allow: [
                PermissionFlagsBits.AttachFiles,
                PermissionFlagsBits.EmbedLinks,
              ],
            },
          ]
        : []),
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
    const reminderAt = new Date(createdAt.getTime() + TICKET_INACTIVITY_MS);

    const channel = await guild.channels.create({
      name: `nsfw-${username || userId.slice(-6)}`,
      type: ChannelType.GuildText,
      parent: panelChannel?.parentId || undefined,
      topic: `nsfw-ticket-owner:${userId} | opened:${createdAt.toISOString()}`,
      permissionOverwrites,
      reason: `NSFW age verification ticket for ${interaction.user.tag}`,
    });

    try {
      await pool.query(
        `INSERT INTO nsfw_ticket_expirations
          (channel_id, owner_id, guild_id, created_at, reminder_at, status)
         VALUES ($1, $2, $3, $4, $5, 'awaiting_requirements')
         ON CONFLICT (channel_id) DO NOTHING`,
        [channel.id, userId, guild.id, createdAt, reminderAt],
      );
    } catch (dbError) {
      await channel.delete("Could not register ticket expiration").catch(() => {});
      throw dbError;
    }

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
        value: "The 24-hour countdown starts when staff sends your verification requirements.",
      });

    const closeRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(CLOSE_BUTTON_ID)
        .setLabel("Close Ticket")
        .setStyle(ButtonStyle.Danger)
    );

    const introMessage = await channel.send({
      content: `${staffMentions} New NSFW verification ticket from ${interaction.user}.`,
      embeds: [introEmbed],
      components: [closeRow],
      allowedMentions: {
        users: [userId],
        roles: staffRoles,
      },
    });

    await pool.query(
      `UPDATE nsfw_ticket_expirations
       SET intro_message_id = $2, updated_at = NOW()
       WHERE channel_id = $1`,
      [channel.id, introMessage.id],
    );

    await interaction.editReply({
      content: `Your private verification ticket has been created: <#${channel.id}>`,
    });
  } catch (error) {
    console.error("[NSFW-TICKETS] Creation error:", error);

    if (true) {
      await interaction.editReply({
        content: "Unable to create your ticket right now. Please contact an administrator.",
        }).catch(() => {});
    }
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


async function pollTicketExpirations(client, pool) {
  if (expirationPollRunning) return;
  expirationPollRunning = true;

  try {
    // First stage: issue the inactivity reminder and begin the 24-hour grace period.
    const dueTickets = await pool.query(
      `SELECT channel_id, owner_id, intro_message_id
       FROM nsfw_ticket_expirations
       WHERE status = 'active' AND reminder_at <= NOW()`,
    );

    for (const ticket of dueTickets.rows) {
      const claimed = await pool.query(
        `UPDATE nsfw_ticket_expirations
         SET status = 'reminded',
             grace_expires_at = NOW() + INTERVAL '24 hours',
             updated_at = NOW()
         WHERE channel_id = $1 AND status = 'active'
         RETURNING grace_expires_at`,
        [ticket.channel_id],
      );

      if (!claimed.rowCount) continue;

      const channel = await client.channels.fetch(ticket.channel_id).catch(() => null);
      if (!channel || !channel.isTextBased() || !channel.send) {
        await pool.query(
          `UPDATE nsfw_ticket_expirations
           SET status = 'closed', updated_at = NOW()
           WHERE channel_id = $1 AND status = 'reminded'`,
          [ticket.channel_id],
        );
        continue;
      }

      const graceDeadline = Math.floor(
        new Date(claimed.rows[0].grace_expires_at).getTime() / 1000,
      );

      try {
        await channel.send({
          content:
            `<@${ticket.owner_id}> Your ticket will be deleted if you do not submit the required verification documents within the next 24 hours. ` +
            `Please upload the required verification documents here to keep your ticket open.\n\n` +
            `Grace period ends <t:${graceDeadline}:R>.`,
          allowedMentions: { users: [ticket.owner_id] },
        });

        await updateTicketTimerEmbed(
          channel,
          ticket.intro_message_id,
          `⚠️ **Reminder sent.**\n**Grace period remaining:** <t:${graceDeadline}:R>\n**Final deadline:** <t:${graceDeadline}:F>\nSubmit your verification document before the deadline.`,
        ).catch((error) => {
          console.warn("[NSFW-TICKETS] Grace-period embed update failed:", error.message);
        });
      } catch (error) {
        // Retry the reminder on the next poll if Discord could not deliver it.
        await pool.query(
          `UPDATE nsfw_ticket_expirations
           SET status = 'active', grace_expires_at = NULL, updated_at = NOW()
           WHERE channel_id = $1 AND status = 'reminded'`,
          [ticket.channel_id],
        );
        console.warn("[NSFW-TICKETS] Reminder send failed:", error.message);
      }
    }

    // Second stage: atomically claim tickets whose grace period has ended.
    const expired = await pool.query(
      `UPDATE nsfw_ticket_expirations
       SET status = 'expiring', updated_at = NOW()
       WHERE (status = 'reminded' AND grace_expires_at <= NOW())
          OR status = 'expiring'
       RETURNING channel_id, owner_id, guild_id`,
    );

    for (const ticket of expired.rows) {
      const channel = await client.channels.fetch(ticket.channel_id).catch(() => null);

      if (!channel) {
        await pool.query(
          `UPDATE nsfw_ticket_expirations
           SET status = 'closed', updated_at = NOW()
           WHERE channel_id = $1 AND status = 'expiring'`,
          [ticket.channel_id],
        );
        continue;
      }

      const ticketName = channel.name || ticket.channel_id;

      try {
        await channel.delete("NSFW ticket expired after no verification submission");
      } catch (error) {
        // Keep it retryable. Never log an expiration unless deletion succeeds.
        await pool.query(
          `UPDATE nsfw_ticket_expirations
           SET status = 'reminded', updated_at = NOW()
           WHERE channel_id = $1 AND status = 'expiring'`,
          [ticket.channel_id],
        );
        console.warn("[NSFW-TICKETS] Ticket deletion failed; will retry:", error.message);
        continue;
      }

      await pool.query(
        `UPDATE nsfw_ticket_expirations
         SET status = 'expired', updated_at = NOW()
         WHERE channel_id = $1 AND status = 'expiring'`,
        [ticket.channel_id],
      );

      const guild = await client.guilds.fetch(ticket.guild_id).catch(() => null);
      const logChannel = guild
        ? await guild.channels.fetch("1576543054335189094").catch(() => null)
        : null;

      if (logChannel?.isTextBased() && logChannel.send) {
        const logEmbed = new EmbedBuilder()
          .setColor(0x2AA5AE)
          .setTitle("⏰ NSFW TICKET EXPIRED")
          .setDescription("This ticket was automatically deleted due to inactivity.")
          .addFields(
            { name: "Ticket", value: `#${ticketName}\n${ticket.channel_id}`, inline: true },
            { name: "Ticket Owner", value: `<@${ticket.owner_id}>`, inline: true },
            { name: "Reason", value: "Required verification documents were not submitted within 24 hours after the reminder." },
            { name: "Status", value: "Automatically deleted", inline: true },
          )
          .setTimestamp()
          .setFooter({ text: "Lagoon • NSFW Verification" });

        await logChannel.send({
          embeds: [logEmbed],
          allowedMentions: { users: [ticket.owner_id] },
        }).catch((error) => {
          console.warn("[NSFW-TICKETS] Expiration log failed:", error.message);
        });
      }

      console.log(`[NSFW-TICKETS] Expired ticket ${ticket.channel_id}`);
    }
  } catch (error) {
    console.error("[NSFW-TICKETS] Expiration worker error:", error.message);
  } finally {
    expirationPollRunning = false;
  }
}

let countdownPollRunning = false;

async function pollTicketCountdowns(client, pool) {
  if (countdownPollRunning) return;
  countdownPollRunning = true;

  try {
    const result = await pool.query(
      `SELECT
         channel_id,
         intro_message_id,
         status,
         EXTRACT(EPOCH FROM (
           CASE
             WHEN status = 'reminded' THEN grace_expires_at
             ELSE reminder_at
           END
         )) AS deadline_epoch
       FROM nsfw_ticket_expirations
       WHERE status IN ('active', 'reminded')
         AND intro_message_id IS NOT NULL
         AND (
           (status = 'active' AND reminder_at IS NOT NULL)
           OR
           (status = 'reminded' AND grace_expires_at IS NOT NULL)
         )`,
    );

    for (const ticket of result.rows) {
      const deadline = Math.floor(Number(ticket.deadline_epoch));
      if (!Number.isFinite(deadline)) continue;

      const remaining = deadline - Math.floor(Date.now() / 1000);
      const countdown = formatCountdown(remaining);

      const channel = await client.channels
        .fetch(ticket.channel_id)
        .catch(() => null);

      if (!channel?.isTextBased?.()) continue;

      const timerLabel =
        ticket.status === "reminded"
          ? "Grace period remaining"
          : "Time remaining";

      await updateTicketTimerEmbed(
        channel,
        ticket.intro_message_id,
        `**${timerLabel}:** \`${countdown}\`\n**Deadline:** <t:${deadline}:F>`,
      ).catch((error) => {
        console.warn(
          `[NSFW-TICKETS] Live countdown update failed for ${ticket.channel_id}:`,
          error.message,
        );
      });
    }
  } catch (error) {
    console.error("[NSFW-TICKETS] Countdown poll error:", error.message);
  } finally {
    countdownPollRunning = false;
  }
}

async function registerNsfwTicketHandlers(client, pool) {
  if (client._nsfwTicketHandlersRegistered) return;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS nsfw_ticket_expirations (
      channel_id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      guild_id TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL,
      reminder_at TIMESTAMPTZ NOT NULL,
      grace_expires_at TIMESTAMPTZ,
      status TEXT NOT NULL DEFAULT 'active',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(
    `ALTER TABLE nsfw_ticket_expirations
     ADD COLUMN IF NOT EXISTS intro_message_id TEXT`
  );

  client._nsfwTicketHandlersRegistered = true;

  client.on(Events.MessageCreate, async (message) => {
    if (!message.guild || message.guild.id !== GUILD_ID || message.author.bot) return;

    try {
      const isStaff =
        STAFF_ROLE_IDS.some((id) => message.member?.roles?.cache?.has(id)) ||
        message.member?.permissions?.has(PermissionFlagsBits.Administrator);

      // First staff instruction starts the owner's 24-hour submission window.
      if (isStaff) {
        const started = await pool.query(
          `UPDATE nsfw_ticket_expirations
           SET status = 'active',
               reminder_at = NOW() + INTERVAL '24 hours',
               updated_at = NOW()
           WHERE channel_id = $1 AND status = 'awaiting_requirements'
           RETURNING intro_message_id, reminder_at`,
          [message.channel.id],
        );

        if (started.rowCount) {
          const deadline = Math.floor(
            new Date(started.rows[0].reminder_at).getTime() / 1000
          );

          await updateTicketTimerEmbed(
            message.channel,
            started.rows[0].intro_message_id,
            `**Time remaining:** <t:${deadline}:R>\n**Deadline:** <t:${deadline}:F>`,
          ).catch((error) => {
            console.warn("[NSFW-TICKETS] Original embed timer update failed:", error.message);
          });

          console.log(
            `[NSFW-TICKETS] Requirements issued in ${message.channel.id}; 24-hour countdown started.`,
          );
        }
        return;
      }

      // Only the ticket owner can complete the requirement by uploading an image or PDF.
      const validSubmission = [...message.attachments.values()].some((file) => {
        const type = file.contentType || "";
        const name = (file.name || "").toLowerCase();
        return type.startsWith("image/") ||
          type === "application/pdf" ||
          /\.(jpg|jpeg|png|webp|pdf)$/i.test(name);
      });

      if (!validSubmission) return;

      const result = await pool.query(
        `UPDATE nsfw_ticket_expirations
         SET status = 'submitted', updated_at = NOW()
         WHERE channel_id = $1
           AND owner_id = $2
           AND status IN ('active', 'reminded')
         RETURNING intro_message_id`,
        [message.channel.id, message.author.id],
      );

      if (result.rowCount) {
        await updateTicketTimerEmbed(
          message.channel,
          result.rows[0].intro_message_id,
          "✅ **Submission received.** Your verification document has been submitted and the inactivity timer is cancelled.",
        ).catch((error) => {
          console.warn("[NSFW-TICKETS] Submission embed update failed:", error.message);
        });

        console.log(
          `[NSFW-TICKETS] Verification document received for ${message.channel.id}; expiration cancelled.`,
        );
      }
    } catch (error) {
      console.error("[NSFW-TICKETS] Requirements tracking failed:", error.message);
    }
  });

  client.on(Events.ChannelDelete, async (channel) => {
    if (channel.guild?.id !== GUILD_ID) return;
    await pool.query(
      `UPDATE nsfw_ticket_expirations
       SET status = 'closed', updated_at = NOW()
       WHERE channel_id = $1 AND status IN ('awaiting_requirements', 'active', 'reminded')`,
      [channel.id],
    ).catch(() => {});
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isButton()) return;
    if (interaction.guildId !== GUILD_ID) return;

    try {
      if (interaction.customId === OPEN_BUTTON_ID) {
        await createNsfwTicket(interaction, pool);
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

  if (client.isReady()) {
    ensureNsfwPanel(client);
  } else {
    client.once(Events.ClientReady, () => ensureNsfwPanel(client));
  }

  const poll = () => pollTicketExpirations(client, pool);
  if (client.isReady()) poll();
  else client.once(Events.ClientReady, poll);

  const expirationTimer = setInterval(poll, 10 * 1000);
  expirationTimer.unref?.();

  const countdownPoll = () => pollTicketCountdowns(client, pool);
  if (client.isReady()) countdownPoll();
  else client.once(Events.ClientReady, countdownPoll);

  const countdownTimer = setInterval(countdownPoll, 10 * 1000);
  countdownTimer.unref?.();

  console.log("[NSFW-TICKETS] Handlers registered.");
}

module.exports = {
  registerNsfwTicketHandlers,
  postNsfwPanel,
};
