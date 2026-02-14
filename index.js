// Dependências principais
const fs = require("fs");
const yaml = require("js-yaml");
const { google } = require("googleapis");
const winston = require("winston");
// ---- CONFIGURAÇÃO DO LOGGER ----
const logger = winston.createLogger({
  level: "info",
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.printf(({ timestamp, level, message }) => {
      return `[${timestamp}] [${level.toUpperCase()}] ${message}`;
    })
  ),
  transports: [
    new winston.transports.Console(),
    new winston.transports.File({ filename: "bot-error.log", level: "error" }),
    new winston.transports.File({ filename: "bot-combined.log", level: "info" }),
  ],
});
// Importação dinâmica para node-fetch (compatibilidade ESM)
const fetch = (...args) => import("node-fetch").then(({ default: f }) => f(...args));

// ---- CONFIGURAÇÃO & CARREGAMENTO DE DADOS ----

/**
 * Credenciais OAuth2 para a API do YouTube (do Google Cloud Console)
 * @type {object}
 */
let CLIENT_SECRET;
try {
  CLIENT_SECRET = require("./client_secret.json");
  if (!CLIENT_SECRET || !CLIENT_SECRET.installed) {
    logger.error(
      "Arquivo client_secret.json ausente ou inválido. Faça o download dele do Google Cloud Console e coloque-o no diretório do projeto."
    );
    process.exit(1);
  }
} catch (err) {
  logger.error(`Falha ao carregar client_secret.json: ${err.message}`);
  process.exit(1);
}

/**
 * Arquivo para persistir a lista de usuários que conversaram na transmissão
 * @type {string}
 */
const PARTICIPANTS_FILE = "participants.json";

/**
 * Carrega a configuração do bot e os comandos do arquivo YAML
 * @type {object}
 */
let botYml;
try {
  botYml = yaml.load(fs.readFileSync("bot.yml", "utf8"));
  if (!botYml) {
    logger.warning("bot.yml está ausente ou vazio.");
    process.exit(1);
  }
  if (!Array.isArray(botYml.commands)) {
    logger.error("bot.yml: seção 'commands' está ausente ou não é um array.");
    process.exit(1);
  }
  if (botYml.timedMessages && !Array.isArray(botYml.timedMessages)) {
    logger.error("bot.yml: 'timedMessages' deve ser um array se presente.");
    process.exit(1);
  }
  if (botYml.badWords && !Array.isArray(botYml.badWords)) {
    logger.error("bot.yml: 'badWords' deve ser um array se presente.");
    process.exit(1);
  }
  if (!botYml.discordWebhook) {
    logger.error("bot.yml: seção 'discordWebhook' está ausente.");
    process.exit(1);
  }
} catch (err) {
  logger.error(`Falha ao carregar bot.yml: ${err.message}`);
  process.exit(1);
}

/**
 * Objeto principal de configuração do bot
 * @type {{badWords: string[], discordWebhook: object|null, timedMessages: Array<{interval: number, message: string}>}}
 */
const config = {
  badWords: botYml.badWords || [],
  discordWebhook: botYml.discordWebhook || null,
  timedMessages: Array.isArray(botYml.timedMessages)
    ? botYml.timedMessages.map((tm) => ({
        interval: tm.interval,
        message: tm.message,
      }))
    : [],
};

/**
 * Mapeamento de comandos (trigger/alias em minúsculas -> objeto de comando)
 * @type {Object.<string, {response: string, description: string, aliases: string[]}>}
 */
const commands = {};
if (Array.isArray(botYml.commands)) {
  botYml.commands.forEach((cmd) => {
    if (cmd.trigger && cmd.response) {
      // Map main trigger
      commands[cmd.trigger.toLowerCase()] = {
        response: cmd.response,
        description: cmd.description || "",
        aliases: Array.isArray(cmd.aliases) ? cmd.aliases : [],
      };
      // Map aliases
      if (Array.isArray(cmd.aliases)) {
        cmd.aliases.forEach((alias) => {
          commands[alias.toLowerCase()] = {
            response: cmd.response,
            description: cmd.description || "",
            aliases: cmd.aliases,
          };
        });
      }
    }
  });
}

