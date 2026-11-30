const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  MessageFlags,
  REST,
  Routes,
  Events,
} = require("discord.js");

const GUILD_ID = "1576543052997075104";
const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;

const purgeCommand = new SlashCommandBuilder()
  .setName("purge")
  .setDescription("Delete recent messages in this channel (Administrator only).")
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addIntegerOption((option) =>
    option
      .setName("amount")
      .setDescription("Number of recent messages to delete (1–100).")
      .setMinValue(1)
      .setMaxValue(100)
      .setRequired(true),
  );

async function executePurge(channel, amount, excludeMessageId = null) {
  const fetchLimit = excludeMessageId ? Math.min(amount + 1, 100) : amount;
  const fetched = await channel.messages.fetch({ limit: fetchLimit });

  const targetMessages = fetched
    .filter((msg) => msg.id !== excludeMessageId)
    .first(amount);

  const eligibleMessages = targetMessages.filter(
    (msg) => Date.now() - msg.createdTimestamp < FOURTEEN_DAYS_MS,
  );

  if (eligibleMessages.length === 0) {
    return {
      ok: false,
      reply:
        "⚠️ No eligible recent messages found. Messages older than 14 days cannot be bulk-deleted.",
    };
  }

  const deleted = await channel.bulkDelete(eligibleMessages, true);
  const skipped = targetMessages.length - eligibleMessages.length;

  return {
    ok: true,
    reply:
      `🧹 Successfully deleted **${deleted.size}** message(s).` +
      (skipped > 0
        ? `\n⚠️ Skipped **${skipped}** message(s) older than 14 days.`
        : ""),
  };
}

function registerPurgeCommand(client) {
  if (client._purgeCommandRegistered) return;
  client._purgeCommandRegistered = true;

  // 1. Slash command handler: /purge amount:<1-100>
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    if (interaction.commandName !== "purge") return;

    if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      return interaction.reply({
        content: "❌ Administrator permission required.",
        flags: MessageFlags.Ephemeral,
      });
    }

    if (!interaction.guild || !interaction.channel?.isTextBased()) {
      return interaction.reply({
        content: "❌ This command can only be used in a server text channel.",
        flags: MessageFlags.Ephemeral,
      });
    }

    if (!interaction.appPermissions?.has(PermissionFlagsBits.ManageMessages)) {
      return interaction.reply({
        content: "❌ I need the Manage Messages permission in this channel.",
        flags: MessageFlags.Ephemeral,
      });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
      const amount = interaction.options.getInteger("amount", true);
      const result = await executePurge(interaction.channel, amount);
      return interaction.editReply(result.reply);
    } catch (error) {
      console.error("[PURGE] Slash command failed:", error);
      return interaction.editReply(
        "❌ Failed to purge messages. Check my channel permissions and try again.",
      );
    }
  });

  // 2. Prefix command handler: j!purge <1-100>
  client.on(Events.MessageCreate, async (message) => {
    if (!message.guild || message.author?.bot) return;
    if (!message.channel?.isTextBased()) return;

    const content = String(message.content || "").trim();
    const match = content.match(/^j!purge(?:\s+(\S+))?$/i);
    if (!match) return;

    const sendTempNotice = async (text) => {
      try {
        const notice = await message.channel.send({
          content: text,
          allowedMentions: { repliedUser: false },
        });
        setTimeout(() => notice.delete().catch(() => {}), 4000);
      } catch {
        // silent fallback
      }
    };

    if (!message.member?.permissions?.has(PermissionFlagsBits.Administrator)) {
      return sendTempNotice("❌ Administrator permission required.");
    }

    const me = message.guild.members.me;
    if (!me || !message.channel.permissionsFor(me)?.has(PermissionFlagsBits.ManageMessages)) {
      return sendTempNotice("❌ I need the Manage Messages permission in this channel.");
    }

    const rawAmount = match[1];
    const amount = Number(rawAmount);
    if (!rawAmount || !Number.isInteger(amount) || amount < 1 || amount > 100) {
      return sendTempNotice("❌ Usage: `j!purge <1-100>`");
    }

    try {
      await message.delete().catch(() => {});
      const result = await executePurge(message.channel, amount, message.id);
      return sendTempNotice(result.reply);
    } catch (error) {
      console.error("[PURGE] Prefix command failed:", error);
      return sendTempNotice(
        "❌ Failed to purge messages. Check my channel permissions and try again.",
      );
    }
  });

  // 3. Register /purge slash command in Lagoon
  client.once(Events.ClientReady, async () => {
    try {
      const rest = new REST({ version: "10" }).setToken(client.token);
      await rest.put(
        Routes.applicationGuildCommands(client.user.id, GUILD_ID),
        { body: [purgeCommand.toJSON()] },
      );
      console.log("[PURGE] Administrator-only /purge command registered in Lagoon.");
    } catch (error) {
      console.error("[PURGE] Slash-command registration failed:", error);
    }
  });

  console.log("[PURGE] Administrator-only /purge and j!purge handlers registered.");
}

module.exports = {
  purgeCommand,
  registerPurgeCommand,
};
