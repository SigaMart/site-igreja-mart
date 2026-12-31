// Banco de dados do painel (Cloudflare D1). As tabelas são criadas sozinhas no primeiro acesso:
// para mudar a estrutura, acrescente um item no fim de MIGRACOES (nunca altere os que já existem).
import { env } from 'cloudflare:workers';

const MIGRACOES: string[] = [
  `CREATE TABLE usuarios (id INTEGER PRIMARY KEY, nome TEXT NOT NULL, email TEXT NOT NULL UNIQUE, senha TEXT NOT NULL, criado_em TEXT DEFAULT (datetime('now')));
   CREATE TABLE config (chave TEXT PRIMARY KEY, valor TEXT);
   CREATE TABLE canais (id INTEGER PRIMARY KEY, nome TEXT NOT NULL, provedor TEXT NOT NULL, url TEXT NOT NULL, apikey TEXT, instancia TEXT, usuario TEXT, senha TEXT, criado_em TEXT DEFAULT (datetime('now')));
   CREATE TABLE contatos (id INTEGER PRIMARY KEY, nome TEXT NOT NULL, telefone TEXT, email TEXT, tags TEXT DEFAULT '', observacao TEXT, aceita_whatsapp INTEGER DEFAULT 1, origem TEXT DEFAULT 'painel', criado_em TEXT DEFAULT (datetime('now')));
   CREATE INDEX contatos_tel ON contatos(telefone);
   CREATE TABLE pedidos_oracao (id INTEGER PRIMARY KEY, nome TEXT, contato TEXT, motivo TEXT, pedido TEXT NOT NULL, quer_contato INTEGER DEFAULT 0, status TEXT DEFAULT 'novo', anotacao TEXT, criado_em TEXT DEFAULT (datetime('now')));
   CREATE TABLE calendarios (id INTEGER PRIMARY KEY, nome TEXT NOT NULL, cor TEXT DEFAULT '#f97316', ordem INTEGER DEFAULT 0);
   CREATE TABLE eventos (id INTEGER PRIMARY KEY, calendario_id INTEGER NOT NULL, titulo TEXT NOT NULL, descricao TEXT, inicio TEXT NOT NULL, fim TEXT, status TEXT DEFAULT 'planejado', criado_em TEXT DEFAULT (datetime('now')));
   CREATE INDEX eventos_inicio ON eventos(inicio);
   CREATE TABLE envios (id INTEGER PRIMARY KEY, titulo TEXT, canal_id INTEGER NOT NULL, corpo TEXT, midia_chave TEXT, midia_tipo TEXT, midia_nome TEXT, midia_mime TEXT, agendado_para TEXT NOT NULL, intervalo INTEGER DEFAULT 8, status TEXT DEFAULT 'agendado', evento_id INTEGER, total INTEGER DEFAULT 0, enviados INTEGER DEFAULT 0, erros INTEGER DEFAULT 0, ultimo_envio TEXT, criado_em TEXT DEFAULT (datetime('now')));
   CREATE INDEX envios_fila ON envios(status, agendado_para);
   CREATE TABLE envio_destinos (id INTEGER PRIMARY KEY, envio_id INTEGER NOT NULL, destino TEXT NOT NULL, nome TEXT, status TEXT DEFAULT 'pendente', erro TEXT, enviado_em TEXT);
   CREATE INDEX destinos_envio ON envio_destinos(envio_id, status);
   CREATE TABLE stories (id INTEGER PRIMARY KEY, chave TEXT NOT NULL UNIQUE, titulo TEXT NOT NULL, capa TEXT, slides TEXT NOT NULL DEFAULT '[]', ativo INTEGER DEFAULT 1, ordem INTEGER DEFAULT 0, atualizado_em TEXT DEFAULT (datetime('now')));
   INSERT INTO calendarios (nome, cor, ordem) VALUES ('WhatsApp', '#16a34a', 1), ('Instagram', '#db2777', 2), ('Dia a Dia', '#f97316', 3);`,
  // 2: publicações agendadas, stories por página e estatísticas de visitas
  `CREATE TABLE publicacoes (id INTEGER PRIMARY KEY, caminho TEXT NOT NULL UNIQUE, quando TEXT NOT NULL, feito INTEGER DEFAULT 0);
   ALTER TABLE stories ADD COLUMN paginas TEXT DEFAULT '';
   CREATE TABLE visitas (id INTEGER PRIMARY KEY, criado_em TEXT DEFAULT (datetime('now')), dia TEXT NOT NULL, caminho TEXT NOT NULL, tipo TEXT DEFAULT 'pagina', visitante TEXT, novo INTEGER DEFAULT 0, origem TEXT, referencia TEXT, pais TEXT, cidade TEXT, dispositivo TEXT);
   CREATE INDEX visitas_dia ON visitas(dia);
   CREATE INDEX visitas_caminho ON visitas(caminho, dia);`,
  // 3: músicas liberadas para os vídeos de Stories do site
  `CREATE TABLE musicas (id INTEGER PRIMARY KEY, titulo TEXT NOT NULL, artista TEXT, chave TEXT NOT NULL, mime TEXT, inicio REAL DEFAULT 0, ativo INTEGER DEFAULT 1, ordem INTEGER DEFAULT 0, criado_em TEXT DEFAULT (datetime('now')));`,
  // 4: fim do trecho da música (0 = até o final)
  `ALTER TABLE musicas ADD COLUMN fim REAL DEFAULT 0;`,
  // 5: estúdio — áudios brutos (biblioteca); cada linha de "musicas" passa a ser um trecho de um áudio
  `CREATE TABLE audios (id INTEGER PRIMARY KEY, titulo TEXT NOT NULL, artista TEXT, chave TEXT NOT NULL, mime TEXT, duracao REAL DEFAULT 0, criado_em TEXT DEFAULT (datetime('now')));
   ALTER TABLE musicas ADD COLUMN audio_id INTEGER;
   INSERT INTO audios (id, titulo, artista, chave, mime, criado_em) SELECT id, titulo, artista, chave, mime, criado_em FROM musicas;
   UPDATE musicas SET audio_id = id;`,
  // 6: encurtador de links (cada clique registrado) e botões do link bio (links com bio = 1)
  `CREATE TABLE links (id INTEGER PRIMARY KEY, codigo TEXT NOT NULL UNIQUE, destino TEXT NOT NULL, titulo TEXT NOT NULL, icone TEXT DEFAULT 'link', bio INTEGER DEFAULT 0, bio_ordem INTEGER DEFAULT 0, ativo INTEGER DEFAULT 1, criado_em TEXT DEFAULT (datetime('now')));
   CREATE TABLE cliques (id INTEGER PRIMARY KEY, link_id INTEGER NOT NULL, criado_em TEXT DEFAULT (datetime('now')), dia TEXT NOT NULL, hora INTEGER, ip TEXT, visitante TEXT, pais TEXT, regiao TEXT, cidade TEXT, latitude REAL, longitude REAL, provedor TEXT, dispositivo TEXT, sistema TEXT, navegador TEXT, origem TEXT, referencia TEXT, idioma TEXT, user_agent TEXT);
   CREATE INDEX cliques_link ON cliques(link_id, dia);
   INSERT INTO links (codigo, destino, titulo, icone, bio, bio_ordem) VALUES
     ('site', '/', 'Conheça a igreja', 'casa', 1, 1),
     ('cultos', '/cultos/', 'Horários dos cultos', 'calendario', 1, 2),
     ('oracao', '/oracao/', 'Pedido de oração', 'maos', 1, 3),
     ('devocional', '/devocionais/', 'Devocionais', 'sol', 1, 4),
     ('biblia', '/biblia/', 'Bíblia online', 'livro', 1, 5),
     ('endereco', 'https://www.google.com/maps/search/?api=1&query=Av.%20Conde%20Francisco%20Matarazzo%2C%20557%20-%20Funda%C3%A7%C3%A3o%2C%20S%C3%A3o%20Caetano%20do%20Sul%20-%20SP', 'Como chegar', 'local', 1, 6);`,
  // 7: notificações push — quem se inscreveu no site e os avisos enviados/agendados pelo painel
  `CREATE TABLE push_inscricoes (id INTEGER PRIMARY KEY, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL, dispositivo TEXT, criado_em TEXT DEFAULT (datetime('now')));
   CREATE TABLE push_envios (id INTEGER PRIMARY KEY, titulo TEXT NOT NULL, corpo TEXT NOT NULL, url TEXT, agendado_para TEXT NOT NULL, status TEXT DEFAULT 'agendado', total INTEGER DEFAULT 0, enviados INTEGER DEFAULT 0, erros INTEGER DEFAULT 0, expiradas INTEGER DEFAULT 0, cursor INTEGER DEFAULT 0, criado_em TEXT DEFAULT (datetime('now')));
   CREATE INDEX push_fila ON push_envios(status, agendado_para);`,
  // 8: apresentação do link bio passa a explicar o nome (somos o templo do Espírito Santo); só troca se ainda era o texto antigo
  `UPDATE config SET valor = 'Ministério Apostólico Restauração do Templo. Somos um só corpo, templo do Espírito Santo, unidos para adorar a Deus e fazer a Sua vontade.'
   WHERE chave = 'bio_descricao' AND valor IN ('Ministério Apostólico Restauração do Templo. Somos templo do Espírito Santo, e você também. Aqui é a sua casa: um lugar para ser acolhido, cuidado e restaurado pela presença de Deus.','Ministério Apostólico Restauração do Templo. Um lugar de acolhimento para conhecer a Deus, fazer amigos e recomeçar.', 'Ministério Apostólico Restauração do Templo. Somos o templo do Espírito Santo (1 Coríntios 6:19), e nossa missão é ver cada vida restaurada como morada de Deus.');`,
  // 9: envios com um código único por formulário enviado (clicar duas vezes ou repetir o envio não duplica)
  `ALTER TABLE envios ADD COLUMN token TEXT;
   CREATE UNIQUE INDEX envios_token ON envios(token);`,
  // 10: redes sociais — perfis acompanhados, seguidores por dia e publicações com as métricas
  `CREATE TABLE redes_perfis (id INTEGER PRIMARY KEY, rede TEXT NOT NULL, usuario TEXT NOT NULL, proprio INTEGER DEFAULT 0, nome TEXT, foto TEXT, seguidores INTEGER, seguindo INTEGER, publicacoes INTEGER, cursor TEXT, historico INTEGER DEFAULT 0, atualizado_em TEXT, atualizado_dia TEXT, tentado_em TEXT, ocupado_em TEXT, erro TEXT, criado_em TEXT DEFAULT (datetime('now')), UNIQUE(rede, usuario));
   CREATE TABLE redes_historico (perfil_id INTEGER NOT NULL, dia TEXT NOT NULL, seguidores INTEGER NOT NULL, PRIMARY KEY (perfil_id, dia));
   CREATE TABLE redes_posts (id INTEGER PRIMARY KEY, perfil_id INTEGER NOT NULL, externo_id TEXT NOT NULL, url TEXT, legenda TEXT DEFAULT '', tipo TEXT, publicado_em TEXT NOT NULL, curtidas INTEGER, comentarios INTEGER, visualizacoes INTEGER, miniatura TEXT, UNIQUE(perfil_id, externo_id));
   CREATE INDEX redes_posts_data ON redes_posts(publicado_em);
   INSERT INTO redes_perfis (rede, usuario, proprio) VALUES ('instagram', 'sigamart', 1), ('facebook', 'sigamart', 1);`,
  // 11: redes sociais — até que dia as publicações já foram buscadas (alcance) e a capa do perfil
  `ALTER TABLE redes_perfis ADD COLUMN alcance TEXT;
   ALTER TABLE redes_perfis ADD COLUMN bio TEXT;
   ALTER TABLE redes_perfis ADD COLUMN capa TEXT;
   UPDATE redes_perfis SET alcance = (SELECT substr(MIN(publicado_em), 1, 10) FROM redes_posts WHERE perfil_id = redes_perfis.id) WHERE historico = 1;`,
  // 12: membros — cadastro (formulário /cadastro/ ou painel), parentes, possíveis duplicados, histórico e controle dos envios do formulário
  `CREATE TABLE membros (id INTEGER PRIMARY KEY, nome TEXT NOT NULL, sobrenome TEXT NOT NULL DEFAULT '', telefone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', nascimento TEXT NOT NULL DEFAULT '', sexo TEXT NOT NULL DEFAULT '', estado_civil TEXT NOT NULL DEFAULT '', profissao TEXT NOT NULL DEFAULT '', endereco TEXT NOT NULL DEFAULT '', bairro TEXT NOT NULL DEFAULT '', cidade TEXT NOT NULL DEFAULT '', cep TEXT NOT NULL DEFAULT '', relacao TEXT NOT NULL DEFAULT '', desde TEXT NOT NULL DEFAULT '', como_conheceu TEXT NOT NULL DEFAULT '', igreja_anterior TEXT NOT NULL DEFAULT '', aceitou_jesus TEXT NOT NULL DEFAULT '', batizado TEXT NOT NULL DEFAULT '', quer_batizar TEXT NOT NULL DEFAULT '', observacao TEXT NOT NULL DEFAULT '', interesses TEXT NOT NULL DEFAULT '[]', anotacao TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'novo', origem TEXT NOT NULL DEFAULT 'painel', aceita_avisos INTEGER NOT NULL DEFAULT 0, termos_versao TEXT, termos_em TEXT, pendente TEXT, criado_em TEXT DEFAULT (datetime('now')), atualizado_em TEXT DEFAULT (datetime('now')));
   CREATE INDEX membros_status ON membros(status, nome);
   CREATE TABLE membros_vinculos (membro_id INTEGER NOT NULL, parente_id INTEGER NOT NULL, parentesco TEXT NOT NULL, PRIMARY KEY (membro_id, parente_id));
   CREATE INDEX membros_vinculos_parente ON membros_vinculos(parente_id);
   CREATE TABLE membros_duplicados (a_id INTEGER NOT NULL, b_id INTEGER NOT NULL, motivo TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'aberto', criado_em TEXT DEFAULT (datetime('now')), PRIMARY KEY (a_id, b_id));
   CREATE TABLE membros_historico (id INTEGER PRIMARY KEY, membro_id INTEGER NOT NULL, quem TEXT NOT NULL, texto TEXT NOT NULL, criado_em TEXT DEFAULT (datetime('now')));
   CREATE INDEX membros_historico_membro ON membros_historico(membro_id);
   CREATE TABLE membros_envios (nonce TEXT PRIMARY KEY, ip_hash TEXT, tel_hash TEXT, criado_em TEXT DEFAULT (datetime('now')));
   CREATE INDEX membros_envios_data ON membros_envios(criado_em);`,
  // 13: formulário salvo a cada etapa — cada envio lembra qual cadastro está preenchendo (novo = foi este envio que criou)
  `ALTER TABLE membros_envios ADD COLUMN membro_id INTEGER;
   ALTER TABLE membros_envios ADD COLUMN novo INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE membros_envios ADD COLUMN vezes INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE membros_envios ADD COLUMN ocupado INTEGER;
   ALTER TABLE membros_envios ADD COLUMN concluido INTEGER NOT NULL DEFAULT 0;`,
  // 14: o site passou para igrejamart.com.br — esquece o endereço provisório salvo nas configurações
  `DELETE FROM config WHERE chave = 'url_publica' AND valor LIKE '%.workers.dev%';`,
  // 15: foto de perfil dos membros (JPG em base64; nova = enviada pelo formulário, à espera de aprovação)
  `CREATE TABLE membros_fotos (membro_id INTEGER PRIMARY KEY, foto TEXT NOT NULL DEFAULT '', nova TEXT, atualizado_em TEXT DEFAULT (datetime('now')));`,
  // 16: chefe de família, marcado pela administração
  `ALTER TABLE membros ADD COLUMN chefe_familia INTEGER NOT NULL DEFAULT 0;`,
  // 17: cargo na igreja, definido pela administração
  `ALTER TABLE membros ADD COLUMN cargo TEXT NOT NULL DEFAULT '';`,
  // 18: textos salvos no painel, mostrados na hora até o site ser gerado de novo
  `CREATE TABLE textos (tipo TEXT NOT NULL, id TEXT NOT NULL, md TEXT NOT NULL, sha TEXT NOT NULL, capa TEXT, excluido INTEGER NOT NULL DEFAULT 0, salvo_em TEXT NOT NULL, PRIMARY KEY (tipo, id));`,
  // 19: mensagem de WhatsApp ligada ao texto que ela divulga ("blog/meu-texto")
  `ALTER TABLE envios ADD COLUMN conteudo TEXT;
   UPDATE envios SET conteudo = 'blog/' || substr(titulo, 8) WHERE titulo LIKE 'Texto: %' AND substr(titulo, 8) NOT LIKE '% %';
   UPDATE envios SET conteudo = 'devocionais/' || substr(titulo, 13) WHERE titulo LIKE 'Devocional: %' AND substr(titulo, 13) NOT LIKE '% %';`,
];

