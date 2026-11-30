const { Events } = require("discord.js");

const GUIDELINES_CHANNEL_ID = "1576543054070943829";

const RULES_MARKER = "# 🌊 THE LAGOON";
const VERIFY_MARKER = "🌊 READY TO UNLOCK FULL ACCESS?";

const RULES_MESSAGE = [
  "# 🌊 THE LAGOON",
  "",
  "**COMMUNITY GUIDELINES  ·  18+ ONLY**",
  "",
  "*A sanctuary beneath the surface. Built on trust, respect, privacy, and consent.*",
  "",
  "━━━━━━━━━━━━━━━━━━━━━━━━━━━━",
  "",
  "**I. THE FOUNDATION**",
  "",
  "**01 — CONSENT IS EVERYTHING**",
  "Respect every boundary. Never pressure, manipulate, or guilt anyone into sharing pictures, videos, DMs, or participating in anything. No means no. Consent can be withdrawn at any time.",
  "",
  "**02 — CONTENT WITH PERMISSION**",
  "Share only your own content or material you have explicit permission to distribute. Leaks, stolen content, and non-consensual sharing are strictly prohibited.",
  "",
  "**03 — ZERO TOLERANCE**",
  "No minors, exploitation, non-consensual material, bestiality, gore, or illegal content. Serious violations result in an immediate permanent ban and may be reported to Discord.",
  "",
  "**04 — EVERY BODY BELONGS**",
  "All shapes, sizes, and colors are welcome. Body-shaming, discrimination, slurs, harassment, and personal attacks have no place here.",
  "",
  "━━━━━━━━━━━━━━━━━━━━━━━━━━━━",
  "",
  "**II. RESPECT THE WATERS**",
  "",
  "**05 — KNOW YOUR CHANNELS**",
  "Read channel descriptions before posting. Keep content in its designated space. NSFW material belongs only in approved NSFW channels.",
  "",
  "**06 — NO UNAPPROVED PROMOTION**",
  "No selling, paid promotions, recruiting, premium links, or advertising without moderator approval.",
  "",
  "**07 — PROTECT THE PRIVACY**",
  "No screenshots, reposting, redistribution, or doxxing. What members share here must remain protected. Respect the trust placed in this community.",
  "",
  "**08 — RESPECT THE CREW**",
  "Follow moderator instructions. Three warnings may result in a ban. Severe violations may skip warnings. Report uncomfortable situations through modmail; reports are handled discreetly.",
  "",
  "━━━━━━━━━━━━━━━━━━━━━━━━━━━━",
  "",
  "**THE LAGOON IS BUILT ON TRUST.**",
  "*Respect the tide. Protect the community.*",
  "",
  "**ENJOY THE WATERS. 🌊🐚**",
].join("\n");

const VERIFY_MESSAGE = [
  VERIFY_MARKER,
  "",
  "**YOUR NEXT STEP · MEMBERSHIP ACCESS**",
  "",
  "*You've reached the shore. Now it's time to unlock the Lagoon.*",
  "",
  "Welcome! Complete the verification process to access the rest of our community.",
  "",
  "━━━━━━━━━━━━━━━━━━━━━━━━━━━━",
  "",
  "**01 — OPEN YOUR TICKET**",
  "Head over to <#1576543054070943831> and create a private verification ticket.",
  "",
  "**02 — FOLLOW THE PROCESS**",
  "Our moderation team will guide you through the required age-verification steps. Please follow their instructions carefully.",
  "",
  "**03 — UNLOCK YOUR ACCESS**",
  "Once your verification is approved, you'll receive your **Verified** role and gain access to the rest of the Lagoon.",
  "",
  "━━━━━━━━━━━━━━━━━━━━━━━━━━━━",
  "",
  "**🔒 YOUR PRIVACY MATTERS**",
  "Submit identification materials only through your designated private verification ticket. Never post personal documents or sensitive information in public channels or share them with unauthorized members.",
  "",
  "**THANK YOU FOR KEEPING THE LAGOON SAFE.**",
  "",
  "*We look forward to seeing you inside.* 🐚✨",
].join("\n");

async function publishLagoonGuidelines(client) {
  const channel = await client.channels.fetch(GUIDELINES_CHANNEL_ID);

  if (!channel?.isTextBased?.() || !channel.messages || !channel.send) {
    throw new Error("Guidelines channel is unavailable or is not a text channel.");
  }

  const recentMessages = await channel.messages.fetch({ limit: 100 });

  const hasBotMessage = (marker) =>
    recentMessages.some(
      (message) =>
        message.author?.id === client.user.id &&
        message.content?.startsWith(marker),
    );

  let published = false;

  if (!hasBotMessage(RULES_MARKER)) {
    await channel.send({
      content: RULES_MESSAGE,
      allowedMentions: { parse: [] },
    });
    console.log("[LAGOON-GUIDELINES] Rules published.");
    published = true;
  } else {
    console.log("[LAGOON-GUIDELINES] Rules already exist.");
  }

  if (!hasBotMessage(VERIFY_MARKER)) {
    await channel.send({
      content: VERIFY_MESSAGE,
      allowedMentions: { parse: [] },
    });
    console.log("[LAGOON-GUIDELINES] Verification announcement published.");
    published = true;
  } else {
    console.log("[LAGOON-GUIDELINES] Verification announcement already exists.");
  }

  return published;
}

function registerLagoonGuidelines(client) {
  if (client._lagoonGuidelinesRegistered) return;
  client._lagoonGuidelinesRegistered = true;

  client.once(Events.ClientReady, async () => {
    try {
      await publishLagoonGuidelines(client);
    } catch (err) {
      console.error("[LAGOON-GUIDELINES] Failed:", err);
    }
  });
}

module.exports = {
  registerLagoonGuidelines,
  publishLagoonGuidelines,
};