/**
 * Conjunto de usuários que conversaram na transmissão (para mensagens de boas-vindas)
 * @type {Set<string>}
 */
let participants = new Set();
try {
  if (fs.existsSync(PARTICIPANTS_FILE)) {
    participants = new Set(JSON.parse(fs.readFileSync(PARTICIPANTS_FILE)));
  }
} catch (err) {
  logger.warn(`Não foi possível carregar o arquivo de participantes: ${err.message}`);
}

/**
 * Persiste o conjunto atual de participantes no disco
 */
function saveParticipants() {
  try {
    fs.writeFileSync(PARTICIPANTS_FILE, JSON.stringify([...participants]));
  } catch (err) {
    logger.error(`Falha ao salvar participantes: ${err.message}`);
  }
}

/**
 * Escopos OAuth2 necessários para a API do YouTube
 * @type {string[]}
 */
const SCOPES = ["https://www.googleapis.com/auth/youtube.force-ssl"];

/**
 * Arquivo para persistir tokens OAuth2
 * @type {string}
 */
const TOKEN_PATH = "token.json";

// ---------- AUTENTICAÇÃO ----------

/**
 * Autoriza o bot com a API do YouTube usando OAuth2
 * Solicita um código ao usuário se nenhum token for salvo
 * @returns {Promise<object>} Authenticated OAuth2 client
 */
async function authorize() {
  const { client_secret, client_id, redirect_uris } = CLIENT_SECRET.installed;
  const oAuth2Client = new google.auth.OAuth2(
    client_id,
    client_secret,
    redirect_uris[0]
  );

  // Verifica se o token já foi salvo
  if (fs.existsSync(TOKEN_PATH)) {
    oAuth2Client.setCredentials(JSON.parse(fs.readFileSync(TOKEN_PATH)));
    return oAuth2Client;
  }

  // Se não, gera uma nova URL de autenticação
  const authUrl = oAuth2Client.generateAuthUrl({
    access_type: "offline",
    scope: SCOPES,
  });
  logger.info(`Autorize este aplicativo visitando: ${authUrl}`);

  // Depois de visitar, cole o código aqui
  const readline = require("readline").createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    readline.question("Digite o código daquela página: ", async (code) => {
      readline.close();
      const { tokens } = await oAuth2Client.getToken(code);
      oAuth2Client.setCredentials(tokens);
      fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokens));
      resolve(oAuth2Client);
      logger.info("Token OAuth2 salvo com sucesso.");
    });
  });
  logger.error(`Failed to get OAuth2 token: ${err.message}`);
}

// ---------- FUNÇÕES DE CHAT ----------

/**
 * Obtém a ID do chat ao vivo para a transmissão do YouTube ativa no momento
 * @param {object} auth - Authenticated OAuth2 client
 * @returns {Promise<string>} A ID do chat ao vivo
 */
async function getLiveChatId(auth) {
  const youtube = google.youtube({ version: "v3", auth });
  const res = await youtube.liveBroadcasts.list({
    part: "snippet,contentDetails,status",
    // broadcastStatus: "active",
    mine: true,
  });

  if (!res.data.items.length) {
    logger.error(
      "Nenhuma transmissão ao vivo ativa encontrada! Por favor, inicie uma transmissão ao vivo do YouTube e tente novamente."
    );
    process.exit(1);
  }

  //const active = res.data.items.find(
  //  (b) => b.status?.lifeCycleStatus === "live"
  //);
  const active = res.data.items.find(
    (b) => b.status?.lifeCycleStatus === "live" || b.status?.lifeCycleStatus === "upcoming"
  );
  if (!active) {
    logger.error(
      "Nenhuma transmissão ativa no momento! Certifique-se de que sua transmissão está ao vivo."
    );
    process.exit(1);
  }

  const liveChatId = active.snippet.liveChatId;
  logger.info(`ID do Chat ao Vivo: ${liveChatId}`);
  return liveChatId;
}

/**
 * Envia uma mensagem para o chat ao vivo do YouTube
 * @param {object} youtube - Cliente da API do YouTube
 * @param {string} liveChatId - ID do chat ao vivo
 * @param {string} text - Texto da mensagem
 * @returns {Promise<void>}
 */