// Guarda só um "sim/não", nunca a promessa: no Cloudflare uma promessa criada numa requisição
// não pode ser aguardada por outra (dava erro 500 quando a primeira já tinha terminado).
let pronto = false;

async function migrar() {
  const db = env.DB;
  await db.prepare('CREATE TABLE IF NOT EXISTS _migracoes (n INTEGER PRIMARY KEY, em TEXT)').run();
  const feitas = async () => (await db.prepare('SELECT COALESCE(MAX(n), 0) AS n FROM _migracoes').first<{ n: number }>())?.n ?? 0;
  for (let i = await feitas(); i < MIGRACOES.length; i++) {
    const comandos = MIGRACOES[i].split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
    try {
      await db.batch([...comandos.map((c) => db.prepare(c)), db.prepare("INSERT INTO _migracoes VALUES (?, datetime('now'))").bind(i + 1)]);
    } catch (e) {
      // Outra requisição pode ter feito esta mesma etapa ao mesmo tempo (o batch é atômico).
      if ((await feitas()) < i + 1) throw e;
    }
  }
}

/** Banco pronto para uso (cria/atualiza as tabelas na primeira chamada). */
export async function banco() {
  if (!pronto) {
    await migrar();
    pronto = true;
  }
  return env.DB;
}

export async function todos<T>(sql: string, ...params: unknown[]) {
  const db = await banco();
  return (await db.prepare(sql).bind(...params).all<T>()).results;
}
export async function um<T>(sql: string, ...params: unknown[]) {
  const db = await banco();
  return db.prepare(sql).bind(...params).first<T>();
}
export async function executar(sql: string, ...params: unknown[]) {
  const db = await banco();
  return db.prepare(sql).bind(...params).run();
}

