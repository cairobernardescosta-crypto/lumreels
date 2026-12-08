<p align="center">
  <a href="https://github.com/cairobernardescosta-crypto/lumreels"><img src="docs/img/readme/banner-en.jpg" alt="LumReels: escreva seu conteúdo, escolha um estilo e a IA cria uma cena em código para renderizar um vídeo vertical 9:16" width="100%"></a>
</p>

<p align="center"><b>Português (Brasil)</b> · <a href="README.en.md">English</a> · <a href="README.vi.md">Tiếng Việt</a></p>

<p align="center">
  <a href="https://github.com/cairobernardescosta-crypto/lumreels"><img alt="Ver estilos" src="https://img.shields.io/badge/ver_estilos-GitHub-ff4f6d?style=for-the-badge"></a>
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/licen%C3%A7a-MIT-a46bff?style=for-the-badge"></a>
  <img alt="Node 22+" src="https://img.shields.io/badge/node-22%2B-3c873a?style=for-the-badge&logo=node.js&logoColor=white">
  <img alt="Compatível com MCP" src="https://img.shields.io/badge/MCP-pronto-111?style=for-the-badge">
</p>

<p align="center">
  <b>LumReels</b> transforma um texto em um vídeo vertical 1080×1920, usando um entre mais de 100 estilos visuais — e novos estilos são adicionados toda semana.<br>
  Sem banco de vídeos e sem modelos de arrastar e soltar. A IA lê a descrição escrita do estilo e <b>programa uma nova cena em HTML/SVG/WebGL</b> para o seu conteúdo. Depois, renderiza um MP4 com música, efeitos sonoros e narração em inglês, vietnamita ou português brasileiro.
</p>

<p align="center">
  <img src="docs/img/readme/demo.webp" alt="Seis vídeos feitos com LumReels: buraco negro, materiais, pôster risográfico, deserto nacarado, jogo low-poly estilo PS1 e rastros de luz" width="100%">
  <br><sub>Buraco negro · Materiais · Pôster risográfico · Deserto nacarado · Jogo low-poly estilo PS1 · Rastros de luz</sub>
</p>

---

## O que ele faz

|  |  |
|---|---|
| 🎬 **Mais de 100 estilos** | Vídeos explicativos sem apresentador, anúncios e estilos mistos: shaders cósmicos, 3D low-poly, recortes de papel, pixel art 8-bit, risografia, interfaces de terminal e mais. Cada estilo é um arquivo de texto com paleta, fontes, layout e ritmo; não é um vídeo pronto. |
| ✍️ **A IA cria a cena** | Claude escreve uma cena nova para cada conteúdo, analisa quadros de prévia e corrige o que encontrar. O botão **Reescrever roteiro** adapta seu texto aos espaços do estilo. |
| 🔊 **Áudio incluído** | São 6 estilos musicais e cerca de 30 efeitos sonoros, sintetizados e sincronizados com o movimento. As vozes em inglês usam Kokoro, as vietnamitas usam VieNeu e as vozes em português brasileiro usam Edge TTS (online). A mixagem é normalizada em −14 LUFS. Você pode trocar música ou voz sem renderizar a imagem outra vez. |
| 🧩 **Vários estilos de uma vez** | Ative **Selecionar vários**, escolha até 12 estilos e digite o conteúdo uma vez: será criado um vídeo por estilo. Também disponível em `POST /api/jobs/batch`, `--template 009,045` e MCP `templateIds`. |
| 🤖 **Feito para agentes de IA** | Oferece servidor MCP, CLI e REST. Claude, Codex ou outro agente pode criar vídeos, enviar cenas, gerar prévias, renderizar, agendar e salvar o MP4 em uma pasta do Google Drive. |
| ⏱️ **De 3 segundos a 10 minutos** | Informe `90` ou `1:30`. Vídeos longos são divididos em cenas. Cada quadro é uma função determinística do tempo, para que a renderização seja reproduzível. |
| 🔤 **Tipografia legível** | São 25 famílias de fontes com suporte completo a acentos vietnamitas. Caracteres ausentes, texto que ultrapassa os limites e letras pequenas demais são sinalizados antes da renderização. |
| ✂️ **Edite seus próprios vídeos** (beta) | Envie um vídeo falando para a câmera e escolha um estilo de edição. O LumReels transcreve o áudio (Whisper large-v3, em vietnamita), permite que Claude corte pausas, tropeços e recomeços e adiciona legendas sincronizadas por palavra, zooms, reenquadramento vertical 9:16 que acompanha o rosto, música reduzida durante a fala e efeitos sonoros. A mixagem fica em −14 LUFS. Peça ajustes em linguagem simples, como “corte os 3 primeiros segundos” ou “use menos zooms”, sem analisar tudo outra vez. Configuração única: `node edit/setup.mjs` (Python 3.10–3.12, cerca de 6 GB com o modelo de fala). Acesse pela aba da interface, `node cli.mjs edit`, REST `/api/edits` ou MCP `edit_video`. |

## Biblioteca de estilos

