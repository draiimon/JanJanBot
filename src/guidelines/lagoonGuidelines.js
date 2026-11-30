const { Events } = require("discord.js");

const GUIDELINES_CHANNEL_ID = "1576543054070943829";
const RULES_MARKER = "**🌊 LAGOON — SERVER RULES**";

const RULES_MESSAGE = [
  RULES_MARKER,
  "",
  "**18+ server only. No exceptions.** Verify with a mod to unlock NSFW channels. If you can't prove your age, you don't belong here.",
  "",
  "━━━━━━━━━━━━━━━━━━━━━━━━━━━━",
  "",
  "**1. Consent is non-negotiable.**",
  "No means no. Do not pressure, beg, or guilt anyone for pics, vids, DMs, or sessions. Ask once, accept the answer. Anyone can withdraw consent anytime.",
  "",
  "**2. Own content only.**",
  "Post photos and videos of yourself, or content you have documented permission to share. Leaks, stolen content, or posting someone else without their consent = instant ban.",
  "",
  "**3. Zero-tolerance content.**",
  "Anything involving minors, non-consent, bestiality, gore, or illegal material = permanent ban and report to Discord. No appeals, no \"it was a joke.\"",
  "",
  "**4. Respect every body.**",
  "All shapes, sizes, and colors welcome here. Body-shaming, harassment, slurs, or personal attacks = warning, then ban.",
  "",
  "**5. Right channel, right content.**",
  "Read channel topics before posting. Keep NSFW content in NSFW channels only.",
  "",
  "**6. No selling or spam.**",
  "No premium links, paid promos, server recruiting, or advertising without mod approval.",
  "",
  "**7. What happens in the Lagoon stays in the Lagoon.**",
  "No screenshots, no reposting, no doxxing. Members share their bodies here on trust. Break that trust and you're gone.",
  "",
  "**8. Mod decisions are final.**",
  "Three warnings = ban. Severe violations skip warnings. Use modmail to report anything uncomfortable. Reports stay anonymous.",
  "",
  "━━━━━━━━━━━━━━━━━━━━━━━━━━━━",
  "",
  "**Enjoy the waters. 🌊**",
].join("\n");

async function publishLagoonGuidelines(client) {
  const channel = await client.channels.fetch(GUIDELINES_CHANNEL_ID);

  if (!channel?.isTextBased?.() || !channel.messages || !channel.send) {
    throw new Error("Guidelines channel is unavailable or is not a text channel.");
  }

  // Check recent messages first to prevent duplicate posts after restarts.
  const recentMessages = await channel.messages.fetch({ limit: 100 });

  const alreadyPosted = recentMessages.some(
    (message) =>
      message.author?.id === client.user.id &&
      message.content?.includes(RULES_MARKER),
  );

  if (alreadyPosted) {
    console.log("[LAGOON-GUIDELINES] Existing rules message found. Skipping.");
    return false;
  }

  await channel.send({
    content: RULES_MESSAGE,
    allowedMentions: { parse: [] },
  });

  console.log("[LAGOON-GUIDELINES] Rules successfully published.");
  return true;
}

function registerLagoonGuidelines(client) {
  if (client._lagoonGuidelinesRegistered) return;
  client._lagoonGuidelinesRegistered = true;

  client.once(Events.ClientReady, async () => {
    try {
      await publishLagoonGuidelines(client);
    } catch (err) {
      console.error("[LAGOON-GUIDELINES] Failed:", err.message);
    }
  });
}

module.exports = {
  registerLagoonGuidelines,
  publishLagoonGuidelines,
};