async function sendMessage(youtube, liveChatId, text) {
  await youtube.liveChatMessages.insert({
    part: "snippet",
    requestBody: {
      snippet: {
        liveChatId,
        type: "textMessageEvent",
        textMessageDetails: { messageText: text },
      },
    },
  });
}

// ---------- WEBHOOK DO DISCORD ----------

/**
 * Envia uma mensagem para um canal do Discord via webhook
 * @param {string} user - Nome de usuário para exibir
 * @param {string|null} avatar - URL do avatar (opcional)
 * @param {string} message - Conteúdo da mensagem
 * @returns {Promise<void>}
 */
async function sendToDiscord(user, avatar, message) {
  if (
    !config.discordWebhook ||
    !config.discordWebhook.enable ||
    !config.discordWebhook.url
  )
    return;

  await fetch(config.discordWebhook.url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: user,
      avatar_url: avatar,
      content: message,
    }),
  });
}

// ---------- HELPERS ----------

/**
 * Formata o tempo de atividade da transmissão como uma string legível por humanos
 * @param {number} startTime - Timestamp quando a transmissão começou (ms)
 * @returns {string} String de tempo de atividade (por ex. "1h 23m 45s")
 */
function formatUptime(startTime) {
  const diff = Date.now() - startTime;
  const secs = Math.floor(diff / 1000) % 60;
  const mins = Math.floor(diff / 60000) % 60;
  const hours = Math.floor(diff / 3600000);
  return `${hours}h ${mins}m ${secs}s`;
}

// ---------- LOOP DO BOT ----------

/**
 * Loop principal do bot: ouve o chat, responde a comandos, filtra palavras e envia notificações do Discord
 * @param {object} auth - Authenticated OAuth2 client
 * @param {string} liveChatId - Live chat ID
 */
