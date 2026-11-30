require('dotenv').config();
const {
  Client,
  GatewayIntentBits,
  Partials,
  Collection,
  EmbedBuilder,
  PermissionFlagsBits,
  Events,
  REST,
  Routes,
  SlashCommandBuilder
} = require('discord.js');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMembers,      // needed for leave + member tracking
    GatewayIntentBits.MessageContent,    // only if you need message content
    GatewayIntentBits.GuildVoiceStates
  ],
  partials: [Partials.Channel, Partials.Message, Partials.User, Partials.GuildMember]
});

// Simple in-memory storage (use a database like SQLite/Mongo later)
const warnings = new Map(); // userId → array of { reason, moderator, date }
const lastActivity = new Map(); // userId → { type, content, channel, timestamp }

// ========== SLASH COMMANDS ==========
const commands = [
  new SlashCommandBuilder()
    .setName('warn')
    .setDescription('Warn a member')
    .addUserOption(o => o.setName('user').setDescription('User to warn').setRequired(true))
    .addStringOption(o => o.setName('reason').setDescription('Reason').setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),

  new SlashCommandBuilder()
    .setName('warnings')
    .setDescription('View warnings of a user')
    .addUserOption(o => o.setName('user').setDescription('User').setRequired(true)),

  new SlashCommandBuilder()
    .setName('last')
    .setDescription('See what a user last did')
    .addUserOption(o => o.setName('user').setDescription('User').setRequired(true)),

  new SlashCommandBuilder()
    .setName('rps')
    .setDescription('Play Rock Paper Scissors')
    .addStringOption(o =>
      o.setName('choice')
        .setDescription('Your choice')
        .setRequired(true)
        .addChoices(
          { name: 'Rock', value: 'rock' },
          { name: 'Paper', value: 'paper' },
          { name: 'Scissors', value: 'scissors' }
        )
    ),

  new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Check if the bot is alive')
];

// Register commands
const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

(async () => {
  try {
    console.log('Registering slash commands...');
    if (process.env.GUILD_ID) {
      // Instant registration for testing
      await rest.put(
        Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID),
        { body: commands }
      );
    } else {
      // Global (can take up to 1 hour)
      await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), { body: commands });
    }
    console.log('Commands registered!');
  } catch (err) {
    console.error(err);
  }
})();

// ========== EVENTS ==========
client.once(Events.ClientReady, c => {
  console.log(`Logged in as ${c.user.tag}`);
});

// Track last activity (messages)
client.on(Events.MessageCreate, message => {
  if (message.author.bot) return;
  lastActivity.set(message.author.id, {
    type: 'message',
    content: message.content.slice(0, 100),
    channel: message.channel.name,
    timestamp: Date.now()
  });
});

// Member left
client.on(Events.GuildMemberRemove, async member => {
  // Change this to your log channel ID
  const logChannel = member.guild.channels.cache.find(c => c.name === 'mod-logs' || c.name === 'logs');
  if (!logChannel) return;

  const embed = new EmbedBuilder()
    .setColor(0xff5555)
    .setTitle('Member Left')
    .setDescription(`**${member.user.tag}** left the server.`)
    .addFields(
      { name: 'User ID', value: member.id, inline: true },
      { name: 'Joined', value: member.joinedAt ? `<t:${Math.floor(member.joinedAt.getTime() / 1000)}:R>` : 'Unknown', inline: true }
    )
    .setThumbnail(member.user.displayAvatarURL())
    .setTimestamp();

  logChannel.send({ embeds: [embed] }).catch(() => {});
});

// ========== INTERACTIONS ==========
client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isChatInputCommand()) return;

  const { commandName } = interaction;

  // /ping
  if (commandName === 'ping') {
    return interaction.reply(`Pong! Latency: ${client.ws.ping}ms`);
  }

  // /warn
  if (commandName === 'warn') {
    const user = interaction.options.getUser('user');
    const reason = interaction.options.getString('reason');

    if (!warnings.has(user.id)) warnings.set(user.id, []);
    warnings.get(user.id).push({
      reason,
      moderator: interaction.user.tag,
      date: Date.now()
    });

    const embed = new EmbedBuilder()
      .setColor(0xffaa00)
      .setTitle('User Warned')
      .addFields(
        { name: 'User', value: `\( {user.tag} ( \){user.id})` },
        { name: 'Reason', value: reason },
        { name: 'Moderator', value: interaction.user.tag },
        { name: 'Total Warnings', value: String(warnings.get(user.id).length) }
      )
      .setTimestamp();

    await interaction.reply({ embeds: [embed] });

    // Optional: DM the user
    user.send(`You were warned in **${interaction.guild.name}**\nReason: ${reason}`).catch(() => {});
  }

  // /warnings
  if (commandName === 'warnings') {
    const user = interaction.options.getUser('user');
    const list = warnings.get(user.id) || [];

    if (list.length === 0) {
      return interaction.reply(`${user.tag} has no warnings.`);
    }

    const embed = new EmbedBuilder()
      .setColor(0xffaa00)
      .setTitle(`Warnings for ${user.tag}`)
      .setDescription(
        list.map((w, i) => `**${i + 1}.** ${w.reason}\n*by \( {w.moderator} — <t: \){Math.floor(w.date / 1000)}:R>*`).join('\n\n')
      );

    await interaction.reply({ embeds: [embed] });
  }

  // /last
  if (commandName === 'last') {
    const user = interaction.options.getUser('user');
    const activity = lastActivity.get(user.id);

    if (!activity) {
      return interaction.reply(`No recent activity recorded for ${user.tag}.`);
    }

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(`Last activity of ${user.tag}`)
      .addFields(
        { name: 'Type', value: activity.type },
        { name: 'Content', value: activity.content || 'N/A' },
        { name: 'Channel', value: `#${activity.channel}` },
        { name: 'When', value: `<t:${Math.floor(activity.timestamp / 1000)}:R>` }
      );

    await interaction.reply({ embeds: [embed] });
  }

  // /rps (simple game)
  if (commandName === 'rps') {
    const choice = interaction.options.getString('choice');
    const options = ['rock', 'paper', 'scissors'];
    const botChoice = options[Math.floor(Math.random() * 3)];

    let result;
    if (choice === botChoice) result = "It's a tie!";
    else if (
      (choice === 'rock' && botChoice === 'scissors') ||
      (choice === 'paper' && botChoice === 'rock') ||
      (choice === 'scissors' && botChoice === 'paper')
    ) result = 'You win!';
    else result = 'I win!';

    await interaction.reply(`You chose **\( {choice}**, I chose ** \){botChoice}**. ${result}`);
  }
});

client.login(process.env.DISCORD_TOKEN);
