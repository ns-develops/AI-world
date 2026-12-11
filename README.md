# 🌍 AI-World

En liten virtuell värld i three.js där sex agenter producerar AI-genererade YouTube-serier för barn och vuxna.
Du ser dem gå mellan sina stationer, prata och lämna över jobb till varandra.

```
Research ──► Script ──► Video ──► Quality Control ──► CEO (du) ──► YouTube Publisher
               ▲                        │                 │
               └──── QC-anmärkningar ───┘                 │
               ▲                                          │
               └────────────── Begär ändringar ───────────┘
```

| Agent | Gör | Fas 1 (nu) | Fas 2 |
|---|---|---|---|
| Research | Hittar ämne och fakta med källor | Claude API (valfri webbsökning) / mock | – |
| Script | Skriver manus + bildbeskrivningar | Claude API / mock | – |
| Video | Klipp, ljud och undertexter | Storyboard, timing, `subtitles.srt`, voiceover-manus | ElevenLabs-röst, Pexels-klipp, FFmpeg-rendering |
| Quality Control | Fakta, ljud, bild, upphovsrätt | Lokala kontroller + Claude faktagranskning | Ljudnivå/bildkvalitet på riktig fil |
| CEO – du | Godkänner eller begär ändringar | Förhandsvisning med webbläsarens röst | Riktig video i spelaren |
| Publisher | Publicerar efter godkännande | Skapar `youtube-metadata.json` (privat, Made for Kids för barn) | YouTube Data API-uppladdning |

### Jarvis – AI-assistenten

Utöver produktionsagenterna finns **Jarvis**, en rosa ljuspunkt på sidan (bara i Live-läget med åtkomstkod).
Trycker man på den öppnas en större, levande ljuskälla som pratar engelska och ger en kort genomgång:

- börjar med *"Good Morning Sunshine!"*
- läser kanalens senaste statistik från YouTube: prenumeranter, totala visningar och visningar per klipp
- räknar själv ut en uppskattad intäkt utifrån visningarna (`JARVIS_RPM_LOW` / `JARVIS_RPM_HIGH`)
- berättar att det ännu inte finns statistik för Commercial Content Creator-teamet

Sammanfattningen skrivs av Claude och läses upp med ElevenLabs (`JARVIS_VOICE_ID`, annars första engelska rösten).

## Kom igång

```bash
cd ~/Desktop/AI-World
npm install
# skapa en .env i projektroten och lägg in din ANTHROPIC_API_KEY, sätt MOCK_MODE=false
npm run dev
```

Öppna **http://localhost:5173**. Servern kör på port 8787.

- Utan nyckel (eller med `MOCK_MODE=true`) kör allt i mock-läge – bra för att testa världen gratis.
- Med nyckel och `MOCK_MODE=false` skriver Claude riktig research, manus och faktagranskning.
- `RESEARCH_WEB_SEARCH=true` låter Research Agent söka på webben (kostar lite mer per avsnitt).

## Användning

1. Fyll i serie, målgrupp (barn/vuxna), format och ev. ämne → **Starta produktion**.
2. Titta på agenterna. Klicka på en agent för att filtrera chatten till den.
3. När kronan blinkar: klicka **👑 väntar på dig**, spela upp förhandsvisningen, läs QC-rapporten.
4. **Godkänn & publicera** eller **Begär ändringar** (din feedback går till Script Agent).

Alla filer per avsnitt hamnar i `output/<jobb-id>/`.

## Struktur

```
server/              Node-backend utan beroenden
  index.mjs          HTTP + Server-Sent Events
  orchestrator.mjs   Flödet mellan agenterna
  claude.mjs         Claude API-anrop
  agents/            research, script, video, qc, publisher
src/                 three.js-världen (Vite + TypeScript)
  world.ts           Ön, stationerna, agentfigurerna, animationer
  ui.ts              Panelen, agentchatten och CEO-vyn
```

## Säkerhet & YouTube-regler som redan är inbyggda

- Barnvideor markeras `selfDeclaredMadeForKids: true` (krävs enligt COPPA/YouTube).
- AI-innehåll märks `containsSyntheticMedia: true`.
- Du väljer **privat** eller **offentlig** när du godkänner ett avsnitt (privat är förvalt). Inget laddas upp utan ditt godkännande.
- QC stoppar kända varumärken/karaktärer och olämpliga ord för barn.
- `.env` ligger i `.gitignore` – checka aldrig in API-nycklar.

## Nästa steg (fas 2)

1. **Röst**: ElevenLabs text-to-speech per scen → `voice.mp3`.
2. **Bild**: Pexels-sökning på bildbeskrivningen (vuxna) / AI-illustrationer (barn).
3. **Rendering**: FFmpeg sätter ihop klipp + röst + bränner in `subtitles.srt` → `video.mp4`.
4. **Publicering**: Google OAuth + `videos.insert` + `captions.insert`.

## Demoläge och Vercel

Om backend-servern inte svarar (t.ex. på Vercel) startar appen automatiskt i **demoläge**:
hela agentflödet körs i webbläsaren med simulerad data. Inga API-nycklar behövs och
ingen kan förbruka krediter via den publika länken. Lokalt kan du tvinga demoläge med `?demo` i adressen.

**Deploya på Vercel**
1. Pusha projektet till GitHub (kontrollera att `.env` inte följer med – den ligger i `.gitignore`).
2. Vercel → *Add New Project* → välj repot. Vercel känner igen Vite: build `npm run build`, output `dist`.
3. Lägg **inte** in några API-nycklar i Vercel.
