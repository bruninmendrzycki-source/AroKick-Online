# AroKick Online

Jogo 2D de futebol com aro de chute, modo treino e multiplayer por salas.

Esta versão está pronta para deploy em serviços Node.js como **Render** e **Railway**.

## Arquivos principais

```text
server.js
package.json
render.yaml
railway.json
.env.example
public/
  index.html
  client.js
  styles.css
```

## Rodar localmente

Requisitos:

- Node.js 18 ou superior
- npm

Instale e rode:

```bash
npm install
npm start
```

Abra:

```text
http://localhost:3000
```

Teste de saúde do servidor:

```text
http://localhost:3000/healthz
```

## Deploy no Render

1. Suba esta pasta para um repositório no GitHub.
2. No Render, crie um **New Web Service**.
3. Conecte o repositório.
4. Use:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/healthz`
5. O arquivo `render.yaml` também está incluído para Blueprint.

O servidor já usa:

```js
process.env.PORT
```

Então ele funciona com a porta automática da hospedagem.

## Deploy no Railway

1. Suba esta pasta para um repositório no GitHub.
2. No Railway, crie um novo projeto a partir do GitHub.
3. Railway detecta o projeto Node.js.
4. O arquivo `railway.json` já define:
   - build com Nixpacks
   - start com `npm start`
   - healthcheck em `/healthz`

## Variáveis de ambiente

Normalmente não precisa configurar nada.

Opcional para testes locais:

```text
PORT=3000
NODE_ENV=production
```

Exemplo disponível em:

```text
.env.example
```

## Como jogar online

Depois do deploy, a plataforma vai gerar um link público.

Exemplo:

```text
https://seu-arokick-online.onrender.com
```

Envie esse link para os jogadores.

No jogo:

1. Clique em **MULTIPLAYER**.
2. Digite o nickname.
3. Clique em **CRIAR SALA**.
4. Compartilhe o código da sala.
5. Outros jogadores entram pelo mesmo link e usam o código.

## Observações

- O jogo usa WebSocket nativo, sem dependências externas.
- As salas ficam salvas na memória do servidor.
- Se o servidor reiniciar, as salas são apagadas.
- Para produção grande, no futuro será recomendado usar banco/Redis e múltiplas regiões.
- Esta versão é ideal para teste público, partidas pequenas e evolução do projeto.
