const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  MessageFlags,
  REST,
  Routes,
  Events,
} = require("discord.js");

const GUILD_ID = "1576543052997075104";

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

function registerPurgeCommand(client) {
  if (client._purgeCommandRegistered) return;
  client._purgeCommandRegistered = true;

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
      const messages = await interaction.channel.messages.fetch({ limit: amount });

      const eligibleMessages = messages.filter(
        (message) =>
          Date.now() - message.createdTimestamp < 14 * 24 * 60 * 60 * 1000,
      );

      if (eligibleMessages.size === 0) {
        return interaction.editReply(
          "⚠️ No eligible recent messages found. Messages older than 14 days cannot be bulk-deleted.",
        );
      }

      const deleted = await interaction.channel.bulkDelete(eligibleMessages, true);
      const skipped = messages.size - eligibleMessages.size;

      return interaction.editReply(
        `🧹 Successfully deleted **${deleted.size}** message(s).` +
          (skipped > 0
            ? `\n⚠️ Skipped **${skipped}** message(s) older than 14 days.`
            : ""),
      );
    } catch (error) {
      console.error("[PURGE] Failed:", error);
      return interaction.editReply(
        "❌ Failed to purge messages. Check my channel permissions and try again.",
      );
    }
  });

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

  console.log("[PURGE] Administrator-only handler registered.");
}

module.exports = {
  purgeCommand,
  registerPurgeCommand,
};