// ---------- Configurações (chave/valor)
export async function lerConfig(chave: string, padrao = '') {
  return (await um<{ valor: string }>('SELECT valor FROM config WHERE chave = ?', chave))?.valor ?? padrao;
}
export async function gravarConfig(chave: string, valor: string) {
  await executar('INSERT INTO config (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor', chave, valor);
}

// ---------- Datas: o painel trabalha no fuso America/Sao_Paulo (horário de Brasília).
// O deslocamento vem do próprio fuso, então continua certo se o horário de verão voltar.
export const FUSO = 'America/Sao_Paulo';
const partesFuso = new Intl.DateTimeFormat('en-US', { timeZone: FUSO, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
/** Minutos entre o horário de São Paulo e o UTC naquele instante (ex.: -180). */
function deslocamento(ms: number) {
  const p = Object.fromEntries(partesFuso.formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]));
  return (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / 60_000) * 60_000) / 60_000;
}
/** "2026-11-20T19:30" (São Paulo, de um <input type=datetime-local>) -> ISO UTC */
export const brParaUtc = (local: string) => {
  const comoUtc = Date.parse(`${local.slice(0, 16)}:00Z`);
  return new Date(comoUtc - deslocamento(comoUtc - deslocamento(comoUtc) * 60_000) * 60_000).toISOString();
};
/** ISO UTC -> "2026-11-20T19:30" (São Paulo) */
export const utcParaBr = (iso: string) => {
  const ms = new Date(iso).getTime();
  return new Date(ms + deslocamento(ms) * 60_000).toISOString().slice(0, 16);
};
/** ISO UTC -> "20/11/2026 19:30" */
export const fmtDataHora = (iso: string) => {
  const [d, h] = utcParaBr(iso).split('T');
  return `${d.split('-').reverse().join('/')} ${h}`;
};
/** Datas gravadas pelo SQLite (datetime('now') = UTC, sem fuso) */
export const fmtSqlite = (s: string) => fmtDataHora(s.replace(' ', 'T') + 'Z');

/** Telefone só com dígitos, com DDI 55 quando faltar. */
export function normalizarTelefone(t: string) {
  const d = (t || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.length <= 11) return '55' + d.replace(/^0+/, '');
  return d;
}
