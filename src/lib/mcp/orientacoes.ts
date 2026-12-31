// O que o MCP orienta ao assistente em cada área. As regras de escrita são as mesmas da IA do painel (src/lib/admin/ia.ts).
import { CAMPOS_IA, ESTILO } from '../admin/ia';

const campos = (...k: string[]) => k.map((c) => `- ${CAMPOS_IA[c]}`).join('\n');

const PUBLICAR = `Como publicar:
1. Escreva tudo e mostre à pessoa o título, o resumo, o texto e a capa ou o versículo antes de salvar.
2. Pergunte: publicar agora, marcar dia e hora ou deixar como rascunho? Se ela já disse, não pergunte de novo.
3. Salve uma vez só, com conteudo_salvar. Publicar agora: não envie "data" nem "rascunho". Marcar: envie "data" futura. Rascunho: rascunho=true, só se a pessoa escolher.
4. Conte o resultado com o título, a situação e o endereço. O texto publicado abre na hora; a página inicial do site atualiza em alguns minutos.
5. Para marcar, trocar a data ou publicar um texto que já existe: conteudo_agendar.
6. Pergunte se quer avisar no WhatsApp. Se sim, leia as orientações de mensagens e use whatsapp_envio_salvar com "divulga".`;

const MARKDOWN = `Formato do texto: Markdown. Não repita o título no começo. Parágrafos curtos, de 2 a 4 linhas. Subtítulos com "## " (não use "# " nem "### "). **Negrito** só nas ideias principais. Evite travessões e listas longas.
Versículos citados: copie o texto de biblia_ler, sem mudar nada, em citação ("> "), com a referência.
Não invente testemunhos, números, eventos nem falas da igreja ou dos pastores.`;

export const ORIENTACOES = {
  blog: `TEXTO DO BLOG
Assuntos do dia a dia à luz da fé, para quem é da igreja e para quem ainda não conhece. De 250 a 600 palavras: abertura ligada à vida real, 2 a 5 partes com subtítulo e um fechamento simples, que convide a um passo prático.
${MARKDOWN}
Campos:
${campos('titulo', 'descricao', 'categoria')}
- Antes de criar, veja em conteudo_listar se já existe texto parecido.
- "imagem": escolha em fotos_listar uma foto que combine com o assunto e use o campo capa_blog. Prefira as fotos da própria igreja (busca "mart/"). Foto nova da pessoa: imagem_arquivo.
- "imagemAlt": diga o que aparece na foto, em uma frase.
- "autor": só se a pessoa disser quem escreveu.
${PUBLICAR}`,

  devocionais: `DEVOCIONAL
Leitura curta sobre um versículo, para começar o dia. De 200 a 350 palavras: o que o texto bíblico diz, o que isso muda na vida e uma atitude para hoje.
${MARKDOWN}
O versículo central já aparece no alto da página: não o repita no começo.
Campos:
${campos('titulo', 'descricao', 'versiculo', 'oracao', 'pergunta')}
- Confira o versículo em biblia_ler antes de escrever, com o capítulo inteiro para entender o contexto.
- Devocionais costumam sair às 06:20. Se a pessoa disser só o dia, use esse horário.
${PUBLICAR}`,

  mensagens: `MENSAGENS DE WHATSAPP E NOTIFICAÇÕES
- WhatsApp: até 600 caracteres, com saudação curta, a ideia central em 2 ou 3 frases e o link no fim. Formatação do WhatsApp: *negrito* e _itálico_. No máximo 1 ou 2 emojis discretos.
- Notificação: título de até 50 caracteres e texto de até 120, direto ao ponto, sem emojis.
- Datas, horários e endereço: confira no calendário ou com a pessoa. Não invente.
- Antes de enviar, mostre a mensagem final, quem vai receber (quantas pessoas ou qual grupo) e o horário. Só confirme depois do sim.
- Para divulgar um devocional ou texto do blog, use whatsapp_envio_salvar com "divulga": o link entra sozinho no fim (não escreva o link). Se o texto está agendado, a mensagem sai 10 minutos depois dele, ou no horário que a pessoa escolher, sempre depois da publicação. Rascunho não pode ser divulgado.
- Pedidos de oração e dados de membros nunca vão para grupos nem listas.`,

  stories: `STORIES DO SITE
- Um assunto por story, com poucas palavras por tela: um título curto e, no máximo, duas frases.
- Fotos: use fotos_listar e prefira as da própria igreja. O texto precisa ficar legível sobre a foto.
- Versículos: copie de biblia_ler, com a referência.
- Mostre à pessoa como vai ficar, tela por tela, antes de publicar.`,
} as const;

export const ESTILO_GERAL = ESTILO.replace(/^Você ajuda/, 'Você está ajudando');
