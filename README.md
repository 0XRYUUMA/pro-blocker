# Pro Blocker — MV3 Engine

Bloqueador de anúncios, rastreadores e telemetria em **Manifest V3** para **Chrome e Vivaldi**, com interface **Google Material 3 Dark**, foco em leveza nativa (`declarativeNetRequest`) e zero telemetria externa.

## Recursos Principais (v0.8)

- **Motor Declarativo MV3 com Orçamento Adaptativo:** compila EasyList, EasyPrivacy, EasyList PT-BR, uBlock Filters e uBlock Quick Fixes com validador RE2 de 2 KB, priorização por impacto (`allow`, `$important`, `||domínio^`, `third-party`) e alocação adaptativa no pool estático do Chromium.
- **Modo Twitch (Anti-Anúncios SSAI):** interceptação HLS no Worker com estratégias multiplataforma (`embed`, `popout`, `frontpage`, `ios`, `android`), realinhamento contínuo de `#EXT-X-MEDIA-SEQUENCE` via `#EXT-X-PROGRAM-DATE-TIME` na saída de comerciais e badge animada.
- **Modo YouTube:** oculta slots patrocinados, banners e diálogos anti-adblock sem interferir no player.
- **Escudo de Privacidade (VPN-Lite):**
  - Proteção contra vazamento de IP via **WebRTC** (`disable_non_proxied_udp`);
  - **HTTPS-First** automático (`upgradeScheme` com exceção para `localhost` e rede local);
  - **Global Privacy Control (`Sec-GPC: 1`)**, `DNT: 1`, desativação de `<a ping>` e bloqueio de Privacy Sandbox;
  - **Telemetria & Gravação de Tela** (`ruleset_telemetry`) e **Banners de Cookies / LGPD** (`ruleset_cookies`);
  - **Anti-Fingerprinting cirúrgico** (`Battery Status API` e `enumerateDevices` pré-permissão, inativo no perfil Leve).
- **Perfis Inteligentes por Tipo de Site (`Leve | Padrão | Máximo`):** bancos, portais `.gov.br`, pagamentos e ferramentas de trabalho rodam automaticamente em modo **Leve** (só DNR) para zero falsos positivos.
- **Diagnóstico "Quebrou?" em 1 clique:** isola camadas (*Scriptlets*, *Cosméticos*, *Rede*) e mostra os domínios bloqueados na aba atual com exceção cirúrgica (`@@||domínio^`).
- **Limpeza de Links:** remove `utm_*`, `fbclid`, `gclid`, `?si=` (YouTube/Spotify), `?igsh=` (Instagram) e `?s=`/`?t=` (X) na navegação, no menu de contexto (**Copiar link limpo**) e ao copiar URLs compartilhadas.
- **Seletor Interativo de Elementos & Zapper:** overlay Top Layer (`popover="manual"`) com destaque ao vivo sob o cursor, navegação `↑ Pai` / `↓ Filho`, pré-visualização, destravamento automático de rolagem e `Desfazer (Ctrl+Z)`.

## Como compilar e testar localmente

```bash
npm install
npm run typecheck
npm test
npm run fetch:lists
npm run compile:lists
```

Para instalar no navegador:
1. Abra `chrome://extensions` ou `vivaldi://extensions`.
2. Ative o **Modo do desenvolvedor**.
3. Clique em **Carregar sem compactação** e selecione a pasta `packages/extension`.

## Atualização Automática (GitHub Actions)

O workflow [.github/workflows/update-lists.yml](.github/workflows/update-lists.yml) roda automaticamente toda segunda-feira (ou sob demanda em **Actions → Run workflow**):
1. Executa `npm run typecheck` e `npm test` (incluindo validação RE2);
2. Baixa e recompila as listas de filtros MV3;
3. Roda o smoke test E2E no Chromium com **Playwright** (`e2e/extension.spec.mjs`);
4. Gera e publica `pro-blocker-extension.zip` como artefato pronto para uso;
5. Commita automaticamente os rulesets atualizados quando houver mudanças.