<p align="center">
  <a href="https://github.com/cairobernardescosta-crypto/lumreels"><img src="docs/img/readme/mau.jpg" alt="Grade de estilos do LumReels" width="100%"></a>
  <br><sub>Todos os estilos foram renderizados com o próprio LumReels. Consulte o código e a biblioteca de estilos no <a href="https://github.com/cairobernardescosta-crypto/lumreels">repositório do GitHub</a>.</sub>
</p>

## Instalação

### Windows: baixe o ZIP e clique duas vezes

1. Baixe o [ZIP do projeto](https://github.com/cairobernardescosta-crypto/lumreels/archive/refs/heads/feat/pt-br-implementation.zip), extraia os arquivos e clique duas vezes em `install/windows/LumReels-Setup.cmd`.
2. O inicializador confere o SHA-256 fixado do instalador antes de executá-lo. Se o arquivo não corresponder, a execução é interrompida.
3. O instalador verifica e instala pelo `winget` o que estiver faltando: **Node 22+**, **ffmpeg**, **Google Chrome** e **Git** (itens já instalados são ignorados). Depois, baixa o LumReels para `%LOCALAPPDATA%\LumReels\app`, executa `npm ci`, cria um atalho **LumReels** na Área de Trabalho e no Menu Iniciar e abre o aplicativo.
4. Na primeira abertura, a tela **Verificação do sistema** aparece. Informe uma chave Anthropic ou entre no Claude Code e clique em **Criar meu primeiro vídeo**.

- Não é necessário ter acesso de administrador quando o pacote oferece instalação por usuário (`winget --scope user`); Node e Chrome podem solicitar essa permissão uma vez.
- O instalador usa a **tag de lançamento mais recente** (`v*`). Enquanto não houver uma tag, usa `main` e mostra um aviso. Instalações por tag ficam nessa versão; execute o instalador novamente para atualizar. O atualizador automático só opera na branch `main` do fork. Para fixar outra versão, use `-Ref v0.2.0` (tag, commit ou branch).
- É seguro executar novamente: uma instalação existente só é atualizada se o `origin` corresponder a este fork. Um clone de outro repositório é preservado, e o instalador para. Para apenas verificar, sem instalar: `LumReels-Setup.cmd -DryRun`.
- Log: `%LOCALAPPDATA%\LumReels\install.log`. Se o computador não tiver `winget`, instale **App Installer** pela Microsoft Store e tente novamente.
- Para desinstalar: `powershell -ExecutionPolicy Bypass -File "%LOCALAPPDATA%\LumReels\app\install\windows\uninstall.ps1"`. Os vídeos renderizados vão para `~/.lumreels/backup-…`; chaves e vozes em `~/.lumreels` são mantidas, a menos que você acrescente `-Purge`.

**Para quem mantém o projeto:** o instalador só encontra uma nova versão quando há uma tag `v*` no GitHub. Ao alterar `install.ps1`, atualize o commit e o SHA-256 fixados em `LumReels-Setup.cmd`; `installer-guard-check.mjs` verifica se o hash corresponde.

**Verificações do fork:** `npm run test:guards` verifica as regras de repositório confiável e branch do atualizador, a proteção do instalador, o suporte a vozes PT-BR e as regras de idioma dos prompts. A verificação do instalador é estática; a instalação do PowerShell precisa ser validada separadamente no Windows. Para lançar uma versão: atualize `version` em `package.json`, faça commit em `main` e depois execute
`git tag -a v0.2.0 -m "LumReels 0.2.0" && git push origin v0.2.0`. Use o formato `vX.Y.Z` (a ordenação por versão faz `v0.10.0) vir antes de `v0.9.0`).

### Instalação manual (macOS, Linux ou Windows)

Você precisa de **Node 22+**, **ffmpeg** e **Google Chrome**.

```bash
git clone https://github.com/cairobernardescosta-crypto/lumreels.git
cd lumreels
npm install      # copia three/gsap e 25 famílias de fontes
npm start        # abre http://127.0.0.1:4400
```

`npm start` verifica `origin/main` somente depois de confirmar que `origin` aponta para este fork. Alterações locais, commits próprios e branches de desenvolvimento bloqueiam a atualização automática. Se as dependências mudarem, o comando executa `npm ci`. Para ignorar a verificação, use `LUMREELS_SKIP_UPDATE=1`; para aceitar automaticamente, `LUMREELS_AUTO_UPDATE=1`.

Escolha um estilo, escreva o conteúdo, selecione duração, música e voz e clique em **Criar vídeo**. A interface web ainda está em vietnamita; a API, a CLI e as ferramentas MCP aceitam conteúdo em qualquer idioma.

<p align="center"><img src="docs/img/ui-luoi-mau.png" alt="Interface do LumReels: grade de estilos à esquerda; conteúdo, duração e áudio à direita" width="88%"></p>

**Qual IA escreve as cenas?** O LumReels usa a primeira opção disponível:

1. `api`: uma chave Anthropic (veja abaixo).
2. `claude`: Claude Code [instalado](https://claude.com/claude-code) e conectado (`claude auth login`).
3. `agent`: quando nenhuma das opções anteriores está disponível, o job aguarda um agente externo enviar a cena por MCP/REST e então renderiza.

Se a chave Anthropic estiver inválida ou revogada (erro 401/403) e o Claude Code estiver disponível, um job no modo *Auto* muda para Claude Code. Caso contrário, o job falha e informa como corrigir.

**Chave Anthropic.** No aplicativo, acesse **Verificação do sistema** → *Colar chave Anthropic* → **Salvar e verificar**. O aplicativo chama `GET /v1/models`, que não consome tokens, e informa se a chave funciona. A chave fica em `~/.lumreels/credentials.json` (use `LUMREELS_HOME` para mudar a pasta), com leitura restrita à sua conta (Windows: `icacls`; macOS/Linux: `chmod 600`). Ela não é gravada no `.env` do repositório e não aparece nos logs; a interface mostra somente os últimos quatro caracteres. Se houver várias fontes, o LumReels usa esta ordem:

1. chave informada no aplicativo (`~/.lumreels/credentials.json`);
2. variável de ambiente do processo `ANTHROPIC_API_KEY`;
3. `ANTHROPIC_API_KEY` no arquivo `.env` da pasta LumReels.

**Remover chave do aplicativo** faz o LumReels voltar à opção 2 ou 3, se estiverem configuradas. Alterar a chave no aplicativo tem efeito imediato, sem reiniciar.

**Verificação do sistema** (`GET /api/doctor`) lista Node, ffmpeg, Chrome, espaço livre, uma IA para escrever cenas (obrigatória) e chave de API, Claude Code, vozes, Git e Ollama (opcionais), com orientações para corrigir cada item. Ela abre automaticamente na primeira execução quando falta algo obrigatório. Quando tudo está configurado e ainda não há vídeos, aparece o cartão **Criar meu primeiro vídeo** (estilo 009, vertical 9:16, 10 segundos e texto de exemplo), que inicia com um clique.

**Narração** é opcional. Música e efeitos sonoros não exigem instalação adicional.

```bash
pip install kokoro soundfile   # vozes em inglês, processadas localmente
pip install vieneu             # vozes em vietnamita, processadas localmente
pip install edge-tts            # vozes online, incluindo PT-BR
```

## Conecte um agente de IA

```jsonc
// claude_desktop_config.json, .mcp.json ou configuração de qualquer cliente MCP
{
  "mcpServers": {
    "lumreels": { "command": "node", "args": ["/caminho/para/lumreels/mcp/server.mjs"] }
  }
}
```

As ferramentas incluem `list_templates`, `rewrite_script`, `create_video`, `submit_scene`, `preview_job`, `render_job` e `set_audio`. Você pode pedir, por exemplo: *“Todos os dias às 7h, pegue as notícias mais recentes, crie um vídeo de 30 segundos no estilo 009 e salve no meu Drive.”*

```bash
node cli.mjs make --template 009 --content roteiro.txt --duration 30 --at 2026-12-01T07:00
node cli.mjs make --template 009 --content roteiro.txt --ratio 16:9   # 9:16 (padrão) · 16:9 · 4:3 · 3:4
```

## Como funciona

```
conteúdo + estilo ──► PROMPT (orientações do estilo + regras para criar cenas)
                        │
                        ▼
             IA escreve scene/index.html ──► prévia de 16 quadros + checagem de fontes ──► IA corrige
                        │
                        ▼
 HyperFrames (Chrome sem interface) renderiza 1080×1920 a 30 fps ──► mixa música · efeitos · voz ──► out.mp4
```

Cada cena é uma página HTML que declara `VideoScene.define({ duration, render(t) })`. Cada quadro é uma função pura de `t`, permitindo renderização precisa de DOM, SVG, Canvas, shaders WebGL e Three.js.

## Documentação

| | |
|---|---|
| [docs/CHI-TIET.md](docs/CHI-TIET.md) | Opções de `.env`, ciclo dos jobs, referência completa de CLI/REST/MCP, pastas, áudio e **como adicionar um estilo** |
| [docs/HUONG-DAN-KET-NOI-AGENT.md](docs/HUONG-DAN-KET-NOI-AGENT.md) | Conexão com Claude, ChatGPT/Codex, agendamento e exportação para Google Drive |
| [engine/AUTHORING.md](engine/AUTHORING.md) | Regras para a IA (ou você) escrever cenas |
| [templates/GUIDANCE-SPEC.md](templates/GUIDANCE-SPEC.md) | Formato de 12 seções para descrever um estilo |

## Licença

[MIT](LICENSE). A renderização usa [HyperFrames](https://www.npmjs.com/package/hyperframes) (Apache-2.0); as fontes seguem OFL; a síntese de voz em inglês usa [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) (Apache-2.0). O repositório não inclui vídeos de referência. Cada estilo é apenas uma descrição escrita, e os textos exibidos no vídeo vêm do seu conteúdo. Licenças de terceiros: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

<p align="center"><sub>Fork mantido pela comunidade</sub></p>
