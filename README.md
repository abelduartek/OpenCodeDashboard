# Dashboard de Uso — Assistente IA (opencode)

Dashboard estático (HTML/CSS/JS, sem build) que lê a base local do
[opencode](https://opencode.ai) (`opencode.db`) e gera visualizações de uso:
sessões, tokens, erros, modelos, agentes e projetos.

## Como funciona

Tudo roda **no navegador** — não precisa Python, servidor nem instalar nada.
O SQLite é lido direto do arquivo `opencode.db` usando SQLite compilado para
WASM ([sql.js](https://github.com/sql-js/sql.js), em `lib/`). O processamento
(sessões, mensagens, tools, agregações) acontece em `lib/db.js`, tudo local —
o arquivo do banco nunca sai da sua máquina.

Na **primeira vez** que você abre `index.html`, `sessions.html` ou
`session.html`, aparece uma tela pedindo pra selecionar o arquivo
`opencode.db`. Depois disso o navegador guarda o acesso a esse arquivo
(File System Access API) e não pergunta de novo — só volta a pedir se o
navegador revogar a permissão (nesse caso mostra uma tela leve de "Continuar",
sem precisar reescolher o arquivo) ou se não houver suporte à API (Firefox/
Safari — nesses casos é preciso reselecionar o arquivo a cada visita, é uma
limitação do navegador, não do dashboard).

Tem um link **"Trocar banco"** no menu superior pra esquecer o arquivo salvo
e escolher outro.

Se o arquivo tiver mais de **~1,5 GB**, aparece um aviso de **"Banco muito
grande"** antes de carregar: o dashboard lê o arquivo inteiro na memória do
navegador e, acima de ~2 GB, a leitura pode falhar ou travar a aba. Dá pra
**tentar mesmo assim** ou **voltar** e escolher outro arquivo. A solução
definitiva é limpar sessões antigas do banco (e rodar `VACUUM`) pra reduzir
o tamanho.

## Uso

Só abrir `index.html` no navegador (Chrome ou Edge para acesso persistente)
e selecionar o `opencode.db` quando pedido.

O arquivo normalmente fica em:

```
%USERPROFILE%\.local\share\opencode\opencode.db
```

ou seja, no Explorer: `C:\Users\SEU_USUÁRIO\.local\share\opencode\opencode.db`
(pasta oculta — cole o caminho direto na barra de endereço do Explorer, ou
ative "mostrar itens ocultos").

## Exportar e analisar uma sessão

Na página de uma sessão tem o botão **Exportar JSON**: baixa um arquivo com a
sessão, os subagentes que rodaram dentro dela e todas as mensagens (mesmo
conteúdo já truncado que o dashboard mostra).

A aba **Análise de Sessão** (`analysis.html`) importa esse JSON (arrastando o
arquivo, selecionando ou colando o conteúdo) e renderiza a sessão igual à
página normal — indicadores, filtro por modelo e chat completo — **sem precisar
do `opencode.db`**. Serve pra mandar uma sessão pra outra pessoa (ou pro
Arquiteto de IA) olhar e validar os dados sem dar acesso à sua base local.

Formato do arquivo (`schema: dashboard-uso-ia/session-export`, `version: 1`):

```json
{
  "schema": "dashboard-uso-ia/session-export",
  "version": 1,
  "exportedAt": 1720000000000,
  "session":  { "id": "ses_…", "title": "…", "childIds": ["ses_…"] },
  "children": [ { "id": "ses_…", "parentId": "ses_…" } ],
  "chats":    { "ses_…": [ { "role": "user", "parts": [] } ] }
}
```

## Compartilhar com colaboradores

Como não depende de Python nem de caminho fixo, dá pra copiar a pasta inteira
pra qualquer colaborador — cada um abre e escolhe o próprio `opencode.db`
local.

## Arquivos

- `index.html` — visão geral (KPIs, gráficos por dia/modelo/agente/projeto).
- `sessions.html` — lista de sessões com busca e expansão de subagentes.
- `session.html` — detalhe de uma sessão (chat completo) + exportação em JSON.
- `analysis.html` — importa o JSON exportado e renderiza a sessão sem o banco.
- `app.js` — funções compartilhadas de agregação, renderização (UI), render do detalhe da sessão e export/import do JSON.
- `lib/db.js` — leitura do `opencode.db` via SQLite/WASM + tela de seleção do banco + aviso de banco grande (> ~1,5 GB).
- `lib/sql-wasm.js` — SQLite compilado para WASM (sql.js), vendorizado.
- `lib/sql-wasm-data.js` — o `.wasm` do sql.js embutido em base64. Necessário porque o navegador bloqueia `fetch()`/XHR pra arquivos locais (`file://`) por segurança — só `<script src>` pode carregar arquivo local, então o binário vai embutido direto no JS (não existe mais `.wasm` solto no repo).
- `styles.css` — estilos das páginas.