async function listenAndRespond(auth, liveChatId) {
  const youtube = google.youtube({ version: "v3", auth });
  let nextPageToken = null;
  let firstRun = true;
  const startTime = Date.now();

  // Configurar mensagens agendadas (mensagens automáticas em intervalos)
  config.timedMessages.forEach((tm) => {
    setInterval(() => {
      sendMessage(youtube, liveChatId, tm.message).catch(console.error);
    }, tm.interval);
  });

  /**
   * Pesquisa o chat ao vivo do YouTube para novas mensagens e as processa
   */
  /*async function pollChat() {
    try {
      const res = await youtube.liveChatMessages.list({
        liveChatId,
        part: "snippet,authorDetails",
        pageToken: nextPageToken || "",
      });

      if (!firstRun) {
        for (const item of res.data.items) {
          const user = item.authorDetails.displayName;
          const avatar = item.authorDetails.profileImageUrl;
          const message = item.snippet.displayMessage;
          logger.info(`${user}: ${message}`);

          // Envia todas as mensagens para o Discord
          await sendToDiscord(user, avatar, message);

          // Boas-vindas para quem chata pela primeira vez
          if (!participants.has(user)) {
            participants.add(user);
            saveParticipants();
            await sendMessage(
              youtube,
              liveChatId,
              `👋 Welcome @${user} to the stream, Thanks for joining!`
            );
          }

          // Filtro de palavras: verifica palavras banidas
          if (config.badWords.some((w) => message.toLowerCase().includes(w))) {
            await sendMessage(
              youtube,
              liveChatId,
              `@${user}, por favor evite linguagem imprópria!`
            );
            await sendToDiscord(
              "Bot",
              null,
              `@${user} usou uma palavra banida: "${message}"`
            );
            continue;
          }

          // Manipulador de comandos: responde aos comandos ou aliases reconhecidos
          const cmdObj = commands[message.toLowerCase()];
          if (cmdObj) {
            let reply = cmdObj.response
              .replace("{user}", user)
              .replace("{uptime}", formatUptime(startTime));
            // If command expects arguments, replace {args}
            if (reply.includes("{args}")) {
              // Extrai args (tudo após o comando)
              const parts = message.split(" ");
              const args = parts.slice(1).join(" ");
              reply = reply.replace("{args}", args);
            }
            await sendMessage(youtube, liveChatId, reply);
          }
        }
      }

      firstRun = false;
      nextPageToken = res.data.nextPageToken;
      // Usa o intervalo de polling sugerido pelo YouTube
      const interval = res.data.pollingIntervalMillis || 5000;
      setTimeout(pollChat, interval);
    } catch (err) {
      logger.error("Erro de polling:", err.message);
      // Se a cota foi excedida, espera mais antes de tentar novamente
      const backoff = err.message.includes("quota") ? 60000 : 10000;
      setTimeout(pollChat, backoff);
    }
  }*/
  async function pollChat() {
    try {
      const res = await youtube.liveChatMessages.list({
        liveChatId,
        part: "snippet,authorDetails",
        pageToken: nextPageToken || "",
      });

      if (!firstRun) {
        for (const item of res.data.items) {
          const user = item.authorDetails.displayName;
          const avatar = item.authorDetails.profileImageUrl;
          const message = item.snippet.displayMessage;
          const msgLower = message.toLowerCase(); // Facilita a comparação
          
          logger.info(`${user}: ${message}`);

          // 1. Envia tudo para o Discord
          await sendToDiscord(user, avatar, message);

          // 2. Boas-vindas
          if (!participants.has(user)) {
            participants.add(user);
            saveParticipants();
            await sendMessage(youtube, liveChatId, `👋 Bem-vindo(a) ${user}! Que bom ter você aqui.`);
          }

          // 3. Filtro de palavras banidas
          if (config.badWords.some((w) => msgLower.includes(w))) {
            await sendMessage(youtube, liveChatId, `${user}, por favor, mantenha o respeito no chat! 🙏`);
            continue;
          }

          // --- NOVO: RECONHECIMENTO DE INTENÇÕES (Frases Naturais) ---
          let intentFound = false;
          // Percorre as intenções configuradas no YAML
          for (const intent of config.intentRecognition) {
            if (intent.keywords.some((key) => msgLower.includes(key.toLowerCase()))) {
              let reply = intent.response.replace("{user}", user);
              
              await sendMessage(youtube, liveChatId, reply);
              
              // Se for oração, avisa no Discord em destaque
              if (intent.name === "oracao" && config.discord.notifyOrders) {
                //await sendToDiscord("🙏 PEDIDO DE ORAÇÃO", null, `**Usuário:** ${user}\n**Pedido:** ${message}`);
                logger.info(`Pedido de oração de ${user}: ${message}`);
              }
              
              intentFound = true;
              break; // Para no primeiro reconhecimento
            }
          }

          if (intentFound) continue; // Se já respondeu a intenção, pula para o próximo usuário

          // 4. Manipulador de Comandos (Ex: !pix, !site)
          const cmdObj = commands[msgLower];
          if (cmdObj) {
            let reply = cmdObj.response
              .replace("{user}", user)
              .replace("{uptime}", formatUptime(startTime));

            if (reply.includes("{args}")) {
              const parts = message.split(" ");
              const args = parts.slice(1).join(" ");
              reply = reply.replace("{args}", args);
            }
            await sendMessage(youtube, liveChatId, reply);
          }
        }
      }

      firstRun = false;
      nextPageToken = res.data.nextPageToken;
      const interval = res.data.pollingIntervalMillis || 5000;
      setTimeout(pollChat, interval);
    } catch (err) {
      logger.error("Erro de polling:", err.message);
      const backoff = err.message.includes("quota") ? 60000 : 10000;
      setTimeout(pollChat, backoff);
    }
  }

  pollChat();
}

// ---------- PRINCIPAL ----------

/**
 * Ponto de entrada: Autorizar, obter ID do chat ao vivo e iniciar o loop do bot
 */
(async () => {
  try {
    const auth = await authorize();
    const liveChatId = await getLiveChatId(auth);
    listenAndRespond(auth, liveChatId);
  } catch (err) {
    logger.error(`[FATAL] Erro não tratado: ${err.message}`);
    process.exit(1);
  }
})();
