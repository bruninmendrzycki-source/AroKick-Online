# Deploy rápido: Render ou Railway

## Checklist antes de subir

- `package.json` existe.
- `server.js` usa `process.env.PORT`.
- `npm start` inicia o servidor.
- `/healthz` responde com JSON.
- `public/` contém os arquivos do jogo.

## Render

Configuração manual:

```text
Build Command: npm install
Start Command: npm start
Health Check Path: /healthz
```

Também existe `render.yaml`, caso prefira criar via Blueprint.

## Railway

Configuração manual:

```text
Start Command: npm start
Healthcheck Path: /healthz
```

Também existe `railway.json`.

## Importante

Não use porta fixa obrigatória. O servidor já está assim:

```js
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
```

Isso permite que Render/Railway escolham a porta automaticamente.
