
# Bot de Chat ao Vivo do YouTube
> Um bot Node.js para YouTube Live que responde a comandos de chat, filtra palavras ofensivas, envia mensagens automatizadas ~~e retransmite o chat para Discord~~.
>Voltado para Igrejas

---

## 🌟 Features

- Responde a comandos de chat personalizados (configurável)
- Envia mensagens automatizadas agendadas ao chat
- Moderação básica: filtra e avisa sobre palavras proibidas
- Recebe usuários que chatam pela primeira vez
- Retransmite todas as mensagens de chat para um canal Discord via webhook
- Configuração fácil em YAML (nenhuma mudança de código necessária)

---

## 🚀 Quick Start

### 1. Clone o repositório
```sh
git clone https://github.com/nexoslabs/bot-youtube-template.git
cd bot-youtube-template
```

### 2. Instale as dependências
```sh
npm install
```

### 3. Configure as credenciais do Google
- Vá para [Google Cloud Console](https://console.cloud.google.com)
- Ative a **YouTube Data API v3**
- Crie credenciais OAuth 2.0 (aplicativo de desktop)
- Baixe o arquivo `client_secret.json` e coloque-o na raiz do projeto

### 4. Configure o bot
Edite `bot.yml` para personalizar comandos, moderação, mensagens agendadas e webhook do Discord.

### 5. Autentique-se no Google (apenas na primeira execução)
```sh
node index.js
# Siga o link e cole o código conforme solicitado
```

### 6. Inicie o bot
```sh
node index.js
```

---

## 🛠 Usage

- O bot entrará automaticamente em sua transmissão ao vivo do YouTube ativa (deve estar rodando no seu canal)
- Ele postará mensagens agendadas, responderá aos comandos de chat e retransmitirá todo o chat para Discord
- Para adicionar ou alterar comandos, edite `bot.yml` e reinicie o bot
- Para moderar novas palavras, adicione-as a `badWords` em `bot.yml`

---
<!--
## 🔗 Useful Links

[![Google Cloud](https://img.shields.io/badge/Google-Cloud-blue?style=for-the-badge&logo=google-chrome)](https://console.cloud.google.com)
[![GitHub Repo](https://img.shields.io/badge/GitHub-Repo-green?style=for-the-badge&logo=github)](https://github.com/nexoslabs/bot-youtube-template)
[![YouTube Video](https://img.shields.io/badge/YouTube-Video-red?style=for-the-badge&logo=youtube)](https://www.youtube.com/@nexoscreator)
[![Documentation](https://img.shields.io/badge/Documentation-Read%20Now-blue?style=for-the-badge&logo=readthedocs)](https://nexoscreation.tech/docs/)

---
-->
## 📄 License

Este projeto está licenciado sob a **Licença MIT**. Veja o arquivo [LICENSE](LICENSE) para detalhes.

---

## 🎓 Créditos

Este projeto é baseado no template original da [nexoslabs](https://github.com/nexoslabs):
- **Repositório Original**: [bot-youtube-template](https://github.com/nexoslabs/bot-youtube-template)

Um agradecimento especial à equipe da @nexoslabs por criar e manter este excelente template.