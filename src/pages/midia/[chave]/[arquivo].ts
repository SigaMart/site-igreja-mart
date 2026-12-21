// A mesma mídia de /midia/<chave>/, mas com nome de arquivo e extensão no fim do link
// (/midia/<chave>/foto.jpg). O GoWA descobre o tipo pela extensão do link e recusa links sem ela.
import { GET as servir } from '../[chave].ts';

export const prerender = false;
export const GET = servir;
